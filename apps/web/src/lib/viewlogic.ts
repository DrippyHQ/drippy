import type { ViewConfig } from '@drippy/shared';
import type { ListMeta, Member, Task } from './api.ts';

export const PRIORITY_META = {
  urgent: { label: 'Urgent', color: '#d64545', rank: 0 },
  high: { label: 'High', color: '#e8833a', rank: 1 },
  normal: { label: 'Normal', color: '#4a7bd0', rank: 2 },
  low: { label: 'Low', color: '#9aa3b2', rank: 3 },
} as const;

/** Value of a task for a view field key: 'status', 'priority', 'assignee', 'due', 'title', or 'cf:<id>'. */
function valueOf(task: Task, field: string): unknown {
  switch (field) {
    case 'status':
      return task.statusId;
    case 'priority':
      return task.priority;
    case 'assignee':
      return task.assigneeIds;
    case 'due':
      return task.dueDate;
    case 'estimate':
      return task.timeEstimate;
    case 'tags':
      return task.tagIds;
    case 'title':
      return task.title;
    default:
      return field.startsWith('cf:') ? task.customValues[field.slice(3)] : undefined;
  }
}

const isEmpty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

/**
 * A filter value that stands for whoever is looking, so a saved "Assigned to me" view
 * shows each person their own tasks.
 */
export const ME = '@me';

export function applyFilters(tasks: Task[], config: ViewConfig, meId?: string): Task[] {
  return tasks.filter((t) =>
    config.filters.every((raw) => {
      const f = raw.value === ME ? { ...raw, value: meId } : raw;
      const v = valueOf(t, f.field);
      switch (f.op) {
        case 'empty':
          return isEmpty(v);
        case 'not_empty':
          return !isEmpty(v);
        case 'is':
          return Array.isArray(v) ? v.includes(f.value) : v === f.value;
        case 'is_not':
          return Array.isArray(v) ? !v.includes(f.value) : v !== f.value;
        case 'contains':
          return String(v ?? '').toLowerCase().includes(String(f.value ?? '').toLowerCase());
        case 'before':
          return !isEmpty(v) && String(v) < String(f.value);
        case 'after':
          return !isEmpty(v) && String(v) > String(f.value);
      }
    }),
  );
}

export function sortTasks(tasks: Task[], config: ViewConfig, meta: ListMeta): Task[] {
  const byPosition = (a: Task, b: Task) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0);
  if (!config.sort) return [...tasks].sort(byPosition);
  const { field, dir } = config.sort;
  const statusRank = new Map(meta.statuses.map((s, i) => [s.id, i]));
  const key = (t: Task): string | number | null => {
    if (field === 'status') return statusRank.get(t.statusId) ?? 99;
    if (field === 'priority') return t.priority ? PRIORITY_META[t.priority].rank : 9;
    const v = valueOf(t, field);
    if (isEmpty(v)) return null;
    return typeof v === 'number' ? v : String(v).toLowerCase();
  };
  return [...tasks].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    if (ka === kb) return byPosition(a, b);
    if (ka === null) return 1; // empty values last either way
    if (kb === null) return -1;
    return (ka < kb ? -1 : 1) * (dir === 'asc' ? 1 : -1);
  });
}

export interface Group {
  key: string;
  label: string;
  color?: string;
  /** What to set on a task dropped into this group. */
  patch: Record<string, unknown> | null;
  tasks: Task[];
}

