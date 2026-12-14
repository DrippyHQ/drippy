import { useCallback, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { post, type Tag } from '../lib/api.ts';
import { useDismiss } from '../lib/useDismiss.ts';

/** A few distinct colours for new tags; Space settings can change them. */
const TAG_COLORS = ['#0e7c7b', '#4a7bd0', '#b8892c', '#a0527a', '#5b8c3a', '#7b61c4', '#c2410c', '#5f6b7a'];

export function TagChips({ ids, tags }: { ids: string[]; tags: Tag[] }) {
  const shown = ids.map((id) => tags.find((t) => t.id === id)).filter((t): t is Tag => !!t);
  if (!shown.length) return null;
  return (
    <>
      {shown.map((t) => (
        <span key={t.id} className="tag-chip" style={{ ['--c' as string]: t.color }}>
          {t.name}
        </span>
      ))}
    </>
  );
}

/**
 * Picks a task's tags from its Space, and adds a new tag by typing a name
 * that does not exist yet.
 */
export function TagPicker({
  ws,
  spaceId,
  tags,
  value,
  onChange,
  disabled,
  canCreate,
}: {
  ws: string;
  spaceId: string;
  tags: Tag[];
  value: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
  canCreate?: boolean;
}) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const close = useCallback(() => (setOpen(false), setQ('')), []);
  const ref = useDismiss<HTMLSpanElement>(open, close);
  const term = q.trim();
  const matches = tags.filter((t) => t.name.toLowerCase().includes(term.toLowerCase()));
  const exact = tags.some((t) => t.name.toLowerCase() === term.toLowerCase());

  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  const create = async () => {
    try {
      const { tag } = await post<{ tag: Tag }>(`/w/${ws}/spaces/${spaceId}/tags`, { name: term, color: TAG_COLORS[tags.length % TAG_COLORS.length] });
      await qc.invalidateQueries({ queryKey: ['ws', ws] });
      onChange([...value, tag.id]);
      setQ('');
    } catch (e) {
      alert((e as Error).message);
    }
  };

  return (
    <span className="picker tag-picker" ref={ref} onClick={(e) => e.stopPropagation()}>
      <TagChips ids={value} tags={tags} />
      {!disabled && (
        <button className="chip-btn small-chip" onClick={() => setOpen(!open)} aria-expanded={open}>
          + Tag
        </button>
      )}
      {open && (
        <div className="menu tag-menu">
          <input
            autoFocus
            placeholder={canCreate ? 'Find or add a tag' : 'Find a tag'}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && term) {
                e.preventDefault();
                const hit = tags.find((t) => t.name.toLowerCase() === term.toLowerCase());
                if (hit) toggle(hit.id);
                else if (canCreate) void create();
              }
            }}
          />
          {matches.map((t) => (
            <label key={t.id} className="menu-item check">
              <input type="checkbox" checked={value.includes(t.id)} onChange={() => toggle(t.id)} />
              <span className="tag-dot" style={{ background: t.color }} aria-hidden />
              {t.name}
            </label>
          ))}
          {term && !exact && canCreate && (
            <button className="menu-item" onClick={() => void create()}>
              Add tag “{term}”
            </button>
          )}
          {!tags.length && !term && <p className="muted small menu-note">No tags in this Space yet.</p>}
        </div>
      )}
    </span>
  );
}
