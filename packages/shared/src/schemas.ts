import { recurrenceSchema } from './recurrence.ts';
import { z } from 'zod';
import { FIELD_TYPES, fieldConfigSchema } from './fields.ts';
import { DRIP_KEYS } from './drips.ts';
import { MAX_ESTIMATE_MINUTES } from './duration.ts';

const name = z.string().trim().min(1).max(120);
const id = z.uuid();
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const signupSchema = z.object({
  email: z.email().max(254),
  password: z.string().min(8).max(200),
  name: name,
});
export const loginSchema = z.object({ email: z.email(), password: z.string().min(1).max(200) });

const password = z.string().min(8).max(200);
const token = z.string().min(10).max(200);
/** A 6-digit code from an authenticator app, or a recovery code like "k3f9-2mxq". */
const secondFactor = z.string().trim().min(6).max(20);

/** The second sign-in step for accounts with two-factor authentication. */
export const loginTwoFactorSchema = z.object({ challenge: token, code: secondFactor });
export const verifyEmailSchema = z.object({ token });
export const forgotPasswordSchema = z.object({ email: z.email().max(254) });
export const resetPasswordSchema = z.object({ token, password });
/**
 * Which notifications also come by email. With `digest` on, they come as one email a day
 * (8 AM in the person's time zone) instead of one per event.
 */
export const EMAIL_PREF_KEYS = ['assigned', 'mentioned', 'commented', 'status_changed', 'digest'] as const;
export type EmailPrefs = Record<(typeof EMAIL_PREF_KEYS)[number], boolean>;
export const DEFAULT_EMAIL_PREFS: EmailPrefs = { assigned: true, mentioned: true, commented: false, status_changed: false, digest: false };
const emailPrefs = z.object(Object.fromEntries(EMAIL_PREF_KEYS.map((k) => [k, z.boolean().optional()])) as Record<(typeof EMAIL_PREF_KEYS)[number], z.ZodOptional<z.ZodBoolean>>).strict();
const isTimeZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};
export const updateProfileSchema = z.object({
  name: name.optional(),
  /** The master switch: off means no notification emails at all. */
  notifyByEmail: z.boolean().optional(),
  /** Changes only the keys given. */
  emailPrefs: emailPrefs.optional(),
  /** IANA name such as Asia/Kolkata; the web app sends the browser's. */
  timeZone: z.string().max(64).refine(isTimeZone, 'Unknown time zone').optional(),
});
/** currentPassword may be left out only by accounts that have none yet (Google sign-in). */
export const changePasswordSchema = z.object({ currentPassword: z.string().max(200).optional(), newPassword: password });
export const totpCodeSchema = z.object({ code: secondFactor });
/** Turning two-factor off needs the password and a current code. */
/** Deleting your account: type your email to confirm; password and code when the account has them. */
export const deleteAccountSchema = z.object({
  confirmEmail: z.string().trim().max(254),
  password: z.string().max(200).optional(),
  code: secondFactor.optional(),
});
export const disableTwoFactorSchema = z.object({ password: z.string().max(200).optional(), code: secondFactor });

export const createWorkspaceSchema = z.object({ name });
export const updateWorkspaceSchema = z.object({ name });

export const createSpaceSchema = z.object({ name, color: color.optional() });
export const updateSpaceSchema = z.object({ name: name.optional(), color: color.optional(), archived: z.boolean().optional() });

export const createFolderSchema = z.object({ name, spaceId: id, parentFolderId: id.nullable().optional() });
export const updateFolderSchema = z.object({ name: name.optional(), archived: z.boolean().optional() });

export const createListSchema = z.object({ name, spaceId: id, folderId: id.nullable().optional() });
export const updateListSchema = z.object({ name: name.optional(), archived: z.boolean().optional() });

export const STATUS_CATEGORIES = ['todo', 'active', 'done', 'closed'] as const;
export type StatusCategory = (typeof STATUS_CATEGORIES)[number];
export const scopeSchema = z.object({ scopeType: z.enum(['space', 'list']), scopeId: id });
export const statusInputSchema = z.object({
  id: id.optional(),
  name: z.string().trim().min(1).max(40),
  color,
  category: z.enum(STATUS_CATEGORIES),
});
/** Replaces the whole ordered set of statuses for one Space or List. */
export const putStatusesSchema = scopeSchema.extend({
  statuses: z.array(statusInputSchema).min(2).max(30)
    .refine((s) => s.filter((x) => x.category === 'closed').length === 1, 'A status set needs exactly one Closed status')
    .refine((s) => s[0]!.category !== 'closed', 'The first status cannot be Closed'),
});

