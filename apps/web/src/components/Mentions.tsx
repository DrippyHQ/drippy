import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { MENTION_PATTERN } from '@drippy/shared';
import type { Member } from '../lib/api.ts';

/** Text with @[Name](user-id) mentions shown as chips. */
export function MentionText({ text, members }: { text: string; members?: Member[] }) {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(new RegExp(MENTION_PATTERN, 'g'))) {
    out.push(text.slice(last, m.index));
    const current = members?.find((x) => x.userId === m[2]);
    out.push(
      <span key={m.index} className="mention">
        @{current?.name ?? m[1]}
      </span>,
    );
    last = m.index! + m[0].length;
  }
  out.push(text.slice(last));
  return <>{out}</>;
}

/**
 * A textarea that offers people to mention after "@". Picking one inserts
 * @[Name](user-id), which the server turns into a notification.
 */
export function MentionTextarea({
  value,
  onChange,
  members,
  placeholder,
  onSubmit,
}: {
  value: string;
  onChange: (v: string) => void;
  members: Member[];
  placeholder?: string;
  onSubmit?: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [query, setQuery] = useState<{ start: number; text: string } | null>(null);
  const [active, setActive] = useState(0);

  const matches = query ? members.filter((m) => m.name.toLowerCase().includes(query.text.toLowerCase())).slice(0, 6) : [];

  function update(v: string, caret: number) {
    onChange(v);
    // An "@" at the start or after a space, followed by up to 30 non-space characters.
    const before = v.slice(0, caret);
    const at = /(^|\s)@([^\s@]{0,30})$/.exec(before);
    setQuery(at ? { start: caret - at[2]!.length - 1, text: at[2]! } : null);
    setActive(0);
  }

  function pick(m: Member) {
    if (!query) return;
    const token = `@[${m.name.replace(/[\]\n]/g, '')}](${m.userId}) `;
    const caret = query.start + 1 + query.text.length;
    const next = value.slice(0, query.start) + token + value.slice(caret);
    onChange(next);
    setQuery(null);
    requestAnimationFrame(() => {
      const pos = query.start + token.length;
      ref.current?.focus();
      ref.current?.setSelectionRange(pos, pos);
    });
  }

  function keyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (matches.length) {
      if (e.key === 'ArrowDown') return (e.preventDefault(), setActive((i) => (i + 1) % matches.length));
      if (e.key === 'ArrowUp') return (e.preventDefault(), setActive((i) => (i - 1 + matches.length) % matches.length));
      if (e.key === 'Enter' || e.key === 'Tab') return (e.preventDefault(), pick(matches[active]!));
      if (e.key === 'Escape') return setQuery(null);
    }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) onSubmit?.();
  }

  return (
    <div className="mention-box">
      <textarea
        ref={ref}
        placeholder={placeholder}
        value={value}
        onChange={(e) => update(e.target.value, e.target.selectionStart)}
        onKeyDown={keyDown}
        onBlur={() => setTimeout(() => setQuery(null), 150)}
      />
      {matches.length > 0 && (
        <div className="menu mention-menu">
          {matches.map((m, i) => (
            <button
              key={m.userId}
              type="button"
              className={`menu-item${i === active ? ' active' : ''}`}
              onMouseDown={(e) => (e.preventDefault(), pick(m))}
            >
              {m.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
