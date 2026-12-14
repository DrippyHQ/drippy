import { describe, it, expect } from 'vitest';
import type { ViewConfig } from '@drippy/shared';
import type { ListMeta, Member, Status, Task } from './api.ts';
import { ME, applyFilters, buildGroups, childrenByParent, closedCount, groupTasks, planDrop, sortTasks, visibleTasks, type FlatRow } from './viewlogic.ts';

const status = (id: string, category: Status['category']): Status => ({ id, name: id, color: '#888888', category, scopeType: 'space' });
const STATUSES = [status('todo', 'todo'), status('doing', 'active'), status('done', 'done'), status('closed', 'closed')];

const meta = (over: Partial<ListMeta> = {}): ListMeta => ({
  list: { id: 'L', spaceId: 'S', folderId: null, name: 'List', position: 'a0', archived: false },
  space: { id: 'S', name: 'Space', color: '#000000', position: 'a0', archived: false, taskPrefix: null, nextTaskNumber: 1 },
  statuses: STATUSES,
  statusesInherited: true,
  fields: [{ id: 'f-num', name: 'Budget', type: 'number', scopeType: 'space', scopeId: 'S', config: {}, required: false }],
  tags: [{ id: 'tag-a', name: 'Seasonal', color: '#0e7c7b' }],
  drips: { priority: true, due_dates: true, subtasks: true, custom_fields: true, tags: true },
  ...over,
});

let seq = 0;
const task = (over: Partial<Task> = {}): Task => {
  seq += 1;
  return {
    id: `t${seq}`,
    listId: 'L',
    parentTaskId: null,
    checklist: [],
    title: `Task ${seq}`,
    description: '',
    statusId: 'todo',
    priority: null,
    dueDate: null,
    timeEstimate: null,
    taskKey: null,
    assigneeIds: [],
    customValues: {},
    tagIds: [],
    recurrence: null,
    position: `a${seq}`,
    createdAt: '',
    updatedAt: '',
    ...over,
  };
};

const config = (over: Partial<ViewConfig> = {}): ViewConfig => ({
  filters: [],
  sort: null,
  groupBy: null,
  showSubtasks: false,
  showClosed: false,
  ...over,
});

const ids = (ts: Task[]) => ts.map((t) => t.id);

describe('visibleTasks: hiding closed work', () => {
  it('hides closed tasks but keeps done ones', () => {
    const open = task();
    const done = task({ statusId: 'done' });
    const closed = task({ statusId: 'closed' });
    expect(ids(visibleTasks([open, done, closed], config(), meta()))).toEqual([open.id, done.id]);
  });

  it('shows everything when the view shows closed tasks', () => {
    const ts = [task(), task({ statusId: 'closed' })];
    expect(visibleTasks(ts, config({ showClosed: true }), meta())).toHaveLength(2);
  });

  it('hides every subtask under a closed task, at any depth, whatever their own status', () => {
    const parent = task({ statusId: 'closed' });
    const child = task({ parentTaskId: parent.id, statusId: 'doing' });
    const grandchild = task({ parentTaskId: child.id });
    const sibling = task();
    expect(ids(visibleTasks([grandchild, child, parent, sibling], config(), meta()))).toEqual([sibling.id]);
  });

  it('keeps an open parent visible when only its subtask is closed', () => {
    const parent = task();
    const child = task({ parentTaskId: parent.id, statusId: 'closed' });
    expect(ids(visibleTasks([parent, child], config(), meta()))).toEqual([parent.id]);
  });

  it('treats a subtask whose parent is not loaded as a top-level task', () => {
    const orphan = task({ parentTaskId: 'not-here' });
    expect(ids(visibleTasks([orphan], config(), meta()))).toEqual([orphan.id]);
  });

  it('survives a parent loop in bad data', () => {
    const a = task({ id: 'loop-a', parentTaskId: 'loop-b' });
    const b = task({ id: 'loop-b', parentTaskId: 'loop-a' });
    expect(ids(visibleTasks([a, b], config(), meta()))).toEqual(['loop-a', 'loop-b']);
  });

  it('uses the List’s own closed status, whatever it is called', () => {
    const custom = meta({ statuses: [status('open', 'todo'), status('shelved', 'closed')] });
    const shelved = task({ statusId: 'shelved' });
    expect(visibleTasks([shelved], config(), custom)).toEqual([]);
  });

  it('keeps a task whose status is unknown (for example archived)', () => {
    const odd = task({ statusId: 'archived-status' });
    expect(ids(visibleTasks([odd], config(), meta()))).toEqual([odd.id]);
  });
});

