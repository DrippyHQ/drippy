import { useEffect, useState } from 'react';
import { post } from '../lib/api.ts';
import { useWsMutation } from '../lib/queries.ts';

export function offerUndo(ws: string, ids: string[]) {
  if (ids.length) window.dispatchEvent(new CustomEvent('trash:' + ws, { detail: ids }));
}

export function UndoTrash({ ws }: { ws: string }) {
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => {
    const show = (event: Event) => setIds((event as CustomEvent<string[]>).detail);
    window.addEventListener('trash:' + ws, show);
    return () => window.removeEventListener('trash:' + ws, show);
  }, [ws]);
  useEffect(() => {
    const timeout = setTimeout(() => setIds([]), 10000);
    return () => clearTimeout(timeout);
  }, [ids]);
  const undo = useWsMutation(ws, async (roots: string[]) => {
    for (const id of roots) await post(`/w/${ws}/trash/${id}/restore`);
  });
  if (!ids.length) return null;
  return (
    <div className="undo-trash work-tools" role="status">
      Moved to Trash
      <button
        className="btn small primary"
        disabled={undo.isPending}
        onClick={() => undo.mutate(ids, { onSuccess: () => setIds([]), onError: () => alert('Check Trash for tasks that could not be restored.') })}
      >
        Undo
      </button>
    </div>
  );
}