export function groupTasks(tasks: Task[], groupBy: string | null, meta: ListMeta, members: Member[]): Group[] {
  if (!groupBy) return [{ key: 'all', label: 'All tasks', patch: null, tasks }];
  if (groupBy === 'status') {
    return meta.statuses.map((s) => ({
      key: s.id,
      label: s.name,
      color: s.color,
      patch: { statusId: s.id },
      tasks: tasks.filter((t) => t.statusId === s.id),
    }));
  }
  if (groupBy === 'priority') {
    const groups: Group[] = (Object.keys(PRIORITY_META) as (keyof typeof PRIORITY_META)[]).map((p) => ({
      key: p,
      label: PRIORITY_META[p].label,
      color: PRIORITY_META[p].color,
      patch: { priority: p },
      tasks: tasks.filter((t) => t.priority === p),
    }));
    groups.push({ key: 'none', label: 'No priority', patch: { priority: null }, tasks: tasks.filter((t) => !t.priority) });
    return groups;
  }
  if (groupBy === 'assignee') {
    const byMember = new Map<string, Task[]>();
    const unassigned: Task[] = [];
    for (const task of tasks) {
      if (!task.assigneeIds.length) unassigned.push(task);
      for (const id of task.assigneeIds) {
        const bucket = byMember.get(id);
        if (!bucket) byMember.set(id, [task]);
        else if (bucket.at(-1) !== task) bucket.push(task);
      }
    }
    const groups: Group[] = [];
    for (const { userId, name } of members) {
      const assigned = byMember.get(userId);
      if (assigned) groups.push({ key: userId, label: name, patch: { assigneeIds: [userId] }, tasks: assigned });
    }
    groups.push({ key: 'none', label: 'Unassigned', patch: { assigneeIds: [] }, tasks: unassigned });
    return groups;
  }
  if (groupBy.startsWith('cf:')) {
    const field = meta.fields.find((f) => f.id === groupBy.slice(3));
    if (field?.type === 'dropdown') {
      const groups: Group[] = (field.config.options ?? []).map((o) => ({
        key: o.id,
        label: o.label,
        color: o.color,
        patch: { customValues: { [field.id]: o.id } },
        tasks: tasks.filter((t) => t.customValues[field.id] === o.id),
      }));
      groups.push({
        key: 'none',
        label: `No ${field.name}`,
        patch: { customValues: { [field.id]: null } },
        tasks: tasks.filter((t) => !t.customValues[field.id]),
      });
      return groups;
    }
  }
  return [{ key: 'all', label: 'All tasks', patch: null, tasks }];
}

/**
 * Tasks a view shows before filters: closed tasks, and everything under a
 * closed task, are left out unless the view shows closed tasks.
 */
export function visibleTasks(tasks: Task[], config: Pick<ViewConfig, 'showClosed'>, meta: ListMeta): Task[] {
  if (config.showClosed) return tasks;
  const closedIds = new Set(meta.statuses.filter((s) => s.category === 'closed').map((s) => s.id));
  if (!closedIds.size) return tasks;
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const closed = new Map<string, boolean>();
  const isClosed = (t: Task, seen = new Set<string>()): boolean => {
    const known = closed.get(t.id);
    if (known !== undefined) return known;
    const parent = t.parentTaskId ? byId.get(t.parentTaskId) : undefined;
    // `seen` guards against a parent loop in bad data.
    const result = closedIds.has(t.statusId) || (!!parent && !seen.has(parent.id) && isClosed(parent, seen.add(t.id)));
    closed.set(t.id, result);
    return result;
  };
  return tasks.filter((t) => !isClosed(t));
}

/** Everything between the raw tasks and what a List or Board view draws. */
export function buildGroups(tasks: Task[], config: ViewConfig, viewType: 'list' | 'board' | 'calendar', meta: ListMeta, members: Member[], meId?: string): Group[] {
  return groupVisibleTasks(visibleTasks(tasks, config, meta), config, viewType, meta, members, meId);
}

export function groupVisibleTasks(visible: Task[], config: ViewConfig, viewType: 'list' | 'board' | 'calendar', meta: ListMeta, members: Member[], meId?: string): Group[] {
  const top = config.showSubtasks ? visible : visible.filter((t) => !t.parentTaskId);
  const sorted = sortTasks(applyFilters(top, config, meId), config, meta);
  const groupBy = viewType === 'board' ? (config.groupBy ?? 'status') : viewType === 'calendar' ? null : config.groupBy;
  const grouped = groupTasks(sorted, groupBy, meta, members);
  if (groupBy !== 'status' || config.showClosed) return grouped;
  const closedIds = new Set(meta.statuses.filter((s) => s.category === 'closed').map((s) => s.id));
  return grouped.filter((g) => !closedIds.has(g.key));
}

