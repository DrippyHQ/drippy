import { useState } from 'react';
import { formatDuration, parseDuration } from '@drippy/shared';
import type { FieldDef, Member, Priority, Status } from '../lib/api.ts';
import { PRIORITY_META, formatDue, initials, isOverdue } from '../lib/viewlogic.ts';

export function StatusPill({
  status,
  statuses,
  onChange,
  disabled,
}: {
  status: Status | undefined;
  statuses: Status[];
  onChange?: (id: string) => void;
  disabled?: boolean;
}) {
  return (
    <span className="status-pill" style={{ ['--c' as string]: status?.color ?? '#999' }}>
      <span className="dot" />
      {onChange && !disabled ? (
        <select value={status?.id} onChange={(e) => onChange(e.target.value)} onClick={(e) => e.stopPropagation()}>
          {statuses.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      ) : (
        <span>{status?.name ?? '—'}</span>
      )}
    </span>
  );
}

export function PriorityPicker({
  value,
  onChange,
  disabled,
}: {
  value: Priority | null;
  onChange: (p: Priority | null) => void;
  disabled?: boolean;
}) {
  return (
    <select
      className="bare-select priority"
      style={{ color: value ? PRIORITY_META[value].color : undefined }}
      value={value ?? ''}
      disabled={disabled}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => onChange((e.target.value || null) as Priority | null)}
    >
      <option value="">—</option>
      {(Object.keys(PRIORITY_META) as Priority[]).map((p) => (
        <option key={p} value={p}>
          ⚑ {PRIORITY_META[p].label}
        </option>
      ))}
    </select>
  );
}

export function Avatars({ ids, members, max = 3 }: { ids: string[]; members: Member[]; max?: number }) {
  const people = ids.map((id) => members.find((m) => m.userId === id)).filter(Boolean) as Member[];
  if (!people.length) return <span className="muted small">—</span>;
  return (
    <span className="avatars">
      {people.slice(0, max).map((m) => (
        <span key={m.userId} className="avatar" title={m.name} style={{ background: hue(m.userId) }}>
          {initials(m.name)}
        </span>
      ))}
      {people.length > max && <span className="avatar more">+{people.length - max}</span>}
    </span>
  );
}

