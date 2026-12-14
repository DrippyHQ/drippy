import { offerUndo } from './UndoTrash.tsx';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { post, type ListMeta, type Task } from '../lib/api.ts';

type BulkResult = { id: string; ok: true } | { id: string; ok: false; error: string };
import { keys, useSession, useTaskRights } from '../lib/queries.ts';

/**
 * The bar shown while tasks are selected in List view: one change for all of
 * them, sent as one request. The server still applies its rules (required
 * fields, rights) to each task; refusals are listed after.
 */
export function BulkBar({ ws, listId, meta, taskIds, onClear }: { ws: string; listId: string; meta: ListMeta; taskIds: string[]; onClear: () => void }) {
  const qc = useQueryClient();
  const rights = useTaskRights(listId);
  const meId = useSession().data?.user.id;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const n = taskIds.length;

  const titles = () => new Map((qc.getQueryData<Task[]>(keys.tasks(ws, listId)) ?? []).map((t) => [t.id, t.title]));
  // One request for the whole selection; the server checks each task and says which it refused.
  const run = async (label: string, path: string, body: Record<string, unknown>, clearAfter = false) => {
    setBusy(true);
    setProblem(null);
    try {
      const { results, roots } = await post<{ results: BulkResult[]; roots?: string[] }>(`/w/${ws}/tasks/${path}`, { ids: taskIds, ...body });
      if (roots) offerUndo(ws, roots);
      const names = titles();
      const failed = results.flatMap((r) => (r.ok ? [] : [`${names.get(r.id) ?? 'A task'}: ${r.error}`]));
      if (failed.length) setProblem(`${label}: ${failed.length} of ${results.length} not changed. ${failed.slice(0, 3).join('; ')}${failed.length > 3 ? '…' : ''}`);
      else if (clearAfter) onClear();
    } catch (err) {
      setProblem(`${label}: ${(err as Error).message}`);
    }
    await qc.invalidateQueries({ queryKey: keys.ws(ws) });
    setBusy(false);
  };

  const setStatus = (statusId: string) => statusId && run('Status', 'bulk', { set: { statusId } });
  const assignMe = () => meId && run('Assign', 'bulk', { addAssigneeIds: [meId] });
  const setDue = (dueDate: string) => run('Due date', 'bulk', { set: { dueDate: dueDate || null } });
  const remove = () => confirm(`Move ${n} task${n === 1 ? '' : 's'} and their subtasks to Trash?`) && run('Delete', 'bulk-delete', {}, true);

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
