import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { DRIPS, FIELD_TYPES } from '@drippy/shared';
import { del, get, patch, post, put, type FieldDef, type Status, type Tag } from '../lib/api.ts';
import { useTree, useWsId, useWsMutation } from '../lib/queries.ts';

export function SpaceSettingsPage() {
  const ws = useWsId();
  const spaceId = useParams().space!;
  const tree = useTree(ws);
  const space = tree.data?.spaces.find((s) => s.id === spaceId);
  const lists = tree.data?.lists.filter((l) => l.spaceId === spaceId) ?? [];
  const [scope, setScope] = useState<{ type: 'space' | 'list'; id: string }>({ type: 'space', id: spaceId });
  useEffect(() => setScope({ type: 'space', id: spaceId }), [spaceId]);

  if (!space) return <div className="center muted">Loading…</div>;
  return (
    <div className="settings">
      <h1>
        <span className="space-dot big" style={{ background: space.color }} /> {space.name}
      </h1>
      <SpaceBasics ws={ws} spaceId={spaceId} name={space.name} color={space.color} />

      <h2>Statuses</h2>
      <p className="muted">Every List in this Space uses these, unless a List has its own.</p>
      <label className="tool">
        Edit statuses for
        <select value={`${scope.type}:${scope.id}`} onChange={(e) => {
          const [type, id] = e.target.value.split(':') as ['space' | 'list', string];
          setScope({ type, id });
        }}>
          <option value={`space:${spaceId}`}>The whole Space</option>
          {lists.map((l) => (
            <option key={l.id} value={`list:${l.id}`}>
              List: {l.name}
            </option>
          ))}
        </select>
      </label>
      <StatusEditor key={`${scope.type}:${scope.id}`} ws={ws} scopeType={scope.type} scopeId={scope.id} />

      <h2>Custom fields</h2>
      <p className="muted">Fields added here appear on every task in the Space.</p>
      <FieldsEditor ws={ws} spaceId={spaceId} />

      <h2>Tags</h2>
      <p className="muted">Tags are shared by every List in this Space. Anyone who edits tasks can add one while tagging a task.</p>
      <TagsEditor ws={ws} spaceId={spaceId} />

      <h2>Drips</h2>
      <p className="muted">Turn features on or off for this Space. Off keeps the data; it just hides the feature.</p>
      <DripsEditor ws={ws} spaceId={spaceId} />

      <h2>Task IDs</h2>
      <p className="muted">
        Give every task in this Space a short ID like <code>{space.taskPrefix ?? 'MKT'}-42</code>. Each Space needs its own prefix. A task that
        moves to another Space gets an ID there, and its old ID keeps working.
      </p>
      <TaskIdsEditor key={`${space.taskPrefix}:${space.nextTaskNumber}`} ws={ws} spaceId={spaceId} prefix={space.taskPrefix} next={space.nextTaskNumber} />
    </div>
  );
}

function TaskIdsEditor({ ws, spaceId, prefix, next }: { ws: string; spaceId: string; prefix: string | null; next: number }) {
  const [draft, setDraft] = useState(prefix ?? '');
  const [startAt, setStartAt] = useState(String(next));
  const save = useWsMutation(ws, (body: { prefix: string; startAt?: number }) => put(`/w/${ws}/spaces/${spaceId}/task-ids`, body));
  const startNum = Number(startAt);
  const changedStart = startAt !== String(next) && Number.isInteger(startNum) && startNum >= 1;
  const dirty = draft.trim().toUpperCase() !== (prefix ?? '') || changedStart;
  return (
    <form
      className="row gap wrap card-box"
      onSubmit={(e) => {
        e.preventDefault();
        if (prefix && draft.trim().toUpperCase() !== prefix && !confirm(`Rename every ${prefix}-… ID to ${draft.trim().toUpperCase()}-…? Old IDs keep working.`)) return;
        save.mutate({ prefix: draft, ...(changedStart ? { startAt: startNum } : {}) }, { onError: (err) => alert(err.message) });
      }}
    >
      <label className="tool">
        Prefix
        <input
          required
          className="mono"
          placeholder="MKT"
          maxLength={10}
          pattern="[A-Za-z][A-Za-z0-9]{1,9}"
          title="2 to 10 letters or digits, starting with a letter"
          value={draft}
          onChange={(e) => setDraft(e.target.value.toUpperCase())}
        />
      </label>
      <label className="tool" title={prefix ? 'The number the next new task gets. It can only go up.' : 'The number the oldest task gets.'}>
        {prefix ? 'Next number' : 'Start at'}
        <input type="number" min={prefix ? next : 1} value={startAt} onChange={(e) => setStartAt(e.target.value)} style={{ width: 110 }} />
      </label>
      <button className="btn primary" disabled={!dirty || save.isPending}>
        {prefix ? 'Save' : 'Turn on task IDs'}
      </button>
    </form>
  );
}

