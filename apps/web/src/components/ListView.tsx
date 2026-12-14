import { describeRecurrence } from '@drippy/shared';
import { useState, type Dispatch, type SetStateAction } from 'react';
import { useSearchParams } from 'react-router';
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent, type DragMoveEvent } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { generateKeyBetween } from 'fractional-indexing';
import type { ListMeta, Member, Task } from '../lib/api.ts';
import type { Group } from '../lib/viewlogic.ts';
import { useCreateTask, useUpdateTask } from '../lib/taskMutations.ts';
import { useTaskRights } from '../lib/queries.ts';
import { DueDate, FieldValue, PeoplePicker, PriorityPicker, StatusPill } from './TaskBits.tsx';
import { formatDuration } from '../lib/time.ts';
import { childrenByParent, planDrop, type DropPlan, type FlatRow } from '../lib/viewlogic.ts';
import { TagChips } from './TagPicker.tsx';
import { QuickAdd } from './QuickAdd.tsx';

interface Props {
  ws: string;
  listId: string;
  meta: ListMeta;
  groups: Group[];
  members: Member[];
  allTasks: Task[];
  /** Drag to reorder only makes sense when the view shows manual order. */
  manualOrder: boolean;
  /** Show subtasks under their parent (▸ to open) instead of as rows of their own. */
  tree: boolean;
  expandAll: boolean;
  selected: Set<string>;
  onSelect: Dispatch<SetStateAction<Set<string>>>;
}

/** The Time column: logged time, and the estimate when there is one. */
function showTime(meta: ListMeta) {
  return meta.drips.time_tracking || meta.drips.time_estimates;
}

export function ListView(props: Props) {
  const { meta } = props;
  const fields = meta.drips.custom_fields ? meta.fields : [];
  const cols = [
    '28px',
    'minmax(260px, 1fr)',
    '120px',
    ...(meta.drips.due_dates ? ['110px'] : []),
    ...(meta.drips.priority ? ['100px'] : []),
    ...(showTime(meta) ? ['110px'] : []),
    ...fields.map(() => '150px'),
  ].join(' ');
  const shownIds = props.groups.flatMap((g) => g.tasks.map((t) => t.id));
  const allOn = shownIds.length > 0 && shownIds.every((id) => props.selected.has(id));
  const children = childrenByParent(props.allTasks);

  return (
    <div className="list-view" style={{ ['--cols' as string]: cols }}>
      <div className="lv-row lv-head">
        <span className="lv-check">
          <input
            type="checkbox"
            aria-label={allOn ? 'Clear selection' : 'Select all shown tasks'}
            checked={allOn}
            onChange={() => props.onSelect(allOn ? new Set() : new Set(shownIds))}
          />
        </span>
        <span>Name</span>
        <span>Assignees</span>
        {meta.drips.due_dates && <span>Due</span>}
        {meta.drips.priority && <span>Priority</span>}
        {showTime(meta) && <span>Time</span>}
        {fields.map((f) => (
          <span key={f.id} className="ellipsis" title={f.required ? `${f.name} (required)` : f.name}>
            {f.name}
            {f.required && <span className="req-star" aria-hidden> *</span>}
          </span>
        ))}
      </div>
      {props.groups.map((g) => (
        <GroupBlock key={g.key} group={g} {...props} childMap={children} />
      ))}
      {props.tree && props.manualOrder && meta.drips.subtasks && (
        <p className="lv-hint muted small">Drag a task to the right to make it a subtask of the one above it, or to the left to move it out a level.</p>
      )}
    </div>
  );
}

const INDENT = 26;

