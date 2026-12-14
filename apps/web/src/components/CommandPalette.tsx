import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { get, type SearchResults } from '../lib/api.ts';
import { useTree } from '../lib/queries.ts';
import { usePageCommandList, type Command } from '../lib/commands.tsx';
import { Icon } from './Icon.tsx';

const TASK_KEY = /^[a-z][a-z0-9]{0,9}-\d+$/i;

/**
 * Ctrl K (Cmd K on a Mac) opens a menu of quick actions: what the open page
 * offers, places to go, and tasks found by ID or name.
 */
export function CommandPalette({ ws }: { ws: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    const onOpen = () => setOpen(true);
    document.addEventListener('keydown', onKey);
    window.addEventListener('drippy:quick-actions', onOpen);
    return () => {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('drippy:quick-actions', onOpen);
    };
  }, []);
  if (!open) return null;
  return <Palette ws={ws} onClose={() => setOpen(false)} />;
}

/** Opens the quick actions menu from a button. */
export function openQuickActions() {
  window.dispatchEvent(new Event('drippy:quick-actions'));
}

function Palette({ ws, onClose }: { ws: string; onClose: () => void }) {
  const navigate = useNavigate();
  const tree = useTree(ws);
  const pageCommands = usePageCommandList();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const [debounced, setDebounced] = useState('');
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 200);
    return () => clearTimeout(t);
  }, [q]);
  const search = useQuery({
    queryKey: ['ws', ws, 'search', debounced],
    queryFn: () => get<SearchResults>(`/w/${ws}/search?q=${encodeURIComponent(debounced)}`),
    enabled: debounced.length >= 2,
  });

  const go = (path: string) => () => navigate(path);
  const commands = useMemo(() => {
    const places: Command[] = [
      { id: 'inbox', group: 'Go to', label: 'Inbox', run: go(`/w/${ws}/inbox`) },
      ...(tree.data?.spaces ?? [])
        .filter((s) => !s.archived)
        .map((s): Command => ({ id: `space:${s.id}`, group: 'Go to', label: `${s.name} overview`, keywords: 'space', run: go(`/w/${ws}/s/${s.id}`) })),
      ...(tree.data?.lists ?? [])
        .filter((l) => !l.archived)
        .map((l): Command => ({ id: `list:${l.id}`, group: 'Go to', label: l.name, keywords: 'list', run: go(`/w/${ws}/l/${l.id}`) })),
    ];
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const match = (c: Command) => words.every((w) => `${c.label} ${c.keywords ?? ''}`.toLowerCase().includes(w));
    const found: Command[] = [...pageCommands, ...places].filter(match);
    // Without a query, keep the list short: page actions plus a few places.
    const shown = words.length ? found : [...pageCommands, ...places.slice(0, 6)];

    const term = q.trim();
    const tasks: Command[] = [];
    if (TASK_KEY.test(term)) {
      tasks.push({ id: 'key', group: 'Go to', label: `Open task ${term.toUpperCase()}`, run: go(`/w/${ws}/t/${encodeURIComponent(term.toUpperCase())}`) });
    }
    if (term === debounced) {
      for (const t of search.data?.tasks.slice(0, 8) ?? []) {
        tasks.push({ id: `task:${t.id}`, group: 'Go to', label: `${t.title} · ${t.listName}`, run: go(`/w/${ws}/l/${t.listId}?task=${t.id}`) });
      }
    }
    if (term) {
      tasks.push({ id: 'search', group: 'Go to', label: `Search for “${term}”`, run: go(`/w/${ws}/search?q=${encodeURIComponent(term)}`) });
    }
    return [...shown, ...tasks];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, debounced, search.data, tree.data, pageCommands, ws]);

  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const run = (c: Command | undefined) => {
    if (!c) return;
    onClose();
    c.run();
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') onClose();
    else if (e.key === 'ArrowDown') (e.preventDefault(), setActive((a) => Math.min(a + 1, commands.length - 1)));
    else if (e.key === 'ArrowUp') (e.preventDefault(), setActive((a) => Math.max(a - 1, 0)));
    else if (e.key === 'Enter') (e.preventDefault(), run(commands[active]));
  };

  let lastGroup = '';
  return (
    <div className="modal-scrim palette-scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Quick actions">
        <div className="palette-input">
          <Icon name="search" />
          <input
            autoFocus
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={commands[active] ? `pal-${commands[active].id}` : undefined}
            placeholder="Type a command, a task ID or a name"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onKeyDown}
          />
          <kbd>Esc</kbd>
        </div>
        <ul className="palette-list" id="palette-list" role="listbox" ref={listRef}>
          {commands.length === 0 && <li className="palette-empty muted">Nothing matches.</li>}
          {commands.map((c, i) => {
            const heading = c.group !== lastGroup ? c.group : null;
            lastGroup = c.group;
            return (
              <li key={c.id} role="presentation">
                {heading && <div className="palette-group">{heading}</div>}
                <div
                  id={`pal-${c.id}`}
                  role="option"
                  aria-selected={i === active}
                  className="palette-item"
                  onPointerMove={() => setActive(i)}
                  onClick={() => run(c)}
                >
                  {c.label}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