describe('buildGroups', () => {
  it('drops the Closed column on a board unless closed tasks are shown', () => {
    const ts = [task(), task({ statusId: 'closed' })];
    const hidden = buildGroups(ts, config(), 'board', meta(), []);
    expect(hidden.map((g) => g.key)).toEqual(['todo', 'doing', 'done']);
    const shown = buildGroups(ts, config({ showClosed: true }), 'board', meta(), []);
    expect(shown.map((g) => g.key)).toEqual(['todo', 'doing', 'done', 'closed']);
    expect(shown.at(-1)!.tasks).toHaveLength(1);
  });

  it('groups a board by status by default, but a list not at all', () => {
    const ts = [task()];
    expect(buildGroups(ts, config(), 'board', meta(), []).length).toBe(3);
    expect(buildGroups(ts, config(), 'list', meta(), []).map((g) => g.key)).toEqual(['all']);
  });

  it('leaves subtasks out unless asked, and hides closed ones even when subtasks are shown', () => {
    const parent = task();
    const open = task({ parentTaskId: parent.id });
    const shut = task({ parentTaskId: parent.id, statusId: 'closed' });
    const all = [parent, open, shut];
    expect(ids(buildGroups(all, config(), 'list', meta(), [])[0]!.tasks)).toEqual([parent.id]);
    expect(ids(buildGroups(all, config({ showSubtasks: true }), 'list', meta(), [])[0]!.tasks)).toEqual([parent.id, open.id]);
  });

  it('applies filters after hiding closed tasks', () => {
    const urgentClosed = task({ priority: 'urgent', statusId: 'closed' });
    const urgentOpen = task({ priority: 'urgent' });
    const filtered = buildGroups(
      [urgentClosed, urgentOpen, task()],
      config({ filters: [{ field: 'priority', op: 'is', value: 'urgent' }] }),
      'list',
      meta(),
      [],
    );
    expect(ids(filtered[0]!.tasks)).toEqual([urgentOpen.id]);
  });
});

describe('applyFilters', () => {
  const ts = [
    task({ title: 'Launch POST', priority: 'high', assigneeIds: ['u1'], dueDate: '2026-12-01', customValues: { 'f-num': 5 } }),
    task({ title: 'brief', priority: null, assigneeIds: [], dueDate: null }),
    task({ title: 'Post-mortem', priority: 'low', assigneeIds: ['u1', 'u2'], dueDate: '2026-12-20' }),
  ];
  const run = (filters: ViewConfig['filters']) => applyFilters(ts, config({ filters })).map((t) => t.title);

  it('matches text case-insensitively with contains', () => {
    expect(run([{ field: 'title', op: 'contains', value: 'post' }])).toEqual(['Launch POST', 'Post-mortem']);
  });
  it('matches arrays with is / is_not', () => {
    expect(run([{ field: 'assignee', op: 'is', value: 'u2' }])).toEqual(['Post-mortem']);
    expect(run([{ field: 'assignee', op: 'is_not', value: 'u1' }])).toEqual(['brief']);
  });
  it('treats null, empty strings and empty arrays as empty', () => {
    expect(run([{ field: 'priority', op: 'empty' }])).toEqual(['brief']);
    expect(run([{ field: 'assignee', op: 'not_empty' }])).toEqual(['Launch POST', 'Post-mortem']);
  });
  it('compares dates with before / after and never matches an empty date', () => {
    expect(run([{ field: 'due', op: 'before', value: '2026-12-10' }])).toEqual(['Launch POST']);
    expect(run([{ field: 'due', op: 'after', value: '2026-12-10' }])).toEqual(['Post-mortem']);
  });
  it('requires every filter to match', () => {
    expect(run([{ field: 'assignee', op: 'is', value: 'u1' }, { field: 'priority', op: 'is', value: 'low' }])).toEqual(['Post-mortem']);
  });
  it('reads custom field values by cf:<id>', () => {
    expect(run([{ field: 'cf:f-num', op: 'not_empty' }])).toEqual(['Launch POST']);
  });
});