function SpaceBasics({ ws, spaceId, name, color }: { ws: string; spaceId: string; name: string; color: string }) {
  const save = useWsMutation(ws, (body: { name?: string; color?: string }) => patch(`/w/${ws}/spaces/${spaceId}`, body));
  return (
    <div className="row gap card-box">
      <label className="tool">
        Name
        <input defaultValue={name} key={name} onBlur={(e) => e.target.value !== name && save.mutate({ name: e.target.value })} />
      </label>
      <label className="tool">
        Colour
        <input type="color" defaultValue={color} key={color} onBlur={(e) => e.target.value !== color && save.mutate({ color: e.target.value })} />
      </label>
    </div>
  );
}

type DraftStatus = Pick<Status, 'name' | 'color' | 'category'> & { id?: string };

function StatusEditor({ ws, scopeType, scopeId }: { ws: string; scopeType: 'space' | 'list'; scopeId: string }) {
  const current = useQuery({
    queryKey: ['ws', ws, 'statuses', scopeType, scopeId],
    queryFn: () => get<{ statuses: Status[] }>(`/w/${ws}/statuses?scopeType=${scopeType}&scopeId=${scopeId}`).then((r) => r.statuses),
  });
  const [draft, setDraft] = useState<DraftStatus[] | null>(null);
  const save = useWsMutation(ws, (statuses: DraftStatus[]) => put(`/w/${ws}/statuses`, { scopeType, scopeId, statuses }));
  const reset = useWsMutation(ws, () => del(`/w/${ws}/lists/${scopeId}/statuses`));

  const rows: DraftStatus[] = draft ?? current.data ?? [];
  const inherited = scopeType === 'list' && current.data?.length === 0 && !draft;
  const set = (i: number, p: Partial<DraftStatus>) => setDraft(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const move = (i: number, d: number) => {
    const next = [...rows];
    const [x] = next.splice(i, 1);
    next.splice(i + d, 0, x!);
    setDraft(next);
  };

  if (inherited)
    return (
      <div className="card-box">
        <p className="muted">This List uses the Space's statuses.</p>
        <button
          className="btn"
          onClick={() =>
            setDraft([
              { name: 'To do', color: '#8a94a6', category: 'todo' },
              { name: 'In progress', color: '#2f80ed', category: 'active' },
              { name: 'Done', color: '#27ae60', category: 'done' },
              { name: 'Closed', color: '#5f6b7a', category: 'closed' },
            ])
          }
        >
          Give this List its own statuses
        </button>
      </div>
    );

  return (
    <div className="card-box">
      {rows.map((s, i) => (
        <div key={s.id ?? `new-${i}`} className="status-edit">
          <input type="color" value={s.color} onChange={(e) => set(i, { color: e.target.value })} />
          <input value={s.name} onChange={(e) => set(i, { name: e.target.value })} />
          <select value={s.category} onChange={(e) => set(i, { category: e.target.value as Status['category'] })}>
            <option value="todo">Not started</option>
            <option value="active">In progress</option>
            <option value="done">Done</option>
            <option value="closed">Closed (hidden)</option>
          </select>
          <button className="icon-btn" disabled={i === 0} onClick={() => move(i, -1)}>
            ↑
          </button>
          <button className="icon-btn" disabled={i === rows.length - 1} onClick={() => move(i, 1)}>
            ↓
          </button>
          <button className="icon-btn" disabled={rows.length <= 1} onClick={() => setDraft(rows.filter((_, j) => j !== i))} title="Remove (tasks move to the closest status)">
            ×
          </button>
        </div>
      ))}
      <div className="row gap">
        <button className="btn small ghost" onClick={() => setDraft([...rows, { name: 'New status', color: '#7a5af8', category: 'active' }])}>
          + Status
        </button>
        <span className="grow" />
        {scopeType === 'list' && !!current.data?.length && (
          <button className="btn small ghost" onClick={() => confirm('Go back to the Space statuses?') && reset.mutate(undefined, { onSuccess: () => setDraft(null) })}>
            Use the Space's statuses
          </button>
        )}
        {draft && (
          <>
            <button className="btn small ghost" onClick={() => setDraft(null)}>
              Cancel
            </button>
            <button className="btn small primary" onClick={() => save.mutate(rows, { onSuccess: () => setDraft(null), onError: (e) => alert(e.message) })}>
              Save statuses
            </button>
          </>
        )}
      </div>
    </div>
  );
}

const TYPE_LABEL: Record<string, string> = {
  text: 'Text',
  number: 'Number',
  date: 'Date',
  dropdown: 'Dropdown',
  labels: 'Labels',
  person: 'People',
  checkbox: 'Checkbox',
  url: 'Link',
};

function FieldsEditor({ ws, spaceId }: { ws: string; spaceId: string }) {
  const fields = useQuery({
    queryKey: ['ws', ws, 'fields', spaceId],
    queryFn: () => get<{ fields: FieldDef[] }>(`/w/${ws}/fields?scopeType=space&scopeId=${spaceId}`).then((r) => r.fields),
  });
  const [name, setName] = useState('');
  const [type, setType] = useState<FieldDef['type']>('text');
  const [options, setOptions] = useState('');
  const create = useWsMutation(ws, () =>
    post(`/w/${ws}/fields`, {
      scopeType: 'space',
      scopeId: spaceId,
      name,
      type,
      config: needsOptions(type) ? { options: parseOptions(options) } : {},
      required,
    }),
  );
  const [required, setRequired] = useState(false);
  const update = useWsMutation(ws, ({ id, ...body }: { id: string; config?: FieldDef['config']; required?: boolean }) => patch(`/w/${ws}/fields/${id}`, body));
  const remove = useWsMutation(ws, (id: string) => del(`/w/${ws}/fields/${id}`));

  return (
    <div className="card-box">
      {fields.data?.length === 0 && <p className="muted small">No custom fields yet.</p>}
      {fields.data?.map((f) => (
        <div key={f.id} className="field-edit">
          <b>{f.name}</b>
          <span className="muted small">{TYPE_LABEL[f.type]}</span>
          {needsOptions(f.type) && (
            <input
              className="grow"
              defaultValue={(f.config.options ?? []).map((o) => o.label).join(', ')}
              title="Options, separated by commas"
              onBlur={(e) => update.mutate({ id: f.id, config: { options: mergeOptions(f.config.options ?? [], e.target.value) } })}
            />
          )}
          <span className="grow" />
          <label className="tool small" title="Tasks need a value when they are created and whenever their status changes">
            <input type="checkbox" checked={f.required} onChange={(e) => update.mutate({ id: f.id, required: e.target.checked })} />
            Required
          </label>
          <button className="btn small ghost danger" onClick={() => confirm(`Delete the field "${f.name}"?`) && remove.mutate(f.id)}>
            Delete
          </button>
        </div>
      ))}
      <form
        className="row gap wrap"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate(undefined, { onSuccess: () => (setName(''), setOptions(''), setRequired(false)), onError: (err) => alert(err.message) });
        }}
      >
        <input required placeholder="Field name, e.g. Channel" value={name} onChange={(e) => setName(e.target.value)} />
        <select value={type} onChange={(e) => setType(e.target.value as FieldDef['type'])}>
          {FIELD_TYPES.map((t) => (
            <option key={t} value={t}>
              {TYPE_LABEL[t]}
            </option>
          ))}
        </select>
        {needsOptions(type) && <input required placeholder="Options: Instagram, LinkedIn, TikTok" value={options} onChange={(e) => setOptions(e.target.value)} />}
        <label className="tool small">
          <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} />
          Required
        </label>
        <button className="btn primary">Add field</button>
      </form>
    </div>
  );
}

