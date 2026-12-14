import type { ViewConfig } from '@drippy/shared';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'content-type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? res.statusText, data.code);
  return data as T;
}

export const get = <T,>(p: string) => api<T>('GET', p);
export const post = <T,>(p: string, b: unknown = {}) => api<T>('POST', p, b);
export const patch = <T,>(p: string, b: unknown) => api<T>('PATCH', p, b);
export const put = <T,>(p: string, b: unknown) => api<T>('PUT', p, b);
export const del = <T,>(p: string) => api<T>('DELETE', p);

// ---------------------------------------------------------------- types

export interface User {
  id: string;
  email: string;
  name: string;
}
export interface WorkspaceSummary {
  id: string;
  name: string;
  roleName: string;
  roleKind: 'member' | 'guest';
}
export interface Me {
  memberId: string;
  roleId: string;
  roleName: string;
  isGuest: boolean;
  permissions: string[];
  editableListIds: string[] | null;
}
export interface Space {
  id: string;
  name: string;
  color: string;
  position: string;
  archived: boolean;
  /** Task IDs: set once a prefix is chosen. */
  taskPrefix: string | null;
  nextTaskNumber: number;
}
export interface Folder {
  id: string;
  spaceId: string;
  parentFolderId: string | null;
  name: string;
  position: string;
  archived: boolean;
}
export interface List {
  id: string;
  spaceId: string;
  folderId: string | null;
  name: string;
  position: string;
  archived: boolean;
}
export interface Tree {
  spaces: Space[];
  folders: Folder[];
  lists: List[];
}
export interface Status {
  id: string;
  name: string;
  color: string;
  category: 'todo' | 'active' | 'done' | 'closed';
  scopeType: 'space' | 'list';
}
export interface FieldDef {
  id: string;
  name: string;
  type: 'text' | 'number' | 'date' | 'dropdown' | 'labels' | 'person' | 'checkbox' | 'url';
  scopeType: 'space' | 'list';
  scopeId: string;
  config: { options?: { id: string; label: string; color?: string }[] };
  required: boolean;
}
export interface ListMeta {
  list: List;
  space: Space;
  statuses: Status[];
  statusesInherited: boolean;
  fields: FieldDef[];
  drips: Record<string, boolean>;
}
export type Priority = 'urgent' | 'high' | 'normal' | 'low';
export interface Task {
  id: string;
  listId: string;
  parentTaskId: string | null;
  title: string;
  description: string;
  statusId: string;
  priority: Priority | null;
  dueDate: string | null;
  /** Whole minutes. */
  timeEstimate: number | null;
  /** Like "MKT-42", when the task's Space uses task IDs. */
  taskKey: string | null;
  assigneeIds: string[];
  customValues: Record<string, unknown>;
  position: string;
  createdAt: string;
  updatedAt: string;
  linked?: boolean;
  commentCount?: number;
  /** How many open tasks this one waits on (from the List's task list). */
  blockedBy?: number;
}
/** A link between tasks, from one task's point of view. `task` is null when you can't see the other task. */
export interface TaskLink {
  id: string;
  kind: 'blocked_by' | 'blocking' | 'related';
  task: { id: string; title: string; taskKey: string | null; listId: string; statusId: string; finished: boolean } | null;
}
export interface TaskSearchHit {
  id: string;
  title: string;
  taskKey: string | null;
  listId: string;
  statusId: string;
  parentTaskId: string | null;
}
export interface Comment {
  id: string;
  taskId: string;
  authorId: string | null;
  body: string;
  createdAt: string;
  editedAt: string | null;
}
export interface Activity {
  id: string;
  actorId: string | null;
  action: string;
  change: Record<string, unknown>;
  createdAt: string;
}
export interface Notification {
  id: string;
  readAt: string | null;
  createdAt: string;
  task: { id: string; title: string; listId: string };
  comment: { body: string };
  actor: { id: string; name: string } | null;
}
export interface TimeEntry {
  id: string;
  taskId: string;
  userId: string;
  description: string;
  durationSeconds: number;
  startedAt: string | null;
  endedAt: string | null;
  createdAt: string;
  user?: { id: string; name: string };
}
export interface View {
  id: string;
  listId: string;
  name: string;
  type: 'list' | 'board';
  config: ViewConfig;
}
export interface Member {
  id: string;
  userId: string;
  name: string;
  email: string | null;
  roleId: string;
  roleName: string;
  kind: 'member' | 'guest';
}
export interface Role {
  id: string;
  systemKey: string | null;
  name: string;
  kind: 'member' | 'guest';
  permissions: string[];
}
export interface Invite {
  id: string;
  email: string;
  roleId: string;
  expiresAt: string;
}
export interface Share {
  scopeType: 'space' | 'folder' | 'list';
  scopeId: string;
  canEdit: boolean;
}
