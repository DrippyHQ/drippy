import { Checklist, TaskExtras } from './TaskExtras.tsx';
import { Dependencies } from './Dependencies.tsx';
import { TimeTracking } from './TimeTracking.tsx';
import { FollowButton } from './FollowButton.tsx';
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { del, patch, post, type Attachment, type ListMeta } from '../lib/api.ts';
import { keys, useListMeta, useMembers, useSession, useTask, useTaskRights, useTasks, useTree, useWorkspace } from '../lib/queries.ts';
import { MentionText, MentionTextarea } from './Mentions.tsx';
import { useCreateTask, useDeleteTask, useUpdateTask, type TaskPatch } from '../lib/taskMutations.ts';
import { DueDate, FieldValue, PeoplePicker, PriorityPicker, RepeatPicker, StatusPill, Face } from './TaskBits.tsx';
import { InlineInput } from './InlineInput.tsx';
import { TagPicker } from './TagPicker.tsx';
import { useSearchParams } from 'react-router';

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
  const homeListId = data?.task.listId ?? viewingListId;
  const meta = useListMeta(ws, homeListId);
  const members = useMembers(ws).data ?? [];
  const session = useSession();
  const tree = useTree(ws);
  const rights = useTaskRights(homeListId);
  const me = useWorkspace(ws).data?.me;
  const update = useUpdateTask(ws, homeListId);
  const remove = useDeleteTask(ws);
  const createSub = useCreateTask(ws, homeListId);
  const [addingSub, setAddingSub] = useState(false);
  const [, setParams] = useSearchParams();
  const listTasks = useTasks(ws, homeListId);
  const openTask = (id: string) => setParams((p) => (p.set('task', id), p));
  const [comment, setComment] = useState('');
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

  const { task, subtasks, comments, activity, alsoInListIds } = data;
  const m = meta.data;
  const canEdit = rights.edit;
  const nameOf = (userId: string | null) => members.find((x) => x.userId === userId)?.name ?? 'Someone';
  const listName = (id: string) => tree.data?.lists.find((l) => l.id === id)?.name ?? 'a List';
  const sameSpaceLists = tree.data?.lists.filter((l) => l.spaceId === m.space.id && l.id !== task.listId && !alsoInListIds.includes(l.id)) ?? [];

  async function sendComment() {
    if (!comment.trim()) return;
    await post(`/w/${ws}/tasks/${taskId}/comments`, { body: comment });
    setComment('');
    refresh();
  }

  return (
    <Drawer onClose={onClose}>
      <div className="panel-top">
        <span className="muted small">
          {m.space.name} / {m.list.name}{task.taskKey ? <> / <code>{task.taskKey}</code></> : null}
        </span>
        <span className="grow" />
        <FollowButton ws={ws} taskId={task.id} />
        {rights.del && (
          <button
            className="btn small ghost danger"
            onClick={() => {
              if (!confirm('Move this task and its subtasks to Trash?')) return;
              onClose();
              remove.mutate(task.id);
            }}
          >
            Delete
          </button>
        )}
        <button className="icon-btn" onClick={onClose} title="Close (Esc)">
          ×
        </button>
      </div>

      <TaskExtras key={task.id} ws={ws} task={task} canCreate={rights.create} open={openTask} />
      <TitleEditor key={task.id + task.title} value={task.title} disabled={!canEdit} onSave={(title) => change({ title })} />

      <dl className="props">
        {task.parentTaskId && (
          <>
            <dt>Subtask of</dt>
            <dd className="parent-row">
              <button className="link-btn ellipsis" onClick={() => openTask(task.parentTaskId!)}>
                {(() => {
                  const parent = listTasks.data?.find((t) => t.id === task.parentTaskId);
                  return parent ? `${parent.taskKey ? `${parent.taskKey} ` : ''}${parent.title}` : 'Parent task';
                })()}
              </button>
              {canEdit && (
                <button className="btn small ghost" onClick={() => change({ parentTaskId: null })}>
                  Move to top level
                </button>
              )}
            </dd>
          </>
        )}
        <dt>Status</dt>
        <dd>
          <StatusPill
            status={m.statuses.find((s) => s.id === task.statusId)}
            statuses={m.statuses}
            disabled={!canEdit}
            onChange={(statusId) => {
              const finishing = ['done', 'closed'].includes(m.statuses.find((s) => s.id === statusId)?.category ?? '');
              const waiting = data.blockedBy.filter((t) => !t.done).length;
              if (finishing && waiting && !confirm(`This task is still waiting on ${waiting} unfinished task${waiting === 1 ? '' : 's'}. Finish it anyway?`)) return;
              change({ statusId });
            }}
          />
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
          <FieldRow name="Estimate">
            <input
              type="number"
              min="0"
              max="525600"
              step="1"
              value={task.timeEstimate ?? ''}
              disabled={!canEdit}
              placeholder="Minutes"
              onChange={(e) => change({ timeEstimate: e.target.value === '' ? null : Number(e.target.value) })}
            />
          </FieldRow>
        )}
        {!task.parentTaskId && (
          <>
            <dt>Repeat</dt>
            <dd>
              <RepeatPicker value={task.recurrence} dueDate={task.dueDate} disabled={!canEdit} onChange={(recurrence) => change({ recurrence })} />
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
        {m.drips.tags && (
          <>
            <dt>Tags</dt>
            <dd>
              <TagPicker
                ws={ws}
                spaceId={m.space.id}
                tags={m.tags}
                value={task.tagIds}
                disabled={!canEdit}
                canCreate={!!me && !me.isGuest && canEdit}
                onChange={(tagIds) => change({ tagIds })}
              />
            </dd>
          </>
        )}
        {m.drips.custom_fields &&
          m.fields.map((f) => (
            <FieldRow key={f.id} name={f.name}>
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

      <Checklist key={`checklist-${task.id}`} items={task.checklist} disabled={!canEdit || update.isPending} save={(checklist) => change({ checklist })} />
      <DescriptionEditor key={task.id + task.updatedAt} value={task.description} disabled={!canEdit} onSave={(description) => change({ description })} />

      {m.drips.subtasks && (
        <section className="panel-section">
          <h3>Subtasks {subtasks.length > 0 && <span className="muted small">{subtasks.filter((s) => m.statuses.find((x) => x.id === s.statusId)?.category === 'done').length}/{subtasks.length}</span>}</h3>
          {subtasks.map((s) => (
            <div key={s.id} className="subtask">
              <StatusPill
                status={m.statuses.find((x) => x.id === s.statusId)}
                statuses={m.statuses}
                disabled={!canEdit}
                onChange={(statusId) => patch(`/w/${ws}/tasks/${s.id}`, { statusId }).then(refresh)}
              />
              <button className="link-btn ellipsis" onClick={() => openTask(s.id)}>
                {s.taskKey && <span className="badge mono">{s.taskKey}</span>} {s.title}
              </button>
            </div>
          ))}
          {rights.create &&
            (addingSub ? (
              <InlineInput
                keepOpen
                placeholder="Subtask name, then Enter"
                onDone={(title) => {
                  if (title === null) return setAddingSub(false);
                  createSub.mutate({ title, parentTaskId: task.id }, { onSettled: refresh });
                }}
              />
            ) : (
              <button className="btn small ghost" onClick={() => setAddingSub(true)}>
                + Add subtask
              </button>
            ))}
        </section>
      )}

      <Dependencies ws={ws} taskId={task.id} blockedBy={data.blockedBy} blocking={data.blocking} canEdit={canEdit} onChange={refresh} />

      {me && !me.isGuest && (
        <TimeTracking ws={ws} taskId={task.id} members={members} myId={session.data?.user.id} canManageAll={me.permissions.includes('members.manage')} />
      )}

      <Attachments
        ws={ws}
        taskId={task.id}
        files={data.attachments}
        canUpload={canEdit}
        myId={session.data?.user.id}
        canDeleteAny={canEdit && !me?.isGuest}
        onChange={refresh}
      />

      <section className="panel-section">
        <h3>Comments</h3>
        {comments.length === 0 && <p className="muted small">No comments yet.</p>}
        {comments.map((c) => (
          <div key={c.id} className="comment">
            <Face member={members.find((x) => x.userId === c.authorId)} userId={c.authorId ?? ''} name={nameOf(c.authorId)} />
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
              <div className="comment-body">
                <MentionText text={c.body} members={members} />
              </div>
            </div>
          </div>
        ))}
        {rights.comment && (
          <div className="composer">
            <MentionTextarea
              placeholder="Write a comment… Type @ to mention someone. (⌘/Ctrl + Enter to send)"
              value={comment}
              onChange={setComment}
              members={members}
              onSubmit={sendComment}
            />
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
  if (action === 'attached') return `attached ${String(change.name ?? 'a file')}`;
  if (action === 'detached') return `removed ${String(change.name ?? 'a file')}`;
  return action.replace(/_/g, ' ');
}

function FieldRow({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="ellipsis" title={name}>
        {name}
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

const formatSize = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

/** Files on the task. Images show a thumbnail; everything opens or downloads from the API. */
function Attachments({
  ws,
  taskId,
  files,
  canUpload,
  canDeleteAny,
  myId,
  onChange,
}: {
  ws: string;
  taskId: string;
  files: Attachment[];
  canUpload: boolean;
  canDeleteAny: boolean;
  myId: string | undefined;
  onChange: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!files.length && !canUpload) return null;

  async function uploadFiles(list: FileList | null) {
    if (!list?.length) return;
    setBusy(true);
    setError('');
    try {
      for (const f of Array.from(list)) {
        const body = new FormData();
        body.append('file', f);
        const res = await fetch(`/api/w/${ws}/tasks/${taskId}/attachments`, { method: 'POST', body, credentials: 'same-origin' });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `Upload failed (${res.status})`);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
      onChange();
    }
  }

  return (
    <section
      className="panel-section"
      onDragOver={(e) => canUpload && e.preventDefault()}
      onDrop={(e) => {
        if (!canUpload) return;
        e.preventDefault();
        void uploadFiles(e.dataTransfer.files);
      }}
    >
      <h3>Files</h3>
      <div className="files">
        {files.map((f) => {
          const url = `/api/w/${ws}/attachments/${f.id}`;
          return (
            <div key={f.id} className="file">
              <a href={url} target="_blank" rel="noreferrer" className="file-thumb">
                {f.contentType.startsWith('image/') && f.contentType !== 'image/svg+xml' ? (
                  <img src={url} alt="" loading="lazy" />
                ) : (
                  <span>{f.name.split('.').pop()?.slice(0, 4).toUpperCase() || 'FILE'}</span>
                )}
              </a>
              <div className="grow">
                <a href={`${url}?download=1`} className="ellipsis file-name" title={f.name}>
                  {f.name}
                </a>
                <div className="muted small">
                  {formatSize(f.size)}
                  {(canDeleteAny || (canUpload && f.uploadedBy === myId)) && (
                    <>
                      {' · '}
                      <button
                        className="link small"
                        onClick={() => confirm(`Remove ${f.name}?`) && del(`/w/${ws}/attachments/${f.id}`).then(onChange)}
                      >
                        Remove
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      {canUpload && (
        <label className="btn small ghost">
          {busy ? 'Uploading…' : '+ Attach files'}
          <input
            type="file"
            multiple
            hidden
            disabled={busy}
            onChange={(e) => (void uploadFiles(e.target.files), (e.target.value = ''))}
          />
        </label>
      )}
      {canUpload && <span className="muted small"> or drop files here</span>}
      {error && <p className="error">{error}</p>}
    </section>
  );
}
