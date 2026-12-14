import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { del, patch, type ListMeta, type Task } from '../lib/api.ts';
import { keys, useSession, useTaskRights } from '../lib/queries.ts';

/**
 * The bar shown while tasks are selected in List view: one change for all of
 * them. Each task is saved on its own, so the server's rules (required
 * fields, blockers, rights) still apply per task; refusals are listed after.
 */
export function BulkBar({ ws, listId, meta, taskIds, onClear }: { ws: string; listId: string; meta: ListMeta; taskIds: string[]; onClear: () => void }) {
  const qc = useQueryClient();
  const rights = useTaskRights(listId);
  const meId = useSession().data?.user.id;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const n = taskIds.length;

  const cached = () => qc.getQueryData<Task[]>(keys.tasks(ws, listId)) ?? [];
  const run = async (label: string, each: (t: Task) => Promise<unknown> | null, clearAfter = false) => {
    setBusy(true);
    setProblem(null);
    const byId = new Map(cached().map((t) => [t.id, t]));
    const targets = taskIds.map((id) => byId.get(id)).filter((t): t is Task => !!t);
    const results = await Promise.allSettled(targets.map((t) => each(t)));
    const failed = results.flatMap((r, i) => (r.status === 'rejected' ? [`${targets[i]!.title}: ${(r.reason as Error).message}`] : []));
    await qc.invalidateQueries({ queryKey: keys.tasks(ws, listId) });
    setBusy(false);
    if (failed.length) setProblem(`${label}: ${failed.length} of ${targets.length} not changed. ${failed.slice(0, 3).join('; ')}${failed.length > 3 ? '…' : ''}`);
    else if (clearAfter) onClear();
  };

  const setStatus = (statusId: string) => statusId && run('Status', (t) => (t.statusId === statusId ? null : patch(`/w/${ws}/tasks/${t.id}`, { statusId })));
  const assignMe = () =>
    meId && run('Assign', (t) => (t.assigneeIds.includes(meId) ? null : patch(`/w/${ws}/tasks/${t.id}`, { assigneeIds: [...t.assigneeIds, meId] })));
  const setDue = (dueDate: string) => run('Due date', (t) => patch(`/w/${ws}/tasks/${t.id}`, { dueDate: dueDate || null }));
  const remove = () =>
    confirm(`Delete ${n} task${n === 1 ? '' : 's'}? Their subtasks go too.`) && run('Delete', (t) => del(`/w/${ws}/tasks/${t.id}`), true);

  return (
    <div className="bulk-bar" role="toolbar" aria-label="Change selected tasks">
      <strong>{n} selected</strong>
      {rights.edit && (
        <>
          <select aria-label="Set status" value="" disabled={busy} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Status…</option>
            {meta.statuses.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <button className="btn small" disabled={busy || !meId} onClick={assignMe}>
            Assign to me
          </button>
          {meta.drips.due_dates && (
            <label className="tool">
              Due
              <input type="date" aria-label="Set due date" disabled={busy} onChange={(e) => setDue(e.target.value)} />
            </label>
          )}
        </>
      )}
      {rights.del && (
        <button className="btn small danger" disabled={busy} onClick={remove}>
          Delete
        </button>
      )}
      <button className="icon-btn" aria-label="Clear selection" onClick={onClear}>
        ✕
      </button>
      {problem && (
        <p className="bulk-problem" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
