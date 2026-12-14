import type { EmailPrefs } from '@drippy/shared';
import type { Recurrence } from '@drippy/shared';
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
export const del = <T,>(p: string, b?: unknown) => api<T>('DELETE', p, b);

// ---------------------------------------------------------------- types

export interface User {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  avatarUrl: string | null;
}
export interface Session {
  user: User;
  notifyByEmail: boolean;
  emailPrefs: EmailPrefs;
  timeZone: string;
  twoFactor: { enabled: boolean; recoveryCodesLeft: number };
  /** false for accounts made with Google that have not set a password. */
  hasPassword: boolean;
  googleLinked: boolean;
  requireEmailVerification: boolean;
  workspaces: WorkspaceSummary[];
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
  commentableListIds: string[] | null;
}
export interface Space {
  id: string;
  name: string;
  color: string;
  position: string;
  archived: boolean;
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
export interface Tag {
  id: string;
  name: string;
  color: string;
}
export interface ListMeta {
  list: List;
  space: Space;
  statuses: Status[];
  statusesInherited: boolean;
  fields: FieldDef[];
  /** The Space's tags. */
  tags: Tag[];
  drips: Record<string, boolean>;
}
export type Priority = 'urgent' | 'high' | 'normal' | 'low';
export interface Task {
  checklist: { text: string; done: boolean }[];
  id: string;
  listId: string;
  parentTaskId: string | null;
  title: string;
  description: string;
  statusId: string;
  priority: Priority | null;
  dueDate: string | null;
  timeEstimate: number | null;
  taskKey: string | null;
  assigneeIds: string[];
  customValues: Record<string, unknown>;
  tagIds: string[];
  /** How the task repeats; null when it doesn't. */
  recurrence: Recurrence | null;
  position: string;
  createdAt: string;
  updatedAt: string;
  linked?: boolean;
  commentCount?: number;
  /** Unfinished tasks this one waits on (List endpoint only). */
  openBlockers?: number;
  /** Time logged on the task, in seconds (List endpoint only; 0 for guests). */
  timeSeconds?: number;
}
/** Time spent on a task: logged by hand, or by a timer (running while seconds is null). */
export interface TimeEntry {
  id: string;
  taskId: string;
  userId: string | null;
  spentOn: string;
  seconds: number | null;
  startedAt: string | null;
  note: string;
  running: boolean;
}
export interface RunningTimer extends TimeEntry {
  task: { id: string; title: string; listId: string };
}
/** A task this one waits on, or that waits on it. */
export interface DependencyRef {
  id: string;
  title: string;
  listId: string;
  statusId: string;
  dueDate: string | null;
  done: boolean;
}
export interface Attachment {
  id: string;
  taskId: string;
  uploadedBy: string | null;
  name: string;
  contentType: string;
  size: number;
  createdAt: string;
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
export interface View {
  id: string;
  listId: string;
  name: string;
  type: 'list' | 'board' | 'calendar';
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
  /** The profile photo, or null for initials. */
  avatarUrl: string | null;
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
  /** false: view only. Defaults to true. */
  canComment?: boolean;
}

export interface Notification {
  id: string;
  kind: 'assigned' | 'mentioned' | 'commented' | 'status_changed';
  data: { commentId?: string; statusName?: string };
  readAt: string | null;
  createdAt: string;
  taskId: string;
  taskTitle: string;
  listId: string;
  actorId: string | null;
  actorName: string | null;
}
export interface SearchResults {
  tasks: { id: string; title: string; listId: string; listName: string; parentTaskId: string | null; statusName: string; statusColor: string }[];
  lists: { id: string; name: string; spaceId: string; spaceName: string }[];
}
