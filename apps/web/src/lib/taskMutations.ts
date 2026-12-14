import { offerUndo } from '../components/UndoTrash.tsx';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { del, patch, post, type Task } from './api.ts';
import { keys } from './queries.ts';

export interface TaskPatch {
  checklist?: Task['checklist'];
  title?: string;
  description?: string;
  statusId?: string;
  priority?: Task['priority'];
  dueDate?: string | null;
  timeEstimate?: number | null;
  assigneeIds?: string[];
  customValues?: Record<string, unknown>;
  tagIds?: string[];
  parentTaskId?: string | null;
  recurrence?: Task['recurrence'];
  listId?: string;
  afterId?: string | null;
  beforeId?: string | null;
  /** Client-only: where the task should appear until the server answers. */
  optimisticPosition?: string;
}

/**
 * Task edits show up at once (optimistic update of the List's cached tasks)
 * and roll back if the server refuses them.
 */
export function useUpdateTask(ws: string, listId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, optimisticPosition: _p, ...body }: TaskPatch & { id: string }) => patch<{ task: Task }>(`/w/${ws}/tasks/${id}`, body),
    onMutate: async ({ id, afterId: _a, beforeId: _b, optimisticPosition, customValues, ...rest }) => {
      const key = keys.tasks(ws, listId);
      await qc.cancelQueries({ queryKey: key });
      const prev = qc.getQueryData<Task[]>(key);
      qc.setQueryData<Task[]>(key, (old) =>
        old?.map((t) =>
          t.id !== id
            ? t
            : {
                ...t,
                ...rest,
                ...(optimisticPosition ? { position: optimisticPosition } : {}),
                ...(customValues ? { customValues: mergeValues(t.customValues, customValues) } : {}),
              },
        ),
      );
      return { prev };
    },
    onError: (err, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(keys.tasks(ws, listId), ctx.prev);
      alert((err as Error).message);
    },
    onSettled: (_d, _e, v) => {
      qc.invalidateQueries({ queryKey: keys.tasks(ws, listId) });
      qc.invalidateQueries({ queryKey: keys.tasks(ws, 'my-work') });
      qc.invalidateQueries({ queryKey: keys.task(ws, v.id) });
      if (v.listId) qc.invalidateQueries({ queryKey: keys.tasks(ws, v.listId) });
    },
  });
}

function mergeValues(cur: Record<string, unknown>, patch: Record<string, unknown>) {
  const out = { ...cur };
  for (const [k, v] of Object.entries(patch)) if (v === null) delete out[k];
  else out[k] = v;
  return out;
}

export function useCreateTask(ws: string, listId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => post<{ task: Task }>(`/w/${ws}/tasks`, { listId, ...body }),
    onError: (err) => alert((err as Error).message),
    onSettled: (_d, _e, v) => {
      qc.invalidateQueries({ queryKey: keys.tasks(ws, listId) });
      qc.invalidateQueries({ queryKey: keys.tasks(ws, 'my-work') });
      if (v.parentTaskId) qc.invalidateQueries({ queryKey: keys.task(ws, v.parentTaskId as string) });
    },
  });
}

export function useDeleteTask(ws: string) {
  const qc = useQueryClient();
  return useMutation({
    onSuccess: (_, id) => offerUndo(ws, [id]),
    mutationFn: (id: string) => del(`/w/${ws}/tasks/${id}`),
    onError: (err) => alert((err as Error).message),
    onSettled: () => qc.invalidateQueries({ queryKey: keys.ws(ws) }),
  });
}
