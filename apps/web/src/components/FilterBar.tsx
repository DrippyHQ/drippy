import { useState } from 'react';
import type { ViewConfig } from '@drippy/shared';
import type { ListMeta, Member } from '../lib/api.ts';
import { ME, PRIORITY_META } from '../lib/viewlogic.ts';

type Filter = ViewConfig['filters'][number];
type Op = Filter['op'];

interface FieldChoice {
  key: string;
  label: string;
  ops: Op[];
  values?: { value: string; label: string }[];
  input?: 'date' | 'text';
}

const OP_LABEL: Record<Op, string> = {
  is: 'is',
  is_not: 'is not',
  contains: 'contains',
  empty: 'is empty',
  not_empty: 'is set',
  before: 'before',
  after: 'after',
};

function choices(meta: ListMeta, members: Member[]): FieldChoice[] {
  const out: FieldChoice[] = [
    { key: 'status', label: 'Status', ops: ['is', 'is_not'], values: meta.statuses.map((s) => ({ value: s.id, label: s.name })) },
    {
      key: 'assignee',
      label: 'Assignee',
      ops: ['is', 'is_not', 'empty', 'not_empty'],
      values: [{ value: ME, label: 'Me' }, ...members.map((m) => ({ value: m.userId, label: m.name }))],
    },
  ];
  if (meta.drips.priority)
    out.push({
      key: 'priority',
      label: 'Priority',
      ops: ['is', 'is_not', 'empty', 'not_empty'],
      values: Object.entries(PRIORITY_META).map(([value, m]) => ({ value, label: m.label })),
    });
  if (meta.drips.tags && meta.tags.length)
    out.push({ key: 'tags', label: 'Tag', ops: ['is', 'is_not', 'empty', 'not_empty'], values: meta.tags.map((t) => ({ value: t.id, label: t.name })) });
  if (meta.drips.due_dates) out.push({ key: 'due', label: 'Due date', ops: ['before', 'after', 'empty', 'not_empty'], input: 'date' });
  for (const f of meta.fields) {
    const key = `cf:${f.id}`;
    if (f.type === 'dropdown' || f.type === 'labels')
      out.push({ key, label: f.name, ops: ['is', 'is_not', 'empty', 'not_empty'], values: (f.config.options ?? []).map((o) => ({ value: o.id, label: o.label })) });
    else if (f.type === 'person')
      out.push({ key, label: f.name, ops: ['is', 'is_not', 'empty', 'not_empty'], values: members.map((m) => ({ value: m.userId, label: m.name })) });
    else if (f.type === 'date') out.push({ key, label: f.name, ops: ['before', 'after', 'empty', 'not_empty'], input: 'date' });
    else if (f.type === 'checkbox') out.push({ key, label: f.name, ops: ['not_empty', 'empty'] });
    else out.push({ key, label: f.name, ops: ['contains', 'empty', 'not_empty'], input: 'text' });
  }
  return out;
}

export function FilterBar({
  config,
  meta,
  members,
  onChange,
}: {
  config: ViewConfig;
  meta: ListMeta;
  members: Member[];
  onChange: (c: ViewConfig) => void;
}) {
  const [adding, setAdding] = useState(false);
  const all = choices(meta, members);
  const search = config.filters.find((f) => f.field === 'title');
  const others = config.filters.filter((f) => f.field !== 'title');
  const isMine = (f: Filter) => f.field === 'assignee' && f.op === 'is' && f.value === ME;
  const mine = config.filters.some(isMine);

  const setFilters = (filters: Filter[]) => onChange({ ...config, filters });
  const setSearch = (q: string) =>
    setFilters([...others, ...(q ? [{ field: 'title', op: 'contains' as Op, value: q }] : [])]);

  const describe = (f: Filter) => {
    const c = all.find((x) => x.key === f.field);
    const v = c?.values?.find((x) => x.value === f.value)?.label ?? (f.value as string | undefined);
    return `${c?.label ?? '?'} ${OP_LABEL[f.op]}${f.op === 'empty' || f.op === 'not_empty' ? '' : ` ${v ?? ''}`}`;
  };

  return (
    <div className="filters">
      <input className="search" placeholder="Search tasks" value={(search?.value as string) ?? ''} onChange={(e) => setSearch(e.target.value)} />
      <button
        className={`chip-btn${mine ? ' on' : ''}`}
        aria-pressed={mine}
        onClick={() => setFilters(mine ? config.filters.filter((f) => !isMine(f)) : [...config.filters, { field: 'assignee', op: 'is', value: ME }])}
      >
        Assigned to me
      </button>
      {others.filter((f) => !isMine(f)).map((f, i) => (
        <span key={i} className="chip">
          {describe(f)}
          <button className="icon-btn" onClick={() => setFilters(config.filters.filter((x) => x !== f))}>
            ×
          </button>
        </span>
      ))}
      {adding ? (
        <NewFilter choices={all} onDone={(f) => (setAdding(false), f && setFilters([...config.filters, f]))} />
      ) : (
        <button className="btn small ghost" onClick={() => setAdding(true)}>
          + Filter
        </button>
      )}
    </div>
  );
}

function NewFilter({ choices, onDone }: { choices: FieldChoice[]; onDone: (f: Filter | null) => void }) {
  const [field, setField] = useState(choices[0]!.key);
  const choice = choices.find((c) => c.key === field)!;
  const [op, setOp] = useState<Op>(choice.ops[0]!);
  const [value, setValue] = useState('');
  const needsValue = op !== 'empty' && op !== 'not_empty';
  return (
    <span className="chip editing">
      <select
        value={field}
        onChange={(e) => {
          const c = choices.find((x) => x.key === e.target.value)!;
          setField(c.key);
          setOp(c.ops[0]!);
          setValue('');
        }}
      >
        {choices.map((c) => (
          <option key={c.key} value={c.key}>
            {c.label}
          </option>
        ))}
      </select>
      <select value={op} onChange={(e) => setOp(e.target.value as Op)}>
        {choice.ops.map((o) => (
          <option key={o} value={o}>
            {OP_LABEL[o]}
          </option>
        ))}
      </select>
      {needsValue &&
        (choice.values ? (
          <select value={value} onChange={(e) => setValue(e.target.value)}>
            <option value="">Choose…</option>
            {choice.values.map((v) => (
              <option key={v.value} value={v.value}>
                {v.label}
              </option>
            ))}
          </select>
        ) : (
          <input type={choice.input === 'date' ? 'date' : 'text'} value={value} onChange={(e) => setValue(e.target.value)} />
        ))}
      <button className="btn small primary" disabled={needsValue && !value} onClick={() => onDone({ field, op, value: needsValue ? value : undefined })}>
        Add
      </button>
      <button className="icon-btn" onClick={() => onDone(null)}>
        ×
      </button>
    </span>
  );
}
