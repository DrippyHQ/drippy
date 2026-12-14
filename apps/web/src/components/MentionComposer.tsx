import { useMemo, useRef, useState } from 'react';
import type { Member } from '../lib/api.ts';

export function MentionComposer({
  value,
  mentionIds,
  members,
  onChange,
  onMentionIdsChange,
  onSubmit,
}: {
  value: string;
  mentionIds: string[];
  members: Member[];
  onChange: (value: string) => void;
  onMentionIdsChange: (ids: string[]) => void;
  onSubmit: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState<number | null>(null);
  const mention = useMemo(() => {
    if (caret === null) return null;
    const before = value.slice(0, caret);
    const match = /(?:^|\s)@([^\s@]*)$/.exec(before);
    return match ? { start: before.length - match[1]!.length - 1, query: match[1]!.toLowerCase() } : null;
  }, [caret, value]);
  const choices = members.filter((m) => mention && m.name.toLowerCase().includes(mention.query)).slice(0, 6);

  function pick(member: Member) {
    if (!mention || !ref.current) return;
    const start = mention.start;
    const end = ref.current.selectionStart;
    const next = `${value.slice(0, start)}@${member.name} ${value.slice(end)}`;
    onChange(next);
    onMentionIdsChange([...new Set([...mentionIds, member.userId])]);
    setCaret(null);
    requestAnimationFrame(() => {
      const pos = start + member.name.length + 2;
      ref.current?.focus();
      ref.current?.setSelectionRange(pos, pos);
    });
  }

  return (
    <div className="mention-composer">
      <textarea
        ref={ref}
        placeholder="Write a comment… Type @ to mention someone (⌘/Ctrl + Enter to send)"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setCaret(e.target.selectionStart);
        }}
        onClick={(e) => setCaret(e.currentTarget.selectionStart)}
        onKeyUp={(e) => setCaret(e.currentTarget.selectionStart)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setCaret(null);
          else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) onSubmit();
        }}
      />
      {mention && choices.length > 0 && (
        <div className="mention-menu">
          {choices.map((m) => (
            <button type="button" key={m.userId} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(m)}>
              <b>{m.name}</b><span>{m.email}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