const needsOptions = (t: string) => t === 'dropdown' || t === 'labels';
const PALETTE = ['#0f8b8d', '#e8833a', '#7a5af8', '#d64545', '#2f80ed', '#27ae60', '#c2185b', '#8d6e63'];

function parseOptions(text: string) {
  return text
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((label, i) => ({ id: crypto.randomUUID().slice(0, 8), label, color: PALETTE[i % PALETTE.length] }));
}

/** Keeps ids of options whose label is unchanged, so task values survive edits. */
function mergeOptions(existing: { id: string; label: string; color?: string }[], text: string) {
  const fresh = parseOptions(text);
  return fresh.map((o, i) => existing.find((e) => e.label === o.label) ?? { ...o, color: PALETTE[(existing.length + i) % PALETTE.length] });
}

function DripsEditor({ ws, spaceId }: { ws: string; spaceId: string }) {
  const drips = useQuery({
    queryKey: ['ws', ws, 'drips', spaceId],
    queryFn: () => get<{ drips: Record<string, boolean>; settings: { dependencies: { reschedule: boolean } } }>(`/w/${ws}/spaces/${spaceId}/drips`),
  });
  const save = useWsMutation(ws, (body: { key: string; enabled: boolean; config?: Record<string, unknown> }) =>
    put(`/w/${ws}/spaces/${spaceId}/drips`, { drips: [body] }),
  );
  return (
    <div className="drips">
      {DRIPS.map((d) => (
        <div key={d.key}>
          <label className="drip">
            <input
              type="checkbox"
              className="switch"
              checked={drips.data?.drips[d.key] ?? d.defaultEnabled}
              onChange={(e) => save.mutate({ key: d.key, enabled: e.target.checked }, { onError: (err) => alert(err.message) })}
            />
            <span>
              <b>{d.name}</b>
              <span className="muted small">{d.description}</span>
            </span>
          </label>
          {d.key === 'dependencies' && drips.data?.drips.dependencies && (
            <label className="drip-setting small">
              <input
                type="checkbox"
                checked={drips.data.settings.dependencies.reschedule}
                onChange={(e) => save.mutate({ key: 'dependencies', enabled: true, config: { reschedule: e.target.checked } }, { onError: (err) => alert(err.message) })}
              />
              Reschedule waiting tasks: when a blocking task's due date moves, move theirs by the same number of days
            </label>
          )}
        </div>
      ))}
    </div>
  );
}

