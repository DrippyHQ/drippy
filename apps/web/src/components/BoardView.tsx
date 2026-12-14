import { describeRecurrence } from '@drippy/shared';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { ListMeta, Member, Task } from '../lib/api.ts';
import { PRIORITY_META, formatDue, isOverdue, type Group } from '../lib/viewlogic.ts';
import { useCreateTask, useUpdateTask } from '../lib/taskMutations.ts';
import { useTaskRights } from '../lib/queries.ts';
import { Avatars } from './TaskBits.tsx';
import { QuickAdd } from './QuickAdd.tsx';
import { formatDuration } from '../lib/time.ts';
import { safeKey } from './ListView.tsx';

export function BoardView({
  ws,
  listId,
  meta,
  groups,
  members,
  manualOrder,
}: {
  ws: string;
  listId: string;
  meta: ListMeta;
  groups: Group[];
  members: Member[];
  manualOrder: boolean;
}) {
  const rights = useTaskRights(listId);
  const update = useUpdateTask(ws, listId);
  const [active, setActive] = useState<Task | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const groupOf = (id: string) => groups.find((g) => g.key === id || g.tasks.some((t) => t.id === id));

  const onDragStart = (e: DragStartEvent) => setActive(groups.flatMap((g) => g.tasks).find((t) => t.id === e.active.id) ?? null);

  const onDragEnd = (e: DragEndEvent) => {
    setActive(null);
    if (!e.over) return;
    const taskId = String(e.active.id);
    const from = groupOf(taskId);
    const to = groupOf(String(e.over.id));
    if (!from || !to) return;
    const rest = to.tasks.filter((t) => t.id !== taskId);
    const overIndex = rest.findIndex((t) => t.id === e.over!.id);
    const index = overIndex < 0 ? rest.length : overIndex;
    const before = rest[index - 1] ?? null;
    const after = rest[index] ?? null;
    const changes: Record<string, unknown> = from.key !== to.key ? { ...(to.patch ?? {}) } : {};
    if (manualOrder) {
      Object.assign(changes, {
        afterId: before?.id ?? null,
        beforeId: after?.id ?? null,
        optimisticPosition: safeKey(before?.position ?? null, after?.position ?? null),
      });
    }
    if (Object.keys(changes).length) update.mutate({ id: taskId, ...changes });
  };

  return (
    <DndContext sensors={sensors} collisionDetection={closestCorners} onDragStart={onDragStart} onDragEnd={onDragEnd}>
      <div className="board">
        {groups.map((g) => (
          <Column key={g.key} group={g} ws={ws} listId={listId} meta={meta} members={members} canEdit={rights.edit} canCreate={rights.create} />
        ))}
      </div>
      <DragOverlay>{active && <Card task={active} meta={meta} members={members} overlay />}</DragOverlay>
    </DndContext>
  );
}

function Column({
  group,
  ws,
  listId,
  meta,
  members,
  canEdit,
  canCreate,
}: {
  group: Group;
  ws: string;
  listId: string;
  meta: ListMeta;
  members: Member[];
  canEdit: boolean;
  canCreate: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: group.key, disabled: !canEdit || !group.patch });
  const [adding, setAdding] = useState(false);
  const create = useCreateTask(ws, listId);
  return (
    <div className={`column ${isOver ? 'over' : ''}`} style={{ ['--c' as string]: group.color ?? 'var(--ink-3)' }}>
      <div className="column-head">
        <span className="group-label">{group.label}</span>
        <span className="muted small">{group.tasks.length}</span>
      </div>
      <div ref={setNodeRef} className="column-body">
        <SortableContext items={group.tasks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
          {group.tasks.map((t) => (
            <SortableCard key={t.id} task={t} meta={meta} members={members} disabled={!canEdit || !!t.linked} />
          ))}
        </SortableContext>
        {canCreate &&
          (adding ? (
            <QuickAdd meta={meta} members={members} preset={group.patch} className="inline-input card-input" placeholder="Task name, then Enter" onCreate={(body) => create.mutate(body)} onClose={() => setAdding(false)} />
          ) : (
            <button className="column-add" onClick={() => setAdding(true)}>
              + Add task
            </button>
          ))}
      </div>
    </div>
  );
}

function SortableCard({ task, meta, members, disabled }: { task: Task; meta: ListMeta; members: Member[]; disabled: boolean }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: task.id, disabled });
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.3 : 1 }} {...attributes} {...listeners}>
      <Card task={task} meta={meta} members={members} />
    </div>
  );
}

function Card({ task, meta, members, overlay }: { task: Task; meta: ListMeta; members: Member[]; overlay?: boolean }) {
  const [, setParams] = useSearchParams();
  const labels = meta.drips.custom_fields
    ? meta.fields
        .filter((f) => f.type === 'dropdown' && task.customValues[f.id])
        .map((f) => f.config.options?.find((o) => o.id === task.customValues[f.id]))
        .filter(Boolean)
    : [];
  return (
    <div className={`card ${overlay ? 'overlay' : ''}`} onClick={() => setParams((p) => (p.set('task', task.id), p))}>
      {labels.length > 0 && (
        <div className="card-tags">
          {labels.map((o) => (
            <span key={o!.id} className="tag" style={o!.color ? { background: o!.color + '22', color: o!.color } : undefined}>
              {o!.label}
            </span>
          ))}
        </div>
      )}
      <div className="card-title">{task.title}</div>
      {task.taskKey && <span className="badge mono">{task.taskKey}</span>}
      <div className="card-meta">
        <Avatars ids={task.assigneeIds} members={members} />
        <span className="grow" />
        {meta.drips.priority && task.priority && (
          <span className="small" style={{ color: PRIORITY_META[task.priority].color }}>
            ⚑
          </span>
        )}
        {meta.drips.due_dates && task.dueDate && <span className={`small ${isOverdue(task.dueDate) && meta.statuses.find((s) => s.id === task.statusId)?.category !== 'done' ? 'overdue' : 'muted'}`}>{formatDue(task.dueDate)}</span>}
        {!!task.openBlockers && (
          <span className="small dep-warn" title={`Waiting on ${task.openBlockers} unfinished task${task.openBlockers === 1 ? '' : 's'}`}>
            ⧗ {task.openBlockers}
          </span>
        )}
        {task.recurrence && (
          <span className="small muted" title={describeRecurrence(task.recurrence)}>
            ↻
          </span>
        )}
        {!!task.timeSeconds && (
          <span className="time-badge" title="Time logged">
            ◷ {formatDuration(task.timeSeconds)}
          </span>
        )}
        {meta.drips.time_estimates && task.timeEstimate !== null && <span className="time-badge" title="Time estimate">⌛ {formatDuration(task.timeEstimate * 60)}</span>}
        {!!task.commentCount && <span className="small muted">✎ {task.commentCount}</span>}
      </div>
    </div>
  );
}
