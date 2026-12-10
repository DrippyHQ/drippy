import { useState } from 'react';
import { post } from '../lib/api.ts';
import { useWsMutation } from '../lib/queries.ts';

type Format = 'csv' | 'trello' | 'asana' | 'clickup';
interface Summary {
  tasks: number;
  subtasks: number;
  unmatchedStatuses: string[];
  unmatchedPeople: string[];
  subtasksFlattened: number;
  fields: string[];
}

const FORMATS: { value: Format; label: string; accept: string; hint: string }[] = [
  { value: 'csv', label: 'Drippy or any CSV', accept: '.csv,text/csv', hint: 'Needs a Title or Name column. Status, Priority, Due Date, Assignees, Description and columns named like your custom fields are read too.' },
  { value: 'trello', label: 'Trello (JSON)', accept: '.json,application/json', hint: 'In Trello: board menu › Print, export and share › Export as JSON. Checklist items become subtasks.' },
  { value: 'asana', label: 'Asana (CSV)', accept: '.csv,text/csv', hint: 'In Asana: project menu › Export/Print › CSV. Sections become statuses where the names match.' },
  { value: 'clickup', label: 'ClickUp (CSV)', accept: '.csv,text/csv', hint: 'In ClickUp: List or view menu › Export › CSV.' },
];

/** Upload another tool's export into a List: preview first, then create. */
export function ImportDialog({ ws, listId, onClose }: { ws: string; listId: string; onClose: () => void }) {
  const [format, setFormat] = useState<Format>('csv');
  const [file, setFile] = useState<{ name: string; content: string } | null>(null);
  const [preview, setPreview] = useState<Summary | null>(null);
  const [error, setError] = useState('');
  const [done, setDone] = useState<number | null>(null);
  const f = FORMATS.find((x) => x.value === format)!;

  const send = useWsMutation(ws, (dryRun: boolean) =>
    post<{ summary: Summary; created?: number }>(`/w/${ws}/lists/${listId}/import`, { format, content: file!.content, dryRun }),
  );
  const run = (dryRun: boolean) => {
    setError('');
    send.mutate(dryRun, {
      onSuccess: (r) => (dryRun ? setPreview(r.summary) : setDone(r.created ?? 0)),
      onError: (e) => setError(e.message),
    });
  };
  const pick = async (input: HTMLInputElement) => {
    const chosen = input.files?.[0];
    setPreview(null);
    setError('');
    if (!chosen) return setFile(null);
    if (chosen.size > 15 * 1024 * 1024) return setError('That file is over 15 MB.');
    if (chosen.name.endsWith('.json')) setFormat('trello');
    setFile({ name: chosen.name, content: await chosen.text() });
  };

  return (
    <div className="modal-scrim" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>Import tasks</h2>
        {done !== null ? (
          <>
            <p>
              Imported {done} task{done === 1 ? '' : 's'}.
            </p>
            <div className="row gap right">
              <button className="btn primary" onClick={onClose}>
                Done
              </button>
            </div>
          </>
        ) : (
          <>
            <label className="field-label">From</label>
            <select value={format} onChange={(e) => (setFormat(e.target.value as Format), setPreview(null))}>
              {FORMATS.map((x) => (
                <option key={x.value} value={x.value}>
                  {x.label}
                </option>
              ))}
            </select>
            <p className="muted small">{f.hint}</p>
            <input type="file" accept={f.accept} onChange={(e) => pick(e.target)} />
            {error && <p className="error">{error}</p>}
            {preview && (
              <div className="import-preview">
                <p>
                  <b>{preview.tasks}</b> task{preview.tasks === 1 ? '' : 's'}
                  {!!preview.subtasks && (
                    <>
                      {' '}
                      and <b>{preview.subtasks}</b> subtask{preview.subtasks === 1 ? '' : 's'}
                    </>
                  )}{' '}
                  will be added to this List.
                </p>
                {!!preview.fields.length && <p className="small">Custom fields filled: {preview.fields.join(', ')}.</p>}
                {!!preview.unmatchedStatuses.length && (
                  <p className="small">
                    No status here called {preview.unmatchedStatuses.map((s) => `"${s}"`).join(', ')}. Those tasks go to the first open status (or the
                    first done status if they were finished).
                  </p>
                )}
                {!!preview.unmatchedPeople.length && (
                  <p className="small">Not members of this workspace, so left unassigned: {preview.unmatchedPeople.join(', ')}.</p>
                )}
                {!!preview.subtasksFlattened && (
                  <p className="small">Subtasks are off in this Space, so {preview.subtasksFlattened} subtasks come in as ordinary tasks.</p>
                )}
              </div>
            )}
            <div className="row gap right">
              <button className="btn ghost" onClick={onClose}>
                Cancel
              </button>
              {preview ? (
                <button className="btn primary" disabled={send.isPending} onClick={() => run(false)}>
                  {send.isPending ? 'Importing…' : 'Import'}
                </button>
              ) : (
                <button className="btn primary" disabled={!file || send.isPending} onClick={() => run(true)}>
                  {send.isPending ? 'Reading…' : 'Preview'}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
