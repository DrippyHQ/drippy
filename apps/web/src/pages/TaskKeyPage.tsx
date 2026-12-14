import { useEffect, useState } from 'react';
import { Navigate, useParams } from 'react-router';
import { get, type Task } from '../lib/api.ts';
import { useWsId } from '../lib/queries.ts';

/** /w/:ws/t/MKT-42 opens that task in its List. Old IDs work too. */
export function TaskKeyPage() {
  const ws = useWsId();
  const key = useParams().key!;
  const [target, setTarget] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    get<{ task: Task }>(`/w/${ws}/tasks/key/${encodeURIComponent(key)}`).then(
      ({ task }) => setTarget(`/w/${ws}/l/${task.listId}?task=${task.id}`),
      (e) => setError((e as Error).message),
    );
  }, [ws, key]);
  if (target) return <Navigate to={target} replace />;
  if (error) return <div className="empty">No task {key} here. {error}</div>;
  return <div className="center muted">Finding {key}…</div>;
}
