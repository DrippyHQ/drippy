import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { get, type SearchResults } from '../lib/api.ts';
import { useWsId } from '../lib/queries.ts';

export function SearchPage() {
  const ws = useWsId();
  const [params] = useSearchParams();
  const q = params.get('q')?.trim() ?? '';
  const results = useQuery({
    queryKey: ['ws', ws, 'search', q],
    queryFn: () => get<SearchResults>(`/w/${ws}/search?q=${encodeURIComponent(q)}`),
    enabled: q.length > 0,
  });
  const r = results.data;
  return (
    <div className="settings">
      <h1>Search</h1>
      <p className="muted">{q ? <>Results for “{q}”</> : 'Type in the search box in the sidebar.'}</p>
      {results.isLoading && q && <p className="muted">Searching…</p>}
      {r && r.lists.length > 0 && (
        <>
          <h3>Lists</h3>
          <ul className="search-results">
            {r.lists.map((l) => (
              <li key={l.id}>
                <Link to={`/w/${ws}/l/${l.id}`}>{l.name}</Link> <span className="muted small">in {l.spaceName}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {r && (
        <>
          <h3>Tasks</h3>
          {r.tasks.length === 0 && <p className="muted">No tasks match.</p>}
          <ul className="search-results">
            {r.tasks.map((t) => (
              <li key={t.id}>
                <span className="status-dot" style={{ background: t.statusColor }} title={t.statusName} />
                <Link to={`/w/${ws}/l/${t.listId}?task=${t.id}`}>{t.title}</Link>{' '}
                <span className="muted small">in {t.listName}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
