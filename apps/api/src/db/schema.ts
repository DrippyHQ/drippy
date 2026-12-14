import { sql } from 'drizzle-orm';
import type { EmailPrefs, Recurrence } from '@drippy/shared';
import {
  pgTable,
  uuid,
  text,
  timestamp,
  boolean,
  integer,
  jsonb,
  date,
  index,
  uniqueIndex,
  primaryKey,
  check,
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
  /** Google account id (OpenID `sub`) once the person signs in with Google. */
  googleSub: text('google_sub').unique(),
  /** Set once the person follows the link in the verification email (or resets their password). */
  emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
  /** Sealed TOTP secret (see auth/crypto.ts). Set during setup, in use once totp_enabled_at is set. */
  totpSecret: text('totp_secret'),
  totpEnabledAt: timestamp('totp_enabled_at', { withTimezone: true }),
  /** sha256 of each unused recovery code. */
  recoveryCodes: jsonb('recovery_codes').$type<string[]>(),
  /** Email me when I'm mentioned or assigned. The in-app inbox always gets them. */
  notifyByEmail: boolean('notify_by_email').notNull().default(true),
  /** Per kind of notification, and whether they come as a daily digest. Missing keys use DEFAULT_EMAIL_PREFS. */
  emailPrefs: jsonb('email_prefs').$type<Partial<EmailPrefs>>().notNull().default({}),
  /** For the 8 AM digest. */
  timeZone: text('time_zone').notNull().default('UTC'),
  digestSentAt: timestamp('digest_sent_at', { withTimezone: true }),
  /** Storage key of the profile photo, ending in a random id and the file extension. */
  avatarKey: text('avatar_key'),
  createdAt: createdAt(),
});

/**
 * Single-use tokens sent by email or handed to the browser between two
 * sign-in steps. Only the sha256 of the token is stored.
 */
export const AUTH_TOKEN_PURPOSES = ['verify_email', 'reset_password', 'login_2fa'] as const;
export type AuthTokenPurpose = (typeof AUTH_TOKEN_PURPOSES)[number];

export const authTokens = pgTable(
  'auth_tokens',
  {
    id: text('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    purpose: text('purpose', { enum: AUTH_TOKEN_PURPOSES }).notNull(),
    /** Wrong codes tried against a login_2fa challenge; it stops working after 5. */
    attempts: integer('attempts').notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('auth_tokens_user_idx').on(t.userId, t.purpose)],
);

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
    /** Off makes the share view-only: no comments. Edit access always includes commenting. */
    canComment: boolean('can_comment').notNull().default(true),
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
    shares: jsonb('shares').$type<{ scopeType: string; scopeId: string; canEdit: boolean; canComment?: boolean }[]>().notNull().default([]),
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
    taskPrefix: text('task_prefix'),
    nextTaskNumber: integer('next_task_number').notNull().default(1),
    createdAt: createdAt(),
  },
  (t) => [index('spaces_ws_pos_idx').on(t.workspaceId, t.position), wsUnique('spaces_ws_id_uq', t), uniqueIndex('spaces_ws_prefix_uq').on(t.workspaceId, t.taskPrefix)],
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
    required: boolean('required').notNull().default(false),
    position: position('position').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('field_defs_scope_idx').on(t.workspaceId, t.scopeType, t.scopeId)],
);

