import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, patch, type Priority } from './api.ts';

export type WorkTask = {
  id: string;
  title: string;
  list: string;
  listId: string;
  space: string;
  mine: boolean;
  blocked: boolean;
  category: string;
  priority: Priority | null;
  dueDate: string | null;
  estimate: number | null;
  favorite: boolean | null;
  openedAt: string | null;
  remindAt: string | null;
  focusDate: string | null;
};

export function localDay(date = new Date()) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export function useWork(ws: string) {
  return useQuery({
    queryKey: ['ws', ws, 'tasks', 'my-work'],
    queryFn: () => get<{ tasks: WorkTask[] }>(`/w/${ws}/my-work`).then((r) => r.tasks),
    staleTime: 15000,
    refetchInterval: 60000,
  });
}

export function usePersonal(ws: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...fields }: { id: string; opened?: true; favorite?: boolean; focusDate?: string | null; remindAt?: string | null }) =>
      patch(`/w/${ws}/tasks/${id}/personal`, fields),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['ws', ws, 'tasks', 'my-work'] }),
    onError: (err, vars) => {
      if (!vars.opened) alert(err.message);
    },
  });
}

export function group(task: Pick<WorkTask, 'blocked' | 'dueDate'>, today: string) {
  if (task.blocked) return 'Waiting on others';
  if (!task.dueDate) return 'No due date';
  return task.dueDate < today ? 'Overdue' : task.dueDate === today ? 'Today' : 'Upcoming';
}