export const createFieldSchema = scopeSchema.extend({
  name: z.string().trim().min(1).max(60),
  type: z.enum(FIELD_TYPES),
  config: fieldConfigSchema.default({}),
  required: z.boolean().default(false),
});
export const updateFieldSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  config: fieldConfigSchema.optional(),
  required: z.boolean().optional(),
});

export const putDripsSchema = z.object({
  drips: z.array(z.object({ key: z.enum(DRIP_KEYS as [string, ...string[]]), enabled: z.boolean(), config: z.record(z.string(), z.unknown()).optional() })),
});

export const PRIORITIES = ['urgent', 'high', 'normal', 'low'] as const;
export type Priority = (typeof PRIORITIES)[number];
const timeEstimate = z.number().int().min(0).max(MAX_ESTIMATE_MINUTES);

const checklist = z.array(z.object({ text: z.string().trim().min(1).max(500), done: z.boolean() })).max(200);
export const createTaskSchema = z.object({
  checklist: checklist.optional(),
  listId: id,
  parentTaskId: id.nullable().optional(),
  title: z.string().trim().min(1).max(500),
  description: z.string().max(50_000).optional(),
  statusId: id.optional(),
  priority: z.enum(PRIORITIES).nullable().optional(),
  dueDate: z.iso.date().nullable().optional(),
  timeEstimate: timeEstimate.nullable().optional(),
  assigneeIds: z.array(id).max(50).optional(),
  customValues: z.record(z.string(), z.unknown()).optional(),
  tagIds: z.array(id).max(30).optional(),
  /** Repeat the task; top-level tasks only. */
  recurrence: recurrenceSchema.nullable().optional(),
  /** Put the new task between these two tasks; omit both to add at the end. */
  afterId: id.nullable().optional(),
  beforeId: id.nullable().optional(),
});
export const updateTaskSchema = z.object({
  checklist: checklist.optional(),
  title: z.string().trim().min(1).max(500).optional(),
  description: z.string().max(50_000).optional(),
  statusId: id.optional(),
  priority: z.enum(PRIORITIES).nullable().optional(),
  dueDate: z.iso.date().nullable().optional(),
  timeEstimate: timeEstimate.nullable().optional(),
  assigneeIds: z.array(id).max(50).optional(),
  /** Merged into the existing values; null removes one. */
  customValues: z.record(z.string(), z.unknown()).optional(),
  tagIds: z.array(id).max(30).optional(),
  /** Make the task a subtask of another task in its List, or (null) a top-level task again. */
  parentTaskId: id.nullable().optional(),
  /** null stops the task repeating. */
  recurrence: recurrenceSchema.nullable().optional(),
  listId: id.optional(),
  afterId: id.nullable().optional(),
  beforeId: id.nullable().optional(),
});
export const taskListLinkSchema = z.object({ listId: id });
/** One change for many tasks. Each task is still checked on its own (rights, required fields, Drips). */
export const bulkTaskSchema = z
  .object({
    ids: z.array(id).min(1).max(500),
    /** Fields set on every task, as in a single update (no placement or nesting). */
    set: updateTaskSchema.omit({ afterId: true, beforeId: true, parentTaskId: true }).default({}),
    addAssigneeIds: z.array(id).max(50).optional(),
    removeAssigneeIds: z.array(id).max(50).optional(),
    addTagIds: z.array(id).max(30).optional(),
    removeTagIds: z.array(id).max(30).optional(),
  })
  .refine((b) => !(b.set.assigneeIds && (b.addAssigneeIds || b.removeAssigneeIds)), 'Use set.assigneeIds or add/remove, not both')
  .refine((b) => !(b.set.tagIds && (b.addTagIds || b.removeTagIds)), 'Use set.tagIds or add/remove, not both');
export const bulkDeleteSchema = z.object({ ids: z.array(id).min(1).max(500) });

export const tagInputSchema = z.object({ name: z.string().trim().min(1).max(40), color: color });
export const updateTagSchema = tagInputSchema.partial();

export const taskPrefixSchema = z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9]{1,9}$/, 'Use 2 to 10 letters or digits, starting with a letter');
export const putTaskIdsSchema = z.object({ prefix: taskPrefixSchema, startAt: z.number().int().min(1).max(1_000_000_000).optional() });
export function normalizeTaskKey(text: string): string | null {
  const m = /^([A-Za-z][A-Za-z0-9]{1,9})-(\d{1,10})$/.exec(text.trim());
  return m ? `${m[1]!.toUpperCase()}-${Number(m[2])}` : null;
}

export const followTaskSchema = z.object({ following: z.boolean() });

export const createCommentSchema = z.object({ body: z.string().trim().min(1).max(20_000) });
export const updateCommentSchema = createCommentSchema;