/** Tags belong to a Space; tasks in its Lists carry them in tasks.tag_ids. */
export const tags = pgTable(
  'tags',
  {
    id: pk(),
    workspaceId: workspaceRef(),
    spaceId: uuid('space_id').notNull(),
    name: text('name').notNull(),
    color: text('color').notNull(),
    position: position('position').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('tags_ws_space_idx').on(t.workspaceId, t.spaceId),
    wsUnique('tags_ws_id_uq', t),
    uniqueIndex('tags_space_name_uq').on(t.spaceId, sql`lower(${t.name})`),
    wsFk('tags_space_fk', [t.workspaceId, t.spaceId], [spaces.workspaceId, spaces.id]).onDelete('cascade'),
  ],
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
    type: text('type', { enum: ['list', 'board', 'calendar'] }).notNull(),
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
    trashRoot: uuid('trash_root'),
    trashedAt: timestamp('trashed_at', { withTimezone: true }),
    checklist: jsonb('checklist').$type<{ text: string; done: boolean }[]>().notNull().default([]),
    /** The task's home List. It can also appear in others via task_lists. */
    listId: uuid('list_id').notNull(),
    parentTaskId: uuid('parent_task_id'),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    statusId: uuid('status_id').notNull(),
    priority: text('priority', { enum: ['urgent', 'high', 'normal', 'low'] }),
    dueDate: date('due_date'),
    timeEstimate: integer('time_estimate'),
    taskKey: text('task_key'),
    assigneeIds: uuid('assignee_ids').array().notNull().default(sql`'{}'::uuid[]`),
    customValues: jsonb('custom_values').$type<Record<string, unknown>>().notNull().default({}),
    /** Tags from the Space of the task's List. */
    tagIds: uuid('tag_ids').array().notNull().default(sql`'{}'::uuid[]`),
    /** How the task repeats (see @drippy/shared recurrence). Moves to the next copy when this one is finished. */
    recurrence: jsonb('recurrence').$type<Recurrence>(),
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
    index('tasks_tags_idx').using('gin', t.tagIds),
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

/**
 * Who follows a task: they hear about its comments and status changes. The creator and
 * assignees follow automatically, and so does anyone who comments. `following = false`
 * remembers that someone unfollowed, so being assigned again doesn't bring them back.
 */
export const taskFollowers = pgTable(
  'task_followers',
  {
    workspaceId: workspaceRef(),
    taskId: uuid('task_id').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    following: boolean('following').notNull().default(true),
  },
  (t) => [
    primaryKey({ columns: [t.taskId, t.userId] }),
    index('task_followers_user_idx').on(t.workspaceId, t.userId),
    wsFk('task_followers_task_fk', [t.workspaceId, t.taskId], [tasks.workspaceId, tasks.id]).onDelete('cascade'),
  ],
);

/** "task_id is blocked by depends_on_id": the blocker should be finished first. */
export const taskDependencies = pgTable(
  'task_dependencies',
  {
    workspaceId: workspaceRef(),
    taskId: uuid('task_id').notNull(),
    dependsOnId: uuid('depends_on_id').notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.taskId, t.dependsOnId] }),
    index('task_dependencies_depends_idx').on(t.workspaceId, t.dependsOnId),
    wsFk('task_dependencies_task_fk', [t.workspaceId, t.taskId], [tasks.workspaceId, tasks.id]).onDelete('cascade'),
    wsFk('task_dependencies_depends_fk', [t.workspaceId, t.dependsOnId], [tasks.workspaceId, tasks.id]).onDelete('cascade'),
    check('task_dependencies_not_self', sql`${t.taskId} <> ${t.dependsOnId}`),
  ],
);

/**
 * Time spent on a task. A running timer has started_at set and seconds null;
 * stopping it fills in seconds. Manual entries only have spent_on and seconds.
 * Each person has at most one running timer per workspace.
 */