describe('sortTasks', () => {
  it('uses manual position when there is no sort', () => {
    const a = task({ position: 'a2' });
    const b = task({ position: 'a1' });
    expect(ids(sortTasks([a, b], config(), meta()))).toEqual([b.id, a.id]);
  });
  it('sorts priority by rank and puts empty values last in both directions', () => {
    const none = task();
    const low = task({ priority: 'low' });
    const urgent = task({ priority: 'urgent' });
    expect(ids(sortTasks([none, low, urgent], config({ sort: { field: 'priority', dir: 'asc' } }), meta()))).toEqual([urgent.id, low.id, none.id]);
    expect(ids(sortTasks([none, low, urgent], config({ sort: { field: 'priority', dir: 'desc' } }), meta()))[0]).toBe(none.id);
  });
  it('sorts by status order, then position for ties', () => {
    const closed = task({ statusId: 'closed' });
    const todo2 = task({ position: 'b0' });
    const todo1 = task({ position: 'a0' });
    expect(ids(sortTasks([closed, todo2, todo1], config({ sort: { field: 'status', dir: 'asc' } }), meta()))).toEqual([todo1.id, todo2.id, closed.id]);
  });
  it('sorts by time estimate, with tasks without one last', () => {
    const long = task({ timeEstimate: 600 });
    const short = task({ timeEstimate: 30 });
    const none = task();
    expect(ids(sortTasks([long, none, short], config({ sort: { field: 'estimate', dir: 'asc' } }), meta()))).toEqual([short.id, long.id, none.id]);
    expect(ids(sortTasks([long, none, short], config({ sort: { field: 'estimate', dir: 'desc' } }), meta()))).toEqual([long.id, short.id, none.id]);
  });
  it('sorts numbers numerically, not as text', () => {
    const ten = task({ customValues: { 'f-num': 10 } });
    const nine = task({ customValues: { 'f-num': 9 } });
    const empty = task();
    expect(ids(sortTasks([ten, empty, nine], config({ sort: { field: 'cf:f-num', dir: 'asc' } }), meta()))).toEqual([nine.id, ten.id, empty.id]);
    expect(ids(sortTasks([ten, empty, nine], config({ sort: { field: 'cf:f-num', dir: 'desc' } }), meta()))).toEqual([ten.id, nine.id, empty.id]);
  });
});

describe('groupTasks', () => {
  const members: Member[] = [
    { userId: 'u1', name: 'Ann' } as Member,
    { userId: 'u2', name: 'Bo' } as Member,
  ];
  it('groups by assignee, putting a task under each of its assignees, and skips members with no tasks', () => {
    const both = task({ assigneeIds: ['u1'] });
    const none = task();
    const groups = groupTasks([both, none], 'assignee', meta(), members);
    expect(groups.map((g) => [g.key, g.tasks.length])).toEqual([
      ['u1', 1],
      ['none', 1],
    ]);
  });
  it('preserves member and task order across shared assignments', () => {
    const shared = task({ assigneeIds: ['u2', 'u1', 'u2'] });
    const solo = task({ assigneeIds: ['u1'] });
    const unknown = task({ assigneeIds: ['unknown'] });
    const groups = groupTasks([shared, solo, unknown], 'assignee', meta(), members);
    expect(groups.map((g) => [g.key, g.tasks])).toEqual([
      ['u1', [shared, solo]],
      ['u2', [shared]],
      ['none', []],
    ]);
  });
  it('groups by priority with a "No priority" group that clears it on drop', () => {
    const groups = groupTasks([task({ priority: 'high' }), task()], 'priority', meta(), []);
    expect(groups.map((g) => g.key)).toEqual(['urgent', 'high', 'normal', 'low', 'none']);
    expect(groups.at(-1)!.patch).toEqual({ priority: null });
  });
  it('groups by a dropdown field, and falls back to one group for other field types', () => {
    const dd = meta({
      fields: [
        { id: 'f-dd', name: 'Channel', type: 'dropdown', scopeType: 'space', scopeId: 'S', config: { options: [{ id: 'ig', label: 'Instagram' }] }, required: false },
        { id: 'f-num', name: 'Budget', type: 'number', scopeType: 'space', scopeId: 'S', config: {}, required: false },
      ],
    });
    const groups = groupTasks([task({ customValues: { 'f-dd': 'ig' } }), task()], 'cf:f-dd', dd, []);
    expect(groups.map((g) => [g.label, g.tasks.length])).toEqual([
      ['Instagram', 1],
      ['No Channel', 1],
    ]);
    expect(groupTasks([task()], 'cf:f-num', dd, []).map((g) => g.key)).toEqual(['all']);
  });
});

