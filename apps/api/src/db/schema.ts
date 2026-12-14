import { sql } from 'drizzle-orm';
import {
  pgTable,
  uuid,
  text,
  timestamp,
  boolean,
  jsonb,
  date,
  integer,
  index,
  uniqueIndex,
  primaryKey,
  unique,
  customType,
  foreignKey,
  type PgColumn,
} from 'drizzle-orm/pg-core';

/** UUIDv7 ids sort by creation time. Postgres 18 makes them natively. */
const pk = () => uuid('id').primaryKey().default(sql`uuidv7()`);
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();

/**
 * Fractional position keys (see the fractional-indexing package) must sort
 * byte by byte, so they use the "C" collation.
 */
const position = customType<{ data: string }>({ dataType: () => 'text COLLATE "C"' });

/**
 * Links between tenant tables use composite foreign keys on
 * (workspace_id, id), so the database itself refuses a row that points at
 * another workspace's data. Each parent table has a matching unique key.
 */
const wsUnique = (name: string, t: { workspaceId: PgColumn; id: PgColumn }) => unique(name).on(t.workspaceId, t.id);
const wsFk = (name: string, from: [PgColumn, PgColumn], to: [PgColumn, PgColumn]) =>
  foreignKey({ name, columns: from, foreignColumns: to });

/** Every tenant table has this column. The data layer filters on it. */
const workspaceRef = () =>
  uuid('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' });

// ---------------------------------------------------------------- global