export const timeEntries = pgTable(
  'time_entries',
  {
    id: pk(),
    workspaceId: workspaceRef(),
    taskId: uuid('task_id').notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    spentOn: date('spent_on').notNull(),
    seconds: integer('seconds'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    note: text('note').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('time_entries_task_idx').on(t.workspaceId, t.taskId),
    uniqueIndex('time_entries_running_uq').on(t.workspaceId, t.userId).where(sql`${t.seconds} is null`),
    wsFk('time_entries_task_fk', [t.workspaceId, t.taskId], [tasks.workspaceId, tasks.id]).onDelete('cascade'),
    check('time_entries_seconds', sql`${t.seconds} is null or ${t.seconds} >= 0`),
    check('time_entries_running_has_start', sql`${t.seconds} is not null or ${t.startedAt} is not null`),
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
    wsFk('comments_task_fk', [t.workspaceId, t.taskId], [tasks.workspaceId, tasks.id]).onDelete('cascade'),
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

export const NOTIFICATION_KINDS = ['assigned', 'mentioned', 'commented', 'status_changed'] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/** One person's inbox. Rows go when their task does. */
export const notifications = pgTable(
  'notifications',
  {
    id: pk(),
    workspaceId: workspaceRef(),
    /** Who it is for. */
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    taskId: uuid('task_id').notNull(),
    kind: text('kind', { enum: NOTIFICATION_KINDS }).notNull(),
    /** Small details for the inbox line, e.g. { commentId } or { statusName }. */
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index('notifications_user_idx').on(t.workspaceId, t.userId, t.createdAt),
    wsFk('notifications_task_fk', [t.workspaceId, t.taskId], [tasks.workspaceId, tasks.id]).onDelete('cascade'),
  ],
);

/** Files attached to a task. The bytes live in file storage under `storage_key`. */
export const attachments = pgTable(
  'attachments',
  {
    id: pk(),
    workspaceId: workspaceRef(),
    taskId: uuid('task_id').notNull(),
    uploadedBy: uuid('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    contentType: text('content_type').notNull(),
    size: integer('size').notNull(),
    storageKey: text('storage_key').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('attachments_task_idx').on(t.workspaceId, t.taskId),
    wsFk('attachments_task_fk', [t.workspaceId, t.taskId], [tasks.workspaceId, tasks.id]).onDelete('cascade'),
  ],
);

/**
 * Storage keys whose attachment row is gone (deleted directly, or with its
 * task, List, Space or workspace). A database trigger fills it; the worker
 * deletes the files and the rows.
 */
export const storageGarbage = pgTable('storage_garbage', {
  storageKey: text('storage_key').primaryKey(),
  createdAt: createdAt(),
});

/**
 * Personal API tokens. A token acts as its owner, in one workspace only, with
 * the owner's current role. Only the sha256 of the token is stored.
 */
export const apiTokens = pgTable(
  'api_tokens',
  {
    id: pk(),
    workspaceId: workspaceRef(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    /** The first characters of the token, so people can tell their tokens apart. */
    prefix: text('prefix').notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('api_tokens_user_idx').on(t.workspaceId, t.userId)],
);

/** Where to POST workspace events. */
export const webhooks = pgTable(
  'webhooks',
  {
    id: pk(),
    workspaceId: workspaceRef(),
    url: text('url').notNull(),
    /** Sealed signing secret (see auth/crypto.ts). */
    secret: text('secret').notNull(),
    /** Event names to send, e.g. "task.created"; empty means every event. */
    events: jsonb('events').$type<string[]>().notNull().default([]),
    active: boolean('active').notNull().default(true),
    /** Deliveries that failed for good in a row; the webhook switches off at 20. */
    failures: integer('failures').notNull().default(0),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [wsUnique('webhooks_ws_id_uq', t)],
);

export const DELIVERY_STATES = ['pending', 'delivered', 'failed'] as const;

/** One event on its way to one webhook, with retries. */
export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    id: pk(),
    workspaceId: workspaceRef(),
    webhookId: uuid('webhook_id').notNull(),
    event: text('event').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    state: text('state', { enum: DELIVERY_STATES }).notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    /** HTTP status of the last attempt, or null when it never got an answer. */
    lastStatus: integer('last_status'),
    lastError: text('last_error'),
    createdAt: createdAt(),
  },
  (t) => [
    index('webhook_deliveries_due_idx').on(t.state, t.nextAttemptAt),
    index('webhook_deliveries_hook_idx').on(t.workspaceId, t.webhookId, t.createdAt),
    wsFk('webhook_deliveries_hook_fk', [t.workspaceId, t.webhookId], [webhooks.workspaceId, webhooks.id]).onDelete('cascade'),
  ],
);

/**
 * Apps that registered themselves to sign people in to the MCP server, such
 * as Claude (OAuth dynamic client registration, RFC 7591). Public clients:
 * no secret, PKCE on every sign-in. Not workspace data: one app can be
 * connected to many workspaces.
 */
export const oauthClients = pgTable('oauth_clients', {
  id: pk(),
  name: text('name').notNull(),
  redirectUris: jsonb('redirect_uris').$type<string[]>().notNull(),
  createdAt: createdAt(),
  /** Set when someone first signs in through it; unused clients are swept after a week. */
  usedAt: timestamp('used_at', { withTimezone: true }),
});

/** One-time sign-in codes, exchanged at /api/oauth/token for an API token. Only the sha256 is stored. */
export const oauthCodes = pgTable('oauth_codes', {
  id: text('id').primaryKey(),
  clientId: uuid('client_id')
    .notNull()
    .references(() => oauthClients.id, { onDelete: 'cascade' }),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  workspaceId: uuid('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'cascade' }),
  redirectUri: text('redirect_uri').notNull(),
  codeChallenge: text('code_challenge').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});

/** Per-user task preferences. Never returned on shared task records. */
export const personalTasks = pgTable(
  'personal_tasks',
  {
    workspaceId: workspaceRef(),
    taskId: uuid('task_id').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    favorite: boolean('favorite').notNull().default(false),
    focusDate: date('focus_date'),
    openedAt: timestamp('opened_at', { withTimezone: true }),
    remindAt: timestamp('remind_at', { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.taskId, t.userId] }),
    index('personal_tasks_user_idx').on(t.workspaceId, t.userId),
    wsFk('personal_tasks_task_fk', [t.workspaceId, t.taskId], [tasks.workspaceId, tasks.id]).onDelete('cascade'),
  ],
);

/** Every table that holds one workspace's data, in import order. */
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
  tags,
  drips,
  views,
  tasks,
  taskLists,
  taskDependencies,
  taskKeys,
  taskFollowers,
  personalTasks,
  timeEntries,
  comments,
  activity,
  notifications,
  attachments,
  apiTokens,
  webhooks,
  webhookDeliveries,
} as const;