export function hue(id: string) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${h} 45% 45%)`;
}

/** Choose people from the workspace. */
export function PeoplePicker({
  value,
  members,
  onChange,
  disabled,
}: {
  value: string[];
  members: Member[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <span className="picker" onClick={(e) => e.stopPropagation()}>
      <button className="picker-btn" disabled={disabled} onClick={() => setOpen(!open)}>
        <Avatars ids={value} members={members} />
      </button>
      {open && (
        <div className="menu" onMouseLeave={() => setOpen(false)}>
          {members.map((m) => (
            <label key={m.userId} className="menu-item check">
              <input
                type="checkbox"
                checked={value.includes(m.userId)}
                onChange={(e) => onChange(e.target.checked ? [...value, m.userId] : value.filter((x) => x !== m.userId))}
              />
              {m.name}
              {m.kind === 'guest' && <span className="muted small"> guest</span>}
            </label>
          ))}
        </div>
      )}
    </span>
  );
}

/**
 * A time estimate: type "2h 30m", "90m" or "1.5". `rollup` is the subtasks'
 * total, shown next to the task's own estimate.
 */
export function Estimate({
  value,
  rollup,
  onChange,
  disabled,
}: {
  value: number | null;
  rollup?: number;
  onChange: (minutes: number | null) => void;
  disabled?: boolean;
}) {
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    if (text === null) return;
    try {
      const minutes = parseDuration(text);
      if (minutes !== value) onChange(minutes);
    } catch (e) {
      alert((e as Error).message);
    }
    setText(null);
  };
  return (
    <span className="estimate" onClick={(e) => e.stopPropagation()}>
      <input
        className="bare-input"
        placeholder={disabled ? '—' : 'e.g. 2h 30m'}
        disabled={disabled}
        value={text ?? formatDuration(value)}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') setText(null);
        }}
      />
      {!!rollup && (
        <span className="muted small rollup" title={`Subtasks add ${formatDuration(rollup)}; ${formatDuration((value ?? 0) + rollup)} in all`}>
          +{formatDuration(rollup)}
        </span>
      )}
    </span>
  );
}

export function DueDate({
  value,
  onChange,
  disabled,
  done,
}: {
  value: string | null;
  onChange: (v: string | null) => void;
  disabled?: boolean;
  /** Finished tasks are never shown as overdue. */
  done?: boolean;
}) {
  return (
    <span className={`due ${!done && isOverdue(value) ? 'overdue' : ''}`} onClick={(e) => e.stopPropagation()}>
      <span className="due-label">{value ? formatDue(value) : '—'}</span>
      <input type="date" value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value || null)} />
    </span>
  );
}

/** Shows and edits one custom field value. */
export function FieldValue({
  field,
  value,
  members,
  onChange,
  disabled,
}: {
  field: FieldDef;
  value: unknown;
  members: Member[];
  onChange: (v: unknown) => void;
  disabled?: boolean;
}) {
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const options = field.config.options ?? [];
  switch (field.type) {
    case 'checkbox':
      return <input type="checkbox" checked={!!value} disabled={disabled} onClick={stop} onChange={(e) => onChange(e.target.checked)} />;
    case 'dropdown': {
      const opt = options.find((o) => o.id === value);
      return (
        <select
          className="bare-select tag-select"
          style={opt?.color ? { background: opt.color + '22', color: opt.color } : undefined}
          value={(value as string) ?? ''}
          disabled={disabled}
          onClick={stop}
          onChange={(e) => onChange(e.target.value || null)}
        >
          <option value="">—</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
      );
    }
    case 'labels': {
      const selected = (value as string[]) ?? [];
      return <LabelsPicker options={options} value={selected} onChange={onChange} disabled={disabled} />;
    }
    case 'person':
      return <PeoplePicker value={(value as string[]) ?? []} members={members} onChange={onChange} disabled={disabled} />;
    case 'date':
      return <DueDate value={(value as string) ?? null} onChange={onChange} disabled={disabled} />;
    case 'url':
      return (
        <span className="url-field" onClick={stop}>
          <TextCell value={(value as string) ?? ''} onCommit={onChange} disabled={disabled} placeholder="https://" />
          {typeof value === 'string' && value && (
            <a href={value} target="_blank" rel="noreferrer noopener" title="Open link">
              ↗
            </a>
          )}
        </span>
      );
    case 'number':
      return (
        <TextCell
          value={value === undefined || value === null ? '' : String(value)}
          onCommit={(v) => onChange(v === null ? null : Number(v))}
          disabled={disabled}
          type="number"
        />
      );
    default:
      return <TextCell value={(value as string) ?? ''} onCommit={onChange} disabled={disabled} />;
  }
}

function LabelsPicker({
  options,
  value,
  onChange,
  disabled,
}: {
  options: { id: string; label: string; color?: string }[];
  value: string[];
  onChange: (v: string[]) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <span className="picker" onClick={(e) => e.stopPropagation()}>
      <button className="picker-btn labels" disabled={disabled} onClick={() => setOpen(!open)}>
        {value.length ? (
          value.map((id) => {
            const o = options.find((x) => x.id === id);
            return (
              <span key={id} className="tag" style={o?.color ? { background: o.color + '22', color: o.color } : undefined}>
                {o?.label ?? '?'}
              </span>
            );
          })
        ) : (
          <span className="muted small">—</span>
        )}
      </button>
      {open && (
        <div className="menu" onMouseLeave={() => setOpen(false)}>
          {options.map((o) => (
            <label key={o.id} className="menu-item check">
              <input
                type="checkbox"
                checked={value.includes(o.id)}
                onChange={(e) => onChange(e.target.checked ? [...value, o.id] : value.filter((x) => x !== o.id))}
              />
              {o.label}
            </label>
          ))}
        </div>
      )}
    </span>
  );
}

export function TextCell({
  value,
  onCommit,
  disabled,
  type = 'text',
  placeholder = '—',
}: {
  value: string;
  onCommit: (v: string | null) => void;
  disabled?: boolean;
  type?: string;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      className="cell-input"
      type={type}
      value={draft ?? value}
      placeholder={placeholder}
      disabled={disabled}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      onBlur={() => {
        if (draft !== null && draft !== value) onCommit(draft === '' ? null : draft);
        setDraft(null);
      }}
    />
  );
}

/** A task's ID, like MKT-42. Click to copy a link to the task. */
export function TaskKey({ ws, value, copy = false }: { ws?: string; value: string | null; copy?: boolean }) {
  const [copied, setCopied] = useState(false);
  if (!value) return null;
  if (!copy || !ws) return <span className="task-key">{value}</span>;
  return (
    <button
      className="task-key copy"
      title="Copy a link to this task"
      onClick={(e) => {
        e.stopPropagation();
        void navigator.clipboard.writeText(`${location.origin}/w/${ws}/t/${value}`).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? 'Link copied' : value}
    </button>
  );
}