export const viewConfigSchema = z.object({
  filters: z
    .array(
      z.object({
        field: z.string().max(60), // 'status' | 'priority' | 'assignee' | 'due' | 'cf:<fieldId>'
        op: z.enum(['is', 'is_not', 'contains', 'empty', 'not_empty', 'before', 'after']),
        value: z.unknown().optional(),
      }),
    )
    .max(20)
    .default([]),
  sort: z.object({ field: z.string().max(60), dir: z.enum(['asc', 'desc']) }).nullable().default(null),
  groupBy: z.string().max(60).nullable().default(null),
  showSubtasks: z.boolean().default(false),
  showClosed: z.boolean().default(false),
});
export type ViewConfig = z.infer<typeof viewConfigSchema>;
export const createViewSchema = z.object({
  listId: id,
  name: z.string().trim().min(1).max(60),
  type: z.enum(['list', 'board', 'calendar']),
  config: viewConfigSchema.default({ filters: [], sort: null, groupBy: null, showSubtasks: false, showClosed: false }),
});
export const updateViewSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  config: viewConfigSchema.optional(),
});

export const guestShareSchema = z.object({
  scopeType: z.enum(['space', 'folder', 'list']),
  scopeId: id,
  canEdit: z.boolean().default(false),
  /** false makes a view share read-only. Ignored when canEdit is true. */
  canComment: z.boolean().default(true),
});
export const createInviteSchema = z.object({
  email: z.email(),
  roleId: id,
  shares: z.array(guestShareSchema).max(100).default([]),
});
export const updateMemberSchema = z.object({ roleId: id });
export const putGuestSharesSchema = z.object({ shares: z.array(guestShareSchema).max(100) });

/**
 * A mention in a comment or task description: @[Name](user-id). The name is
 * only for reading the raw text; the id decides who is notified.
 */
export const MENTION_PATTERN = '@\\[([^\\]\\n]{1,120})\\]\\(([0-9a-fA-F-]{36})\\)';

export const markNotificationsReadSchema = z.object({ ids: z.array(id).max(200).optional() });
export const notificationQuerySchema = z.object({
  unread: z.enum(['true', 'false']).optional(),
  /** Only this kind, for the Inbox's Mentions and Assigned tabs. */
  kind: z.enum(['assigned', 'mentioned', 'commented', 'status_changed']).optional(),
  before: z.iso.datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

/** The caller's own date, so overdue counts match what they see. */
export const overviewQuerySchema = z.object({ today: z.iso.date().optional() });

export const searchQuerySchema = z.object({ q: z.string().trim().min(1).max(200) });

export const createApiTokenSchema = z.object({
  name: z.string().trim().min(1).max(60),
  /** Leave out for a token that never expires. */
  expiresInDays: z.number().int().min(1).max(3650).optional(),
});

const eventName = z.string().regex(/^[a-z_]+\.[a-z_]+$/).max(60);
export const createWebhookSchema = z.object({
  url: z.url().max(2000),
  /** Event names like "task.created"; empty for every event. */
  events: z.array(eventName).max(50).default([]),
});
export const updateWebhookSchema = z.object({
  url: z.url().max(2000).optional(),
  events: z.array(eventName).max(50).optional(),
  /** Switching it back on also clears the failure count. */
  active: z.boolean().optional(),
});

/** Events webhooks can ask for. `<object>.<action>`, as in the activity log. */
/** Time logged by hand: whole minutes, up to 24 hours per entry. */
export const createTimeEntrySchema = z.object({
  minutes: z.number().int().min(1).max(24 * 60),
  spentOn: z.iso.date().optional(),
  note: z.string().trim().max(500).optional(),
});
export const updateTimeEntrySchema = createTimeEntrySchema.partial();

export const WEBHOOK_EVENTS = [
  'task.created',
  'task.updated',
  'task.moved',
  'task.deleted',
  'task.linked',
  'task.unlinked',
  'task.commented',
  'task.comment_edited',
  'task.comment_deleted',
  'task.attached',
  'task.detached',
  'task.recurred',
  'task.dependency_added',
  'task.dependency_removed',
  'task.time_logged',
  'task.time_removed',
  'space.created',
  'space.updated',
  'space.deleted',
  'space.drips_changed',
  'folder.created',
  'folder.updated',
  'folder.deleted',
  'list.created',
  'list.updated',
  'list.imported',
  'list.deleted',
  'list.statuses_reset',
  'field.created',
  'field.updated',
  'field.deleted',
  'view.created',
  'view.updated',
  'view.deleted',
  'member.role_changed',
  'member.shares_changed',
  'member.removed',
] as const;
