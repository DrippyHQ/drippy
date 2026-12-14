import { useCallback, useState } from 'react';
import { useDismiss } from '../lib/useDismiss.ts';
import type { FieldDef, Member, Priority, Status } from '../lib/api.ts';
import type { Recurrence } from '@drippy/shared';
import { StatusDrop } from './Icon.tsx';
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
      <StatusDrop category={status?.category ?? 'todo'} />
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
        <Face key={m.userId} member={m} title={m.kind === 'guest' ? `${m.name} (guest)` : m.name} />
      ))}
      {people.length > max && <span className="avatar more">+{people.length - max}</span>}
    </span>
  );
}

/** One person: their photo, or their initials on a tint. Guests get a dashed ring. */
export function Face({ member, userId, name, title, size }: { member?: Member; userId?: string; name?: string; title?: string; size?: number }) {
  const id = member?.userId ?? userId ?? '';
  const label = member?.name ?? name ?? '?';
  const style = { ...avatarStyle(id), ...(size ? { width: size, height: size, fontSize: Math.round(size * 0.4) } : {}) };
  return (
    <span className={`avatar${member?.kind === 'guest' ? ' guest' : ''}`} title={title ?? label} style={style}>
      {member?.avatarUrl ? <img src={member.avatarUrl} alt="" /> : initials(label)}
    </span>
  );
}

export function hue(id: string) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

/** A soft tint per person; the stylesheet turns the hue into light or dark colours. */
export function avatarStyle(id: string) {
  return { ['--h' as string]: hue(id) };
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
  const ref = useDismiss<HTMLSpanElement>(open, useCallback(() => setOpen(false), []));
  return (
    <span className="picker" ref={ref} onClick={(e) => e.stopPropagation()}>
      <button type="button" aria-label="Choose assignees" className="picker-btn" disabled={disabled} onClick={() => setOpen(!open)}>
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

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const WEEKDAY_TITLES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Picks how a task repeats: never, or every N days, weeks (on chosen weekdays), months or years. */
export function RepeatPicker({
  value,
  dueDate,
  onChange,
  disabled,
}: {
  value: Recurrence | null;
  dueDate: string | null;
  onChange: (v: Recurrence | null) => void;
  disabled?: boolean;
}) {
  const unit = { daily: 'days', weekly: 'weeks', monthly: 'months', yearly: 'years' };
  const set = (p: Partial<Recurrence>) => onChange({ freq: 'weekly', interval: 1, ...value, ...p } as Recurrence);
  const dueWeekday = dueDate ? new Date(`${dueDate}T00:00:00Z`).getUTCDay() : new Date().getDay();
  const days = value?.weekdays?.length ? value.weekdays : [dueWeekday];
  return (
    <span className="repeat" onClick={(e) => e.stopPropagation()}>
      <select
        value={value?.freq ?? ''}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value ? ({ freq: e.target.value, interval: value?.interval ?? 1 } as Recurrence) : null)}
      >
        <option value="">Doesn't repeat</option>
        <option value="daily">Daily</option>
        <option value="weekly">Weekly</option>
        <option value="monthly">Monthly</option>
        <option value="yearly">Yearly</option>
      </select>
      {value && (
        <label className="muted small repeat-every">
          every
          <input
            type="number"
            min={1}
            max={365}
            value={value.interval ?? 1}
            disabled={disabled}
            onChange={(e) => Number(e.target.value) >= 1 && set({ interval: Math.min(365, Math.floor(Number(e.target.value))) })}
          />
          {(value.interval ?? 1) === 1 ? unit[value.freq].slice(0, -1) : unit[value.freq]}
        </label>
      )}
      {value?.freq === 'weekly' && (
        <span className="weekdays">
          {WEEKDAYS.map((d, i) => (
            <button
              key={i}
              type="button"
              title={WEEKDAY_TITLES[i]}
              disabled={disabled}
              className={days.includes(i) ? 'on' : ''}
              onClick={() => {
                const nextDays = days.includes(i) ? days.filter((x) => x !== i) : [...days, i];
                if (nextDays.length) set({ weekdays: nextDays.sort() });
              }}
            >
              {d}
            </button>
          ))}
        </span>
      )}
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
  const ref = useDismiss<HTMLSpanElement>(open, useCallback(() => setOpen(false), []));
  return (
    <span className="picker" ref={ref} onClick={(e) => e.stopPropagation()}>
      <button type="button" className="picker-btn labels" disabled={disabled} onClick={() => setOpen(!open)}>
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