export function groupOptions(meta: ListMeta) {
  const opts = [
    { value: '', label: 'None' },
    { value: 'status', label: 'Status' },
    { value: 'assignee', label: 'Assignee' },
  ];
  if (meta.drips.priority) opts.push({ value: 'priority', label: 'Priority' });
  for (const f of meta.fields) if (f.type === 'dropdown') opts.push({ value: `cf:${f.id}`, label: f.name });
  return opts;
}

export function sortOptions(meta: ListMeta) {
  const opts = [
    { value: '', label: 'Manual order' },
    { value: 'title', label: 'Name' },
    { value: 'status', label: 'Status' },
  ];
  if (meta.drips.priority) opts.push({ value: 'priority', label: 'Priority' });
  if (meta.drips.due_dates) opts.push({ value: 'due', label: 'Due date' });
  if (meta.drips.time_estimates) opts.push({ value: 'estimate', label: 'Time estimate' });
  for (const f of meta.fields) if (['text', 'number', 'date'].includes(f.type)) opts.push({ value: `cf:${f.id}`, label: f.name });
  return opts;
}

export function initials(name: string) {
  return name
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

export function formatDue(date: string | null) {
  if (!date) return '';
  const d = new Date(`${date}T00:00:00`);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((d.getTime() - today.getTime()) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export const isOverdue = (date: string | null) => !!date && date < new Date().toISOString().slice(0, 10);

/** How many top-level tasks a view hides because they are closed. */
export function closedCount(tasks: Task[], meta: ListMeta): number {
  const closedIds = new Set(meta.statuses.filter((s) => s.category === 'closed').map((s) => s.id));
  return tasks.filter((t) => !t.parentTaskId && closedIds.has(t.statusId)).length;
}

/** The subtasks of each task among `tasks`, in manual order. */
export function childrenByParent(tasks: Task[]): Map<string, Task[]> {
  const out = new Map<string, Task[]>();
  for (const t of tasks) {
    if (!t.parentTaskId) continue;
    const list = out.get(t.parentTaskId) ?? [];
    list.push(t);
    out.set(t.parentTaskId, list);
  }
  for (const list of out.values()) list.sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0));
  return out;
}

/** One row of a List view as drawn: subtasks follow their parent, one step deeper. */
export interface FlatRow {
  id: string;
  depth: number;
  parentId: string | null;
}

export interface DropPlan {
  parentId: string | null;
  depth: number;
  /** The siblings the task lands between, for its new position. */
  afterId: string | null;
  beforeId: string | null;
}

/**
 * Where a dragged row lands. Moving it up or down puts it between the rows
 * there; moving it right by `indent` px or more makes it a subtask of the
 * row above it, and left moves it out a level. It can't land deeper than one
 * step below the row above, or shallower than the row below (that would split
 * the tree), and never inside its own subtasks.
 */
export function planDrop(rows: FlatRow[], activeId: string, overId: string, deltaX: number, indent: number): DropPlan | null {
  const from = rows.findIndex((r) => r.id === activeId);
  const to = rows.findIndex((r) => r.id === overId);
  if (from < 0 || to < 0) return null;
  const active = rows[from]!;
  let end = from + 1;
  while (end < rows.length && rows[end]!.depth > active.depth) end++;
  if (to > from && to < end) return null; // onto its own subtasks
  const rest = [...rows.slice(0, from), ...rows.slice(end)];
  const ins = to === from ? from : to > from ? rest.findIndex((r) => r.id === overId) + 1 : rest.findIndex((r) => r.id === overId);
  const above = rest[ins - 1];
  const below = rest[ins];
  const max = above ? above.depth + 1 : 0;
  const min = below ? Math.min(below.depth, max) : 0;
  const depth = Math.max(min, Math.min(max, active.depth + Math.round(deltaX / indent)));
  let parent: FlatRow | undefined = above;
  while (parent && parent.depth > depth - 1) parent = rest.find((r) => r.id === parent!.parentId);
  const parentId = depth === 0 ? null : (parent?.id ?? null);
  const siblings = rest.map((r, i) => ({ r, i })).filter(({ r }) => r.parentId === parentId && r.depth === depth);
  const after = [...siblings].reverse().find(({ i }) => i < ins)?.r ?? null;
  const before = siblings.find(({ i }) => i >= ins)?.r ?? null;
  return { parentId, depth, afterId: after?.id ?? null, beforeId: before?.id ?? null };
}