describe('List page helpers', () => {
  it('buildGroups resolves "Assigned to me" for whoever is looking', () => {
    const mine = task({ assigneeIds: ['me'] });
    const theirs = task({ assigneeIds: ['other'] });
    const cfg = config({ filters: [{ field: 'assignee', op: 'is', value: ME }] });
    expect(ids(buildGroups([mine, theirs], cfg, 'list', meta(), [], 'me')[0]!.tasks)).toEqual([mine.id]);
  });
  it('buildGroups never groups a calendar', () => {
    const groups = buildGroups([task(), task()], config({ groupBy: 'status' }), 'calendar', meta(), []);
    expect(groups.map((g) => g.key)).toEqual(['all']);
  });
  it('closedCount counts closed top-level tasks only', () => {
    const parent = task({ statusId: 'closed' });
    const child = task({ statusId: 'closed', parentTaskId: parent.id });
    expect(closedCount([parent, child, task(), task({ statusId: 'done' })], meta())).toBe(1);
  });
  it('childrenByParent lists subtasks under their parent in manual order', () => {
    const parent = task();
    const b = task({ parentTaskId: parent.id, position: 'b0' });
    const a = task({ parentTaskId: parent.id, position: 'a5' });
    const map = childrenByParent([parent, b, a]);
    expect(ids(map.get(parent.id)!)).toEqual([a.id, b.id]);
    expect(map.has(a.id)).toBe(false);
  });
});

describe('planDrop: drag to reorder, nest and un-nest', () => {
  // A
  //   A1
  //   A2
  // B
  // C
  const rows: FlatRow[] = [
    { id: 'A', depth: 0, parentId: null },
    { id: 'A1', depth: 1, parentId: 'A' },
    { id: 'A2', depth: 1, parentId: 'A' },
    { id: 'B', depth: 0, parentId: null },
    { id: 'C', depth: 0, parentId: null },
  ];
  it('reorders top-level tasks without nesting', () => {
    expect(planDrop(rows, 'C', 'B', 0, 26)).toEqual({ parentId: null, depth: 0, afterId: 'A', beforeId: 'B' });
  });
  it('nests a task under the one above when dragged right in place', () => {
    expect(planDrop(rows, 'C', 'C', 30, 26)).toEqual({ parentId: 'B', depth: 1, afterId: null, beforeId: null });
  });
  it('moves a subtask out a level when dragged left, placing it after its old parent', () => {
    expect(planDrop(rows, 'A2', 'A2', -30, 26)).toEqual({ parentId: null, depth: 0, afterId: 'A', beforeId: 'B' });
  });
  it('lets a subtask go one level deeper, under its sibling', () => {
    expect(planDrop(rows, 'A2', 'A2', 30, 26)).toEqual({ parentId: 'A1', depth: 2, afterId: null, beforeId: null });
  });
  it('keeps a row between two subtasks inside their parent', () => {
    expect(planDrop(rows, 'C', 'A2', -60, 26)).toMatchObject({ parentId: 'A', depth: 1, afterId: 'A1', beforeId: 'A2' });
  });
  it('never drops a task inside its own subtasks', () => {
    expect(planDrop(rows, 'A', 'A2', 0, 26)).toBeNull();
  });
  it('cannot nest the first row, which has nothing above it', () => {
    expect(planDrop(rows, 'A', 'A', 80, 26)).toMatchObject({ parentId: null, depth: 0 });
  });
});
