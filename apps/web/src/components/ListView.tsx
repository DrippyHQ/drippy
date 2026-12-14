import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { generateKeyBetween } from 'fractional-indexing';
import type { ListMeta, Member, Task } from '../lib/api.ts';
import type { Group } from '../lib/viewlogic.ts';
import { useCreateTask, useUpdateTask } from '../lib/taskMutations.ts';
import { useTaskRights } from '../lib/queries.ts';
import { subtaskEstimateTotals } from '@drippy/shared';
import { DueDate, Estimate, FieldValue, TaskKey, PeoplePicker, PriorityPicker, StatusPill } from './TaskBits.tsx';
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
}

export function ListView(props: Props) {
  const { meta } = props;
  const fields = meta.drips.custom_fields ? meta.fields : [];
  const cols = [
    'minmax(260px, 1fr)',
    '120px',
    ...(meta.drips.due_dates ? ['110px'] : []),
    ...(meta.drips.priority ? ['100px'] : []),
    ...(meta.drips.time_estimates ? ['120px'] : []),
    ...fields.map(() => '150px'),
  ].join(' ');

  return (
    <div className="list-view" style={{ ['--cols' as string]: cols }}>
      <div className="lv-row lv-head">
        <span>Name</span>
        <span>Assignees</span>
        {meta.drips.due_dates && <span>Due</span>}
        {meta.drips.priority && <span>Priority</span>}
        {meta.drips.time_estimates && <span>Estimate</span>}
        {fields.map((f) => (
          <span key={f.id} className="ellipsis" title={f.required ? `${f.name} (required)` : f.name}>
            {f.name}
            {f.required && <span className="required-mark"> *</span>}
          </span>
        ))}
      </div>
      {props.groups.map((g) => (
        <GroupBlock key={g.key} group={g} {...props} />
      ))}
    </div>
  );
}

function GroupBlock({ group, ws, listId, meta, members, allTasks, manualOrder, groups }: Props & { group: Group }) {
  const [open, setOpen] = useState(true);
  const [adding, setAdding] = useState(false);
  const rights = useTaskRights(listId);
  const create = useCreateTask(ws, listId);
  const update = useUpdateTask(ws, listId);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const rollups = useMemo(() => subtaskEstimateTotals(allTasks), [allTasks]);

  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const ids = group.tasks.map((t) => t.id);
    const from = ids.indexOf(String(e.active.id));
    const to = ids.indexOf(String(e.over.id));
    const rest = group.tasks.filter((t) => t.id !== e.active.id);
    const before = rest[to - 1] ?? null; // the task that will sit above
    const after = rest[to] ?? null; // the task that will sit below
    if (from < 0 || to < 0) return;
    update.mutate({
      id: String(e.active.id),
      afterId: before?.id ?? null,
      beforeId: after?.id ?? null,
      optimisticPosition: safeKey(before?.position ?? null, after?.position ?? null),
    });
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
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={group.tasks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
              {group.tasks.map((t) => (
                <Row
                  key={t.id}
                  task={t}
                  meta={meta}
                  members={members}
                  canEdit={rights.edit && !t.linked}
                  draggable={manualOrder && rights.edit && !t.linked}
                  subtaskCount={allTasks.filter((x) => x.parentTaskId === t.id).length}
                  rollup={rollups.get(t.id)}
                  onChange={(p) => update.mutate({ id: t.id, ...p })}
                />
              ))}
            </SortableContext>
          </DndContext>
          {rights.create &&
            (adding ? (
              <div className="lv-add">
                <QuickAdd
                  meta={meta}
                  members={members}
                  preset={group.patch}
                  onCreate={(body) => create.mutate(body)}
                  onClose={() => setAdding(false)}
                />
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
  rollup,
  onChange,
}: {
  task: Task;
  meta: ListMeta;
  members: Member[];
  canEdit: boolean;
  draggable: boolean;
  subtaskCount: number;
  rollup?: number;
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
      className={`lv-row task-row ${isDragging ? 'dragging' : ''} ${done ? 'done' : ''}`}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      onClick={() => setParams((p) => (p.set('task', task.id), p))}
      {...attributes}
      {...(draggable ? listeners : {})}
    >
      <span className="lv-name">
        <StatusPill status={status} statuses={meta.statuses} disabled={!canEdit} onChange={(statusId) => onChange({ statusId })} />
        {task.parentTaskId && <span className="sub-mark">↳</span>}
        {meta.drips.task_ids && <TaskKey value={task.taskKey} />}
        <span className="ellipsis title">{task.title}</span>
        {task.linked && <span className="badge" title="Lives in another List">linked</span>}
        {meta.drips.dependencies && !!task.blockedBy && (
          <span className="badge blocked" title={`Waiting on ${task.blockedBy} open task${task.blockedBy === 1 ? '' : 's'}`}>
            Blocked
          </span>
        )}
        {subtaskCount > 0 && <span className="badge">⑂ {subtaskCount}</span>}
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
      {meta.drips.time_estimates && (
        <span>
          <Estimate value={task.timeEstimate} rollup={rollup} disabled={!canEdit} onChange={(timeEstimate) => onChange({ timeEstimate })} />
        </span>
      )}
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