function TagsEditor({ ws, spaceId }: { ws: string; spaceId: string }) {
  const tags = useQuery({
    queryKey: ['ws', ws, 'tags', spaceId],
    queryFn: () => get<{ tags: Tag[] }>(`/w/${ws}/spaces/${spaceId}/tags`).then((r) => r.tags),
  });
  const [name, setName] = useState('');
  const create = useWsMutation(ws, () => post(`/w/${ws}/spaces/${spaceId}/tags`, { name, color: PALETTE[(tags.data?.length ?? 0) % PALETTE.length] }));
  const update = useWsMutation(ws, ({ id, ...body }: { id: string; name?: string; color?: string }) => patch(`/w/${ws}/tags/${id}`, body));
  const remove = useWsMutation(ws, (id: string) => del(`/w/${ws}/tags/${id}`));
  const fail = { onError: (err: Error) => alert(err.message) };

  return (
    <div className="card-box">
      {tags.data?.length === 0 && <p className="muted small">No tags yet.</p>}
      {tags.data?.map((t) => (
        <div key={t.id} className="status-edit">
          <input type="color" aria-label={`Colour of ${t.name}`} defaultValue={t.color} onBlur={(e) => e.target.value !== t.color && update.mutate({ id: t.id, color: e.target.value }, fail)} />
          <input
            className="grow"
            aria-label="Tag name"
            defaultValue={t.name}
            onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== t.name && update.mutate({ id: t.id, name: e.target.value.trim() }, fail)}
          />
          <button className="btn small ghost danger" onClick={() => confirm(`Delete the tag "${t.name}"? It comes off every task that has it.`) && remove.mutate(t.id, fail)}>
            Delete
          </button>
        </div>
      ))}
      <form
        className="row gap wrap"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate(undefined, { onSuccess: () => setName(''), ...fail });
        }}
      >
        <input required maxLength={40} placeholder="Tag name, e.g. Seasonal" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn primary">Add tag</button>
      </form>
    </div>
  );
}