export const users = pgTable('users', {
  id: pk(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  passwordHash: text('password_hash'),
  createdAt: createdAt(),
});

export const sessions = pgTable(
  'sessions',
  {
    /** sha256 of the cookie token; the token itself is never stored. */
    id: text('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

/**
 * Plan limits a hosting operator (Drippy Cloud, a partner) can set on a
 * workspace. A missing key means "no limit". Self-hosted workspaces have none.
 */
export interface WorkspaceLimits {
  /** Members, counting pending member invites. Guests are not counted. */
  maxMembers?: number;
  /** Guests, counting pending guest invites. */
  maxGuests?: number;
}

export const WORKSPACE_STATUSES = ['active', 'read_only', 'suspended'] as const;
export type WorkspaceStatus = (typeof WORKSPACE_STATUSES)[number];

export const workspaces = pgTable('workspaces', {
  id: pk(),
  name: text('name').notNull(),
  /**
   * Set by the operator through the admin commands, never by members.
   * read_only: everyone can read, nobody can change anything.
   * suspended: nobody can open the workspace.
   */
  status: text('status', { enum: WORKSPACE_STATUSES }).notNull().default('active'),
  /** Free-form plan name from the operator, e.g. "free" or "team". Display only. */
  plan: text('plan'),
  limits: jsonb('limits').$type<WorkspaceLimits>().notNull().default({}),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------- access

export const roles = pgTable(
  'roles',
  {
    id: pk(),
    workspaceId: workspaceRef(),
    /** Set for the seeded roles (owner, admin, member, guest). */
    systemKey: text('system_key'),
    name: text('name').notNull(),
    kind: text('kind', { enum: ['member', 'guest'] }).notNull(),
    permissions: jsonb('permissions').$type<string[]>().notNull().default([]),
    createdAt: createdAt(),
  },
  (t) => [index('roles_ws_idx').on(t.workspaceId), wsUnique('roles_ws_id_uq', t)],
);

export const members = pgTable(
  'members',
  {
    id: pk(),
    workspaceId: workspaceRef(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    roleId: uuid('role_id').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('members_ws_user_uq').on(t.workspaceId, t.userId),
    index('members_user_idx').on(t.userId),
    wsUnique('members_ws_id_uq', t),
    wsFk('members_role_fk', [t.workspaceId, t.roleId], [roles.workspaceId, roles.id]),
  ],
);

/** What a guest can see. Sharing a Space or Folder shares every List inside. */
export const guestShares = pgTable(
  'guest_shares',
  {
    id: pk(),
    workspaceId: workspaceRef(),
    memberId: uuid('member_id').notNull(),
    scopeType: text('scope_type', { enum: ['space', 'folder', 'list'] }).notNull(),
    scopeId: uuid('scope_id').notNull(),
    canEdit: boolean('can_edit').notNull().default(false),
  },
  (t) => [
    uniqueIndex('guest_shares_uq').on(t.memberId, t.scopeType, t.scopeId),
    wsFk('guest_shares_member_fk', [t.workspaceId, t.memberId], [members.workspaceId, members.id]).onDelete('cascade'),
  ],
);

export const invites = pgTable(
  'invites',
  {
    id: pk(),
    workspaceId: workspaceRef(),
    email: text('email').notNull(),
    roleId: uuid('role_id').notNull(),
    /** sha256 of the token in the invite link. */
    tokenHash: text('token_hash').notNull().unique(),
    shares: jsonb('shares').$type<{ scopeType: string; scopeId: string; canEdit: boolean }[]>().notNull().default([]),
    invitedBy: uuid('invited_by').references(() => users.id, { onDelete: 'set null' }),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('invites_ws_idx').on(t.workspaceId),
    wsFk('invites_role_fk', [t.workspaceId, t.roleId], [roles.workspaceId, roles.id]).onDelete('cascade'),
  ],
);

// ---------------------------------------------------------------- hierarchy

export const spaces = pgTable(
  'spaces',
  {
    id: pk(),
    workspaceId: workspaceRef(),
    name: text('name').notNull(),
    color: text('color').notNull().default('#1f8a70'),
    position: position('position').notNull(),
    archived: boolean('archived').notNull().default(false),
    /** Task IDs: upper-case prefix (unique in the workspace) and the number the next task gets. */
    taskPrefix: text('task_prefix'),
    nextTaskNumber: integer('next_task_number').notNull().default(1),
    createdAt: createdAt(),
  },
  (t) => [
    index('spaces_ws_pos_idx').on(t.workspaceId, t.position),
    wsUnique('spaces_ws_id_uq', t),
    uniqueIndex('spaces_ws_prefix_uq').on(t.workspaceId, t.taskPrefix),
  ],
);

export const folders = pgTable(
  'folders',
  {
    id: pk(),
    workspaceId: workspaceRef(),
    spaceId: uuid('space_id').notNull(),
    /** Folders can sit in other folders. */
    parentFolderId: uuid('parent_folder_id'),
    name: text('name').notNull(),
    position: position('position').notNull(),
    archived: boolean('archived').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    index('folders_ws_space_idx').on(t.workspaceId, t.spaceId),
    wsUnique('folders_ws_id_uq', t),
    wsFk('folders_space_fk', [t.workspaceId, t.spaceId], [spaces.workspaceId, spaces.id]).onDelete('cascade'),
    wsFk('folders_parent_fk', [t.workspaceId, t.parentFolderId], [t.workspaceId, t.id]).onDelete('cascade'),
  ],
);

export const lists = pgTable(
  'lists',
  {
    id: pk(),
    workspaceId: workspaceRef(),
    spaceId: uuid('space_id').notNull(),
    folderId: uuid('folder_id'),
    name: text('name').notNull(),
    position: position('position').notNull(),
    archived: boolean('archived').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    index('lists_ws_space_idx').on(t.workspaceId, t.spaceId),
    wsUnique('lists_ws_id_uq', t),
    wsFk('lists_space_fk', [t.workspaceId, t.spaceId], [spaces.workspaceId, spaces.id]).onDelete('cascade'),
    wsFk('lists_folder_fk', [t.workspaceId, t.folderId], [folders.workspaceId, folders.id]).onDelete('cascade'),
  ],
);

// ---------------------------------------------------------------- metadata

/** Statuses belong to a Space; a List that has its own set overrides it. */
export const statuses = pgTable(
  'statuses',
  {
    id: pk(),
    workspaceId: workspaceRef(),
    scopeType: text('scope_type', { enum: ['space', 'list'] }).notNull(),
    scopeId: uuid('scope_id').notNull(),
    name: text('name').notNull(),
    color: text('color').notNull(),
    category: text('category', { enum: ['todo', 'active', 'done', 'closed'] }).notNull(),
    position: position('position').notNull(),
    /** Removed statuses are kept so old tasks still point at something. */
    archived: boolean('archived').notNull().default(false),
  },
  (t) => [index('statuses_scope_idx').on(t.workspaceId, t.scopeType, t.scopeId), wsUnique('statuses_ws_id_uq', t)],
);

export const fieldDefs = pgTable(
  'field_defs',
  {
    id: pk(),
    workspaceId: workspaceRef(),
    scopeType: text('scope_type', { enum: ['space', 'list'] }).notNull(),
    scopeId: uuid('scope_id').notNull(),
    name: text('name').notNull(),
    type: text('type').notNull(),
    config: jsonb('config').$type<{ options?: { id: string; label: string; color?: string }[] }>().notNull().default({}),
    /** Tasks need a value for it on create and on every status change. */
    required: boolean('required').notNull().default(false),
    position: position('position').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('field_defs_scope_idx').on(t.workspaceId, t.scopeType, t.scopeId)],
);

/** Drips: per-Space feature toggles. Configuration only in v1. */
export const drips = pgTable(
  'drips',
  {
    workspaceId: workspaceRef(),
    spaceId: uuid('space_id').notNull(),
    key: text('key').notNull(),
    enabled: boolean('enabled').notNull(),
    config: jsonb('config').notNull().default({}),
  },
  (t) => [
    primaryKey({ columns: [t.spaceId, t.key] }),
    wsFk('drips_space_fk', [t.workspaceId, t.spaceId], [spaces.workspaceId, spaces.id]).onDelete('cascade'),
  ],
);

export const views = pgTable(
  'views',
  {
    id: pk(),
    workspaceId: workspaceRef(),
    listId: uuid('list_id').notNull(),
    name: text('name').notNull(),
    type: text('type', { enum: ['list', 'board'] }).notNull(),
    config: jsonb('config').notNull(),
    position: position('position').notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    index('views_list_idx').on(t.workspaceId, t.listId),
    wsFk('views_list_fk', [t.workspaceId, t.listId], [lists.workspaceId, lists.id]).onDelete('cascade'),
  ],
);

// ---------------------------------------------------------------- work

export const tasks = pgTable(
  'tasks',
  {
    id: pk(),
    workspaceId: workspaceRef(),
    /** The task's home List. It can also appear in others via task_lists. */
    listId: uuid('list_id').notNull(),
    parentTaskId: uuid('parent_task_id'),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    statusId: uuid('status_id').notNull(),
    priority: text('priority', { enum: ['urgent', 'high', 'normal', 'low'] }),
    dueDate: date('due_date'),
    /** Whole minutes. Parents show their subtasks' total next to their own. */
    timeEstimate: integer('time_estimate'),
    /** The task's current ID, like MKT-42, when its Space uses task IDs. Old IDs live in task_keys. */
    taskKey: text('task_key'),
    assigneeIds: uuid('assignee_ids').array().notNull().default(sql`'{}'::uuid[]`),
    customValues: jsonb('custom_values').$type<Record<string, unknown>>().notNull().default({}),
    position: position('position').notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    wsUnique('tasks_ws_id_uq', t),
    wsFk('tasks_list_fk', [t.workspaceId, t.listId], [lists.workspaceId, lists.id]).onDelete('cascade'),
    wsFk('tasks_parent_fk', [t.workspaceId, t.parentTaskId], [t.workspaceId, t.id]).onDelete('cascade'),
    wsFk('tasks_status_fk', [t.workspaceId, t.statusId], [statuses.workspaceId, statuses.id]),
    index('tasks_list_pos_idx').on(t.workspaceId, t.listId, t.position),
    index('tasks_parent_idx').on(t.parentTaskId),
    index('tasks_assignees_idx').using('gin', t.assigneeIds),
    index('tasks_custom_values_idx').using('gin', t.customValues),
  ],
);

export const taskLists = pgTable(
  'task_lists',
  {
    workspaceId: workspaceRef(),
    taskId: uuid('task_id').notNull(),
    listId: uuid('list_id').notNull(),
    position: position('position').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.taskId, t.listId] }),
    index('task_lists_list_idx').on(t.workspaceId, t.listId),
    wsFk('task_lists_task_fk', [t.workspaceId, t.taskId], [tasks.workspaceId, tasks.id]).onDelete('cascade'),
    wsFk('task_lists_list_fk', [t.workspaceId, t.listId], [lists.workspaceId, lists.id]).onDelete('cascade'),
  ],
);

/**
 * Links between tasks. `blocks`: from_task blocks to_task (to_task waits on
 * it, and cannot be finished while it is open). `relates`: no direction;
 * stored once with the smaller id in from_task_id.
 */
export const taskLinks = pgTable(
  'task_links',
  {
    id: pk(),
    workspaceId: workspaceRef(),
    fromTaskId: uuid('from_task_id').notNull(),
    toTaskId: uuid('to_task_id').notNull(),
    kind: text('kind', { enum: ['blocks', 'relates'] }).notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    wsUnique('task_links_ws_id_uq', t),
    uniqueIndex('task_links_pair_uq').on(t.workspaceId, t.fromTaskId, t.toTaskId, t.kind),
    index('task_links_to_idx').on(t.workspaceId, t.toTaskId),
    wsFk('task_links_from_fk', [t.workspaceId, t.fromTaskId], [tasks.workspaceId, tasks.id]).onDelete('cascade'),
    wsFk('task_links_to_fk', [t.workspaceId, t.toTaskId], [tasks.workspaceId, tasks.id]).onDelete('cascade'),
  ],
);

/**
 * Every task ID a task has had. A task that moves to another Space, or whose
 * Space changes prefix, gets a new ID; the old ones keep pointing at it until
 * another task takes them.
 */
export const taskKeys = pgTable(
  'task_keys',
  {
    workspaceId: workspaceRef(),
    key: text('key').notNull(),
    taskId: uuid('task_id').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.key] }),
    index('task_keys_task_idx').on(t.workspaceId, t.taskId),
    wsFk('task_keys_task_fk', [t.workspaceId, t.taskId], [tasks.workspaceId, tasks.id]).onDelete('cascade'),
  ],
);

export const comments = pgTable(
  'comments',
  {
    id: pk(),
    workspaceId: workspaceRef(),
    taskId: uuid('task_id').notNull(),
    authorId: uuid('author_id').references(() => users.id, { onDelete: 'set null' }),
    body: text('body').notNull(),
    createdAt: createdAt(),
    editedAt: timestamp('edited_at', { withTimezone: true }),
  },
  (t) => [
    index('comments_task_idx').on(t.workspaceId, t.taskId),
    wsUnique('comments_ws_id_uq', t),
    wsFk('comments_task_fk', [t.workspaceId, t.taskId], [tasks.workspaceId, tasks.id]).onDelete('cascade'),
  ],
);

/** A durable, per-user inbox item created when someone is mentioned in a comment. */
export const notifications = pgTable(
  'notifications',
  {
    id: pk(),
    workspaceId: workspaceRef(),
    recipientId: uuid('recipient_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    taskId: uuid('task_id').notNull(),
    commentId: uuid('comment_id').notNull(),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index('notifications_recipient_idx').on(t.workspaceId, t.recipientId, t.createdAt),
    uniqueIndex('notifications_comment_recipient_uq').on(t.workspaceId, t.commentId, t.recipientId),
    wsFk('notifications_task_fk', [t.workspaceId, t.taskId], [tasks.workspaceId, tasks.id]).onDelete('cascade'),
    wsFk('notifications_comment_fk', [t.workspaceId, t.commentId], [comments.workspaceId, comments.id]).onDelete('cascade'),
  ],
);

/** Logged work on a task; a non-null start with no end marks a running timer. */
export const timeEntries = pgTable(
  'time_entries',
  {
    id: pk(),
    workspaceId: workspaceRef(),
    taskId: uuid('task_id').notNull(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    description: text('description').notNull().default(''),
    durationSeconds: integer('duration_seconds').notNull().default(0),
    startedAt: timestamp('started_at', { withTimezone: true }),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index('time_entries_task_idx').on(t.workspaceId, t.taskId, t.createdAt),
    uniqueIndex('time_entries_active_user_uq').on(t.workspaceId, t.userId).where(sql`${t.startedAt} is not null and ${t.endedAt} is null`),
    wsFk('time_entries_task_fk', [t.workspaceId, t.taskId], [tasks.workspaceId, tasks.id]).onDelete('cascade'),
  ],
);

/** Append-only log of every change. Powers history now, notifications later. */
export const activity = pgTable(
  'activity',
  {
    id: pk(),
    workspaceId: workspaceRef(),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    objectType: text('object_type').notNull(),
    objectId: uuid('object_id').notNull(),
    action: text('action').notNull(),
    change: jsonb('change').notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index('activity_object_idx').on(t.workspaceId, t.objectType, t.objectId)],
);

/** Every table that holds one workspace's data. Used by the isolation tests. */
export const TENANT_TABLES = {
  roles,
  members,
  guestShares,
  invites,
  spaces,
  folders,
  lists,
  statuses,
  fieldDefs,
  drips,
  views,
  tasks,
  taskLists,
  taskKeys,
  taskLinks,
  comments,
  notifications,
  timeEntries,
  activity,
} as const;
