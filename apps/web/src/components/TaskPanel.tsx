import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { del, patch, post, type ListMeta } from '../lib/api.ts';
import { keys, useCan, useListMeta, useMembers, useSession, useTask, useTaskRights, useTree } from '../lib/queries.ts';
import { useCreateTask, useDeleteTask, useUpdateTask, type TaskPatch } from '../lib/taskMutations.ts';
import { DueDate, Estimate, FieldValue, TaskKey, PeoplePicker, PriorityPicker, StatusPill, hue } from './TaskBits.tsx';
import { QuickAdd } from './QuickAdd.tsx';
import { Dependencies } from './Dependencies.tsx';
import { initials } from '../lib/viewlogic.ts';
import { containsMention, isFilled, subtaskEstimateTotals } from '@drippy/shared';
import { MentionComposer } from './MentionComposer.tsx';
import { TimeTrackingPanel } from './TimeTrackingPanel.tsx';

export function TaskPanel({
  ws,
  taskId,
  listId: viewingListId,
  onClose,
}: {
  ws: string;
  taskId: string;
  listId: string;
  meta: ListMeta;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { data, error } = useTask(ws, taskId);
  const tree = useTree(ws);
  const taskHomeListId = data?.task.listId;
  const homeListId = taskHomeListId && tree.data && !tree.data.lists.some((l) => l.id === taskHomeListId) ? viewingListId : taskHomeListId ?? viewingListId;
  const meta = useListMeta(ws, homeListId);
  const members = useMembers(ws).data ?? [];
  const session = useSession();
  const rights = useTaskRights(homeListId);
  const canManageMembers = useCan()('members.manage');
  const update = useUpdateTask(ws, homeListId);
  const remove = useDeleteTask(ws, homeListId);
  const createSub = useCreateTask(ws, homeListId);
  const [addingSub, setAddingSub] = useState(false);
  const [comment, setComment] = useState('');
  const [mentionIds, setMentionIds] = useState<string[]>([]);
  const [showHistory, setShowHistory] = useState(false);

  useEffect(() => {
    // Escape closes the panel, unless it is cancelling an edit in a text box.
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.closest('input, textarea, select');
      if (e.key === 'Escape' && !typing) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: keys.task(ws, taskId) });
    qc.invalidateQueries({ queryKey: keys.tasks(ws, homeListId) });
  };
  const change = (p: TaskPatch) => update.mutate({ id: taskId, ...p }, { onSettled: refresh });

  if (error)
    return (
      <Drawer onClose={onClose}>
        <p className="error">{(error as Error).message}</p>
      </Drawer>
    );
  if (!data || !meta.data) return <Drawer onClose={onClose}>Loading…</Drawer>;

  const { task, links, subtasks, comments, activity, alsoInListIds } = data;
  const m = meta.data;
  const canEdit = rights.edit;
  const nameOf = (userId: string | null) => members.find((x) => x.userId === userId)?.name ?? 'Someone';
  const listName = (id: string) => tree.data?.lists.find((l) => l.id === id)?.name ?? 'a List';
  const sameSpaceLists = tree.data?.lists.filter((l) => l.spaceId === m.space.id && l.id !== task.listId && !alsoInListIds.includes(l.id)) ?? [];

  async function sendComment() {
    if (!comment.trim()) return;
    const validMentionIds = mentionIds.filter((id) => {
      const member = members.find((x) => x.userId === id);
      return member && containsMention(comment, member.name);
    });
    await post(`/w/${ws}/tasks/${taskId}/comments`, { body: comment, mentionIds: validMentionIds });
    setComment('');
    setMentionIds([]);
    refresh();
  }

  return (
    <Drawer onClose={onClose}>
      <div className="panel-top">
        {m.drips.task_ids && <TaskKey ws={ws} value={task.taskKey} copy />}
        <span className="muted small">
          {m.space.name} / {m.list.name}
        </span>
        <span className="grow" />
        {rights.del && (
          <button
            className="btn small ghost danger"
            onClick={() => confirm('Delete this task and its subtasks?') && remove.mutate(task.id, { onSuccess: onClose })}
          >
            Delete
          </button>
        )}
        <button className="icon-btn" onClick={onClose} title="Close (Esc)">
          ×
        </button>
      </div>

      <TitleEditor key={task.id + task.title} value={task.title} disabled={!canEdit} onSave={(title) => change({ title })} />

      <dl className="props">
        <dt>Status</dt>
        <dd>
          <StatusPill status={m.statuses.find((s) => s.id === task.statusId)} statuses={m.statuses} disabled={!canEdit} onChange={(statusId) => change({ statusId })} />
        </dd>
        <dt>Assignees</dt>
        <dd>
          <PeoplePicker value={task.assigneeIds} members={members} disabled={!canEdit} onChange={(assigneeIds) => change({ assigneeIds })} />
        </dd>
        {m.drips.due_dates && (
          <>
            <dt>Due</dt>
            <dd>
              <DueDate value={task.dueDate} disabled={!canEdit} onChange={(dueDate) => change({ dueDate })} />
            </dd>
          </>
        )}
        {m.drips.time_estimates && (
          <>
            <dt>Estimate</dt>
            <dd>
              <Estimate
                value={task.timeEstimate}
                rollup={subtaskEstimateTotals([task, ...subtasks]).get(task.id)}
                disabled={!canEdit}
                onChange={(timeEstimate) => change({ timeEstimate })}
              />
            </dd>
          </>
        )}
        {m.drips.priority && (
          <>
            <dt>Priority</dt>
            <dd>
              <PriorityPicker value={task.priority} disabled={!canEdit} onChange={(priority) => change({ priority })} />
            </dd>
          </>
        )}
        {m.drips.custom_fields &&
          m.fields.map((f) => (
            <FieldRow key={f.id} name={f.name} required={f.required && !isFilled(f.type, task.customValues[f.id])}>
              <FieldValue field={f} value={task.customValues[f.id]} members={members} disabled={!canEdit} onChange={(v) => change({ customValues: { [f.id]: v } })} />
            </FieldRow>
          ))}
        {m.drips.multi_list && (
          <>
            <dt>Also in</dt>
            <dd className="also-in">
              {alsoInListIds.map((id) => (
                <span key={id} className="chip">
                  {listName(id)}
                  {canEdit && (
                    <button className="icon-btn" onClick={() => del(`/w/${ws}/tasks/${taskId}/lists/${id}`).then(refresh)}>
                      ×
                    </button>
                  )}
                </span>
              ))}
              {canEdit && sameSpaceLists.length > 0 && (
                <select
                  className="bare-select"
                  value=""
                  onChange={(e) => e.target.value && post(`/w/${ws}/tasks/${taskId}/lists`, { listId: e.target.value }).then(refresh, (err) => alert(err.message))}
                >
                  <option value="">+ Add to List</option>
                  {sameSpaceLists.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              )}
            </dd>
          </>
        )}
      </dl>

      <DescriptionEditor key={task.id + task.updatedAt} value={task.description} disabled={!canEdit} onSave={(description) => change({ description })} />

      {m.drips.dependencies && <Dependencies ws={ws} taskId={task.id} links={links} canEdit={canEdit} onChanged={refresh} />}

      <TimeTrackingPanel ws={ws} taskId={task.id} canEdit={canEdit} canManageMembers={canManageMembers} enabled={m.drips.time_tracking === true} />

      {m.drips.subtasks && !task.parentTaskId && (
        <section className="panel-section">
          <h3>Subtasks {subtasks.length > 0 && <span className="muted small">{subtasks.filter((s) => ['done', 'closed'].includes(m.statuses.find((x) => x.id === s.statusId)?.category ?? '')).length}/{subtasks.length}</span>}</h3>
          {subtasks.map((s) => (
            <div key={s.id} className="subtask">
              <StatusPill
                status={m.statuses.find((x) => x.id === s.statusId)}
                statuses={m.statuses}
                disabled={!canEdit}
                onChange={(statusId) => patch(`/w/${ws}/tasks/${s.id}`, { statusId }).then(refresh)}
              />
              <span className="ellipsis">{s.title}</span>
            </div>
          ))}
          {rights.create &&
            (addingSub ? (
              <QuickAdd
                meta={m}
                members={members}
                placeholder="Subtask name, then Enter"
                onCreate={(body) => createSub.mutate({ ...body, parentTaskId: task.id }, { onSettled: refresh })}
                onClose={() => setAddingSub(false)}
              />
            ) : (
              <button className="btn small ghost" onClick={() => setAddingSub(true)}>
                + Add subtask
              </button>
            ))}
        </section>
      )}

      <section className="panel-section">
        <h3>Comments</h3>
        {comments.length === 0 && <p className="muted small">No comments yet.</p>}
        {comments.map((c) => (
          <div key={c.id} className="comment">
            <span className="avatar" style={{ background: hue(c.authorId ?? '') }}>
              {initials(nameOf(c.authorId))}
            </span>
            <div className="grow">
              <div className="comment-head">
                <b>{nameOf(c.authorId)}</b>
                <span className="muted small">
                  {new Date(c.createdAt).toLocaleString()} {c.editedAt && '(edited)'}
                </span>
                {c.authorId === session.data?.user.id && (
                  <button className="link small" onClick={() => del(`/w/${ws}/comments/${c.id}`).then(refresh)}>
                    Delete
                  </button>
                )}
              </div>
              <div className="comment-body">{c.body}</div>
            </div>
          </div>
        ))}
        {rights.comment && (
          <div className="composer">
            <MentionComposer value={comment} mentionIds={mentionIds} members={members} onChange={setComment} onMentionIdsChange={setMentionIds} onSubmit={sendComment} />
            <button className="btn small primary" disabled={!comment.trim()} onClick={sendComment}>
              Comment
            </button>
          </div>
        )}
      </section>

      <section className="panel-section">
        <button className="link small" onClick={() => setShowHistory(!showHistory)}>
          {showHistory ? 'Hide history' : `Show history (${activity.length})`}
        </button>
        {showHistory && (
          <ul className="history">
            {activity.map((a) => (
              <li key={a.id}>
                <b>{nameOf(a.actorId)}</b> {describe(a.action, a.change)} <span className="muted small">{new Date(a.createdAt).toLocaleString()}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </Drawer>
  );
}

function describe(action: string, change: Record<string, unknown>) {
  if (action === 'updated') return `changed ${Object.keys(change).join(', ')}`;
  return action.replace(/_/g, ' ');
}

function FieldRow({ name, required, children }: { name: string; required?: boolean; children: React.ReactNode }) {
  return (
    <>
      <dt className="ellipsis" title={required ? `${name}: required before the status can change` : name}>
        {name}
        {required && <span className="required-mark"> *</span>}
      </dt>
      <dd>{children}</dd>
    </>
  );
}

function Drawer({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="drawer">{children}</aside>
    </>
  );
}

function TitleEditor({ value, onSave, disabled }: { value: string; onSave: (v: string) => void; disabled: boolean }) {
  const [v, setV] = useState(value);
  return (
    <textarea
      className="title-editor"
      rows={1}
      value={v}
      disabled={disabled}
      onChange={(e) => setV(e.target.value.replace(/\n/g, ''))}
      onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), (e.target as HTMLTextAreaElement).blur())}
      onBlur={() => v.trim() && v !== value && onSave(v.trim())}
    />
  );
}

function DescriptionEditor({ value, onSave, disabled }: { value: string; onSave: (v: string) => void; disabled: boolean }) {
  const [v, setV] = useState(value);
  return (
    <textarea
      className="description"
      placeholder={disabled ? 'No description' : 'Add a description…'}
      value={v}
      disabled={disabled}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v !== value && onSave(v)}
    />
  );
}