function GroupBlock({
  group,
  ws,
  listId,
  meta,
  members,
  manualOrder,
  groups,
  tree,
  expandAll,
  selected,
  onSelect,
  childMap,
}: Props & { group: Group; childMap: Map<string, Task[]> }) {
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const isOpen = (id: string) => opened[id] ?? expandAll;
  const toggleSelect = (id: string) =>
    onSelect((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const [open, setOpen] = useState(true);
  const [adding, setAdding] = useState(false);
  /** Where the row being dragged would land, so it can be drawn at that depth. */
  const [projected, setProjected] = useState<DropPlan | null>(null);
  const rights = useTaskRights(listId);
  const create = useCreateTask(ws, listId);
  const update = useUpdateTask(ws, listId);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  // The rows as drawn: open subtasks follow their parent, at any depth.
  const byId = new Map<string, Task>();
  const flat: (FlatRow & { task: Task })[] = [];
  const walk = (t: Task, depth: number, seen: Set<string>) => {
    if (seen.has(t.id)) return;
    seen.add(t.id);
    byId.set(t.id, t);
    flat.push({ id: t.id, depth, parentId: depth ? t.parentTaskId : null, task: t });
    if (tree && isOpen(t.id)) for (const c of childMap.get(t.id) ?? []) walk(c, depth + 1, seen);
  };
  const seen = new Set<string>();
  for (const t of group.tasks) walk(t, 0, seen);
  const nesting = !!(tree && manualOrder && meta.drips.subtasks);

  const plan = (e: DragMoveEvent | DragEndEvent) =>
    e.over ? planDrop(flat, String(e.active.id), String(e.over.id), nesting ? e.delta.x : 0, INDENT) : null;

  const onDragEnd = (e: DragEndEvent) => {
    setProjected(null);
    const p = plan(e);
    const task = byId.get(String(e.active.id));
    if (!p || !task) return;
    const parentNow = flat.find((r) => r.id === task.id)?.parentId ?? null;
    const moved = p.parentId !== parentNow;
    if (!moved && e.active.id === e.over?.id) return;
    const after = p.afterId ? byId.get(p.afterId) : undefined;
    const before = p.beforeId ? byId.get(p.beforeId) : undefined;
    update.mutate({
      id: task.id,
      ...(moved ? { parentTaskId: p.parentId } : {}),
      afterId: p.afterId,
      beforeId: p.beforeId,
      optimisticPosition: safeKey(after?.position ?? null, before?.position ?? null),
    });
    // Show where it went: open the new parent.
    if (moved && p.parentId) setOpened((o) => ({ ...o, [p.parentId!]: true }));
  };

  const showHeader = groups.length > 1 || group.key !== 'all';
  return (
    <section className="lv-group">
      {showHeader && (
        <button className="lv-group-head" onClick={() => setOpen(!open)}>
          <span className="twisty">{open ? '▾' : '▸'}</span>
          <span className="group-label" style={{ ['--c' as string]: group.color ?? 'var(--ink-3)' }}>
            {group.label}
          </span>
          <span className="muted small">{group.tasks.length}</span>
        </button>
      )}
      {open && (
        <>
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragMove={(e) => nesting && setProjected(plan(e))}
            onDragCancel={() => setProjected(null)}
            onDragEnd={onDragEnd}
          >
            <SortableContext items={flat.map((r) => r.id)} strategy={verticalListSortingStrategy}>
              {flat.map(({ task: t, depth }) => {
                const kids = childMap.get(t.id) ?? [];
                return (
                  <Row
                    key={t.id}
                    task={t}
                    meta={meta}
                    members={members}
                    depth={depth}
                    dragDepth={projected ? projected.depth : null}
                    canEdit={rights.edit && !t.linked}
                    draggable={manualOrder && rights.edit && !t.linked && (depth === 0 || nesting)}
                    subtaskCount={kids.length}
                    twisty={tree && kids.length > 0 ? { open: isOpen(t.id), toggle: () => setOpened((o) => ({ ...o, [t.id]: !isOpen(t.id) })) } : null}
                    checked={selected.has(t.id)}
                    onCheck={() => toggleSelect(t.id)}
                    onChange={(p) => update.mutate({ id: t.id, ...p })}
                  />
                );
              })}
            </SortableContext>
          </DndContext>
          {rights.create &&
            (adding ? (
              <div className="lv-add">
                <QuickAdd meta={meta} members={members} preset={group.patch} onCreate={(body) => create.mutate(body)} onClose={() => setAdding(false)} />
              </div>
            ) : (
              <button className="lv-add-btn" onClick={() => setAdding(true)}>
                + Add task
              </button>
            ))}
        </>
      )}
    </section>
  );
}

/** A position key for the optimistic update; tolerant of odd neighbours. */
export function safeKey(a: string | null, b: string | null) {
  try {
    return generateKeyBetween(a, b);
  } catch {
    return generateKeyBetween(a, null);
  }
}

function Row({
  task,
  meta,
  members,
  canEdit,
  draggable,
  subtaskCount,
  depth,
  dragDepth,
  twisty,
  checked,
  onCheck,
  onChange,
}: {
  task: Task;
  meta: ListMeta;
  members: Member[];
  canEdit: boolean;
  draggable: boolean;
  subtaskCount: number;
  depth: number;
  /** While this row is dragged: the depth it would land at. */
  dragDepth: number | null;
  twisty: { open: boolean; toggle: () => void } | null;
  checked: boolean;
  onCheck: () => void;
  onChange: (p: Record<string, unknown>) => void;
}) {
  const [, setParams] = useSearchParams();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: task.id, disabled: !draggable });
  const status = meta.statuses.find((s) => s.id === task.statusId);
  const fields = meta.drips.custom_fields ? meta.fields : [];
  const done = status?.category === 'done' || status?.category === 'closed';
  return (
    <div
      ref={setNodeRef}
      className={`lv-row task-row ${isDragging ? 'dragging' : ''} ${done ? 'done' : ''} ${checked ? 'selected' : ''} ${depth ? 'nested' : ''}`}
      style={{ transform: CSS.Transform.toString(transform && { ...transform, x: 0 }), transition }}
      onClick={() => setParams((p) => (p.set('task', task.id), p))}
      {...attributes}
      {...(draggable ? listeners : {})}
    >
      <span className="lv-check" onClick={(e) => e.stopPropagation()}>
        <input type="checkbox" aria-label={`Select ${task.title}`} checked={checked} onChange={onCheck} />
      </span>
      <span className="lv-name" style={{ paddingLeft: (isDragging && dragDepth !== null ? dragDepth : depth) * INDENT }}>
        {twisty ? (
          <button
            className="twisty-btn"
            aria-expanded={twisty.open}
            aria-label={`${twisty.open ? 'Hide' : 'Show'} ${subtaskCount} subtask${subtaskCount === 1 ? '' : 's'}`}
            onClick={(e) => (e.stopPropagation(), twisty.toggle())}
            onPointerDown={(e) => e.stopPropagation()}
          >
            {twisty.open ? '▾' : '▸'}
          </button>
        ) : (
          <span className="twisty-btn spacer" aria-hidden />
        )}
        <StatusPill status={status} statuses={meta.statuses} disabled={!canEdit} onChange={(statusId) => onChange({ statusId })} />
        {task.parentTaskId && !depth && <span className="sub-mark">↳</span>}
        {task.taskKey && <span className="badge mono">{task.taskKey}</span>}
        <span className="ellipsis title">{task.title}</span>
        {meta.drips.tags && <TagChips ids={task.tagIds} tags={meta.tags} />}
        {task.linked && <span className="badge" title="Lives in another List">linked</span>}
        {!!task.openBlockers && (
          <span className="badge dep-badge" title={`Waiting on ${task.openBlockers} unfinished task${task.openBlockers === 1 ? '' : 's'}`}>
            ⧗ {task.openBlockers}
          </span>
        )}
        {task.recurrence && (
          <span className="badge" title={describeRecurrence(task.recurrence)}>
            ↻
          </span>
        )}
        {subtaskCount > 0 && !twisty && <span className="badge">⑂ {subtaskCount}</span>}
        {!!task.commentCount && <span className="badge">✎ {task.commentCount}</span>}
      </span>
      <span>
        <PeoplePicker value={task.assigneeIds} members={members} disabled={!canEdit} onChange={(assigneeIds) => onChange({ assigneeIds })} />
      </span>
      {meta.drips.due_dates && (
        <span>
          <DueDate value={task.dueDate} done={done} disabled={!canEdit} onChange={(dueDate) => onChange({ dueDate })} />
        </span>
      )}
      {meta.drips.priority && (
        <span>
          <PriorityPicker value={task.priority} disabled={!canEdit} onChange={(priority) => onChange({ priority })} />
        </span>
      )}
      {showTime(meta) && <TimeCell task={task} meta={meta} />}
      {fields.map((f) => (
        <span key={f.id}>
          <FieldValue
            field={f}
            value={task.customValues[f.id]}
            members={members}
            disabled={!canEdit}
            onChange={(v) => onChange({ customValues: { [f.id]: v } })}
          />
        </span>
      ))}
    </div>
  );
}

function TimeCell({ task, meta }: { task: Task; meta: ListMeta }) {
  const logged = meta.drips.time_tracking && task.timeSeconds ? formatDuration(task.timeSeconds) : null;
  const est = meta.drips.time_estimates && task.timeEstimate !== null ? formatDuration(task.timeEstimate * 60) : null;
  if (!logged && !est) return <span className="muted small">—</span>;
  const over = !!est && !!task.timeSeconds && task.timeSeconds > (task.timeEstimate ?? 0) * 60;
  return (
    <span className={`small time-cell${over ? ' over' : ''}`} title={[logged && `${logged} logged`, est && `${est} estimated`].filter(Boolean).join(', ')}>
      {logged ?? '0m'}
      {est && <span className="muted"> / {est}</span>}
    </span>
  );
}
