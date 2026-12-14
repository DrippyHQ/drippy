import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useParams } from 'react-router';
import type { ChangeEvent } from '@drippy/shared';
import {
  get,
  type Me,
  type Member,
  type Role,
  type Tree,
  type ListMeta,
  type Task,
  type View,
  type Session,
  type Notification,
  type Comment,
  type Attachment,
  type DependencyRef,
  type Activity,
} from './api.ts';

export const keys = {
  me: ['me'] as const,
  ws: (ws: string) => ['ws', ws] as const,
  tree: (ws: string) => ['ws', ws, 'tree'] as const,
  members: (ws: string) => ['ws', ws, 'members'] as const,
  roles: (ws: string) => ['ws', ws, 'roles'] as const,
  meta: (ws: string, list: string) => ['ws', ws, 'meta', list] as const,
  tasks: (ws: string, list: string) => ['ws', ws, 'tasks', list] as const,
  task: (ws: string, id: string) => ['ws', ws, 'task', id] as const,
  views: (ws: string, list: string) => ['ws', ws, 'views', list] as const,
  notifications: (ws: string, tab?: string) => (tab ? (['ws', ws, 'notifications', tab] as const) : (['ws', ws, 'notifications'] as const)),
};

export function useWsId() {
  return useParams().ws!;
}

export const useSession = () =>
  useQuery({
    queryKey: keys.me,
    queryFn: () => get<Session>('/me'),
    retry: false,
  });

export const useWorkspace = (ws: string) =>
  useQuery({ queryKey: keys.ws(ws), queryFn: () => get<{ workspace: { id: string; name: string }; me: Me }>(`/w/${ws}`) });

export function useCan() {
  const ws = useWsId();
  const { data } = useWorkspace(ws);
  return (p: string) => !!data?.me.permissions.includes(p);
}

export const useTree = (ws: string) => useQuery({ queryKey: keys.tree(ws), queryFn: () => get<Tree>(`/w/${ws}/tree`) });

export const useMembers = (ws: string) =>
  useQuery({ queryKey: keys.members(ws), queryFn: () => get<{ members: Member[] }>(`/w/${ws}/members`).then((r) => r.members) });

export const useRoles = (ws: string) =>
  useQuery({ queryKey: keys.roles(ws), queryFn: () => get<{ roles: Role[] }>(`/w/${ws}/roles`).then((r) => r.roles) });

export const useListMeta = (ws: string, list: string) =>
  useQuery({ queryKey: keys.meta(ws, list), queryFn: () => get<ListMeta>(`/w/${ws}/lists/${list}/meta`) });

export const useTasks = (ws: string, list: string) =>
  useQuery({
    queryKey: keys.tasks(ws, list),
    queryFn: () => get<{ tasks: Task[] }>(`/w/${ws}/lists/${list}/tasks`).then((r) => r.tasks),
  });

export const useTask = (ws: string, id: string) =>
  useQuery({
    queryKey: keys.task(ws, id),
    queryFn: () =>
      get<{ task: Task; subtasks: Task[]; comments: Comment[]; activity: Activity[]; alsoInListIds: string[]; attachments: Attachment[]; blockedBy: DependencyRef[]; blocking: DependencyRef[] }>(
        `/w/${ws}/tasks/${id}`,
      ),
  });

/** The Inbox's tabs: everything, unread only, or one kind. */
export type InboxTab = 'all' | 'unread' | 'mentioned' | 'assigned';
const TAB_QUERY: Record<InboxTab, string> = { all: '', unread: '?unread=true', mentioned: '?kind=mentioned', assigned: '?kind=assigned' };

export const useNotifications = (ws: string, tab: InboxTab = 'all') =>
  useQuery({
    queryKey: keys.notifications(ws, tab),
    queryFn: () => get<{ notifications: Notification[]; unread: number }>(`/w/${ws}/notifications${TAB_QUERY[tab]}`),
  });

export const useViews = (ws: string, list: string) =>
  useQuery({ queryKey: keys.views(ws, list), queryFn: () => get<{ views: View[] }>(`/w/${ws}/lists/${list}/views`).then((r) => r.views) });

/** A mutation that refreshes the whole workspace's data when it settles. */
export function useWsMutation<TVars, TData = unknown>(ws: string, fn: (v: TVars) => Promise<TData>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSettled: () => qc.invalidateQueries({ queryKey: keys.ws(ws) }) });
}

/**
 * Live updates: the server says what changed and we refetch it. Refetches
 * go through the normal API, so permissions always apply.
 */
export function useLiveUpdates(ws: string) {
  const qc = useQueryClient();
  useEffect(() => {
    let socket: WebSocket | null = null;
    let closed = false;
    let retry = 1000;
    const connect = () => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      socket = new WebSocket(`${proto}://${location.host}/api/w/${ws}/live`);
      socket.onopen = () => (retry = 1000);
      socket.onmessage = (msg) => {
        const ev = JSON.parse(msg.data) as Partial<ChangeEvent>;
        const prefix = ['ws', ws];
        switch (ev.topic) {
          case 'task':
          case 'comment':
            if (ev.topic === 'task') qc.invalidateQueries({ queryKey: [...prefix, 'timer'] });
            qc.invalidateQueries({ queryKey: [...prefix, 'tasks'] });
            qc.invalidateQueries({ queryKey: [...prefix, 'task'] });
            break;
          case 'views':
            qc.invalidateQueries({ queryKey: [...prefix, 'views'] });
            break;
          case 'notifications':
            qc.invalidateQueries({ queryKey: [...prefix, 'notifications'] });
            break;
          default:
            qc.invalidateQueries({ queryKey: prefix });
        }
      };
      socket.onclose = (e) => {
        if (closed || e.code === 4401) return;
        setTimeout(connect, retry);
        retry = Math.min(retry * 2, 30_000);
      };
    };
    connect();
    return () => {
      closed = true;
      socket?.close();
    };
  }, [ws, qc]);
}

/** What the caller may do with tasks in one List. */
export function useTaskRights(listId: string) {
  const ws = useWsId();
  const { data } = useWorkspace(ws);
  const me = data?.me;
  if (!me) return { create: false, edit: false, del: false, comment: false };
  if (me.isGuest) {
    const edit = !!me.editableListIds?.includes(listId);
    return { create: edit, edit, del: false, comment: !!me.commentableListIds?.includes(listId) };
  }
  const has = (p: string) => me.permissions.includes(p);
  return { create: has('tasks.create'), edit: has('tasks.edit'), del: has('tasks.delete'), comment: has('comments.create') };
}
