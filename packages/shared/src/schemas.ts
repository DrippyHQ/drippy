import { z } from 'zod';
import { ALL_PERMISSIONS } from './permissions.ts';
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

export const createWorkspaceSchema = z.object({ name });
export const updateWorkspaceSchema = z.object({ name });

export const createSpaceSchema = z.object({ name, color: color.optional() });
export const updateSpaceSchema = z.object({ name: name.optional(), color: color.optional(), archived: z.boolean().optional() });

export const createFolderSchema = z.object({ name, spaceId: id, parentFolderId: id.nullable().optional() });
export const updateFolderSchema = z.object({ name: name.optional(), archived: z.boolean().optional() });

export const createListSchema = z.object({ name, spaceId: id, folderId: id.nullable().optional() });
export const updateListSchema = z.object({ name: name.optional(), archived: z.boolean().optional() });

/** `closed` is finished and hidden from views unless they show closed tasks. Every set has exactly one. */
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
  statuses: z
    .array(statusInputSchema)
    .min(2)
    .max(30)
    .refine((s) => s.filter((x) => x.category === 'closed').length === 1, 'A status set needs exactly one Closed status')
    .refine((s) => s[0]!.category !== 'closed', 'The first status cannot be Closed'),
});

export const createFieldSchema = scopeSchema.extend({
  name: z.string().trim().min(1).max(60),
  type: z.enum(FIELD_TYPES),
  config: fieldConfigSchema.default({}),
  /** A task needs a value for this field when it is created and whenever its status changes. */
  required: z.boolean().default(false),
});
export const updateFieldSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  config: fieldConfigSchema.optional(),
  required: z.boolean().optional(),
});

export const putDripsSchema = z.object({
  drips: z.array(
    z.object({
      key: z.enum(DRIP_KEYS as [string, ...string[]]),
      enabled: z.boolean(),
      /** Only for Drips in DRIP_SETTINGS; checked against that shape. Omit to keep the current settings. */
      config: z.record(z.string(), z.unknown()).optional(),
    }),
  ),
});

export const PRIORITIES = ['urgent', 'high', 'normal', 'low'] as const;
export type Priority = (typeof PRIORITIES)[number];

/** Whole minutes, up to 9,999 hours. */
const timeEstimate = z.number().int().min(0).max(MAX_ESTIMATE_MINUTES);

export const createTaskSchema = z.object({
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
  /** Put the new task between these two tasks; omit both to add at the end. */
  afterId: id.nullable().optional(),
  beforeId: id.nullable().optional(),
});
export const updateTaskSchema = z.object({
  title: z.string().trim().min(1).max(500).optional(),
  description: z.string().max(50_000).optional(),
  statusId: id.optional(),
  priority: z.enum(PRIORITIES).nullable().optional(),
  dueDate: z.iso.date().nullable().optional(),
  timeEstimate: timeEstimate.nullable().optional(),
  assigneeIds: z.array(id).max(50).optional(),
  /** Merged into the existing values; null removes one. */
  customValues: z.record(z.string(), z.unknown()).optional(),
  listId: id.optional(),
  afterId: id.nullable().optional(),
  beforeId: id.nullable().optional(),
});
export const taskListLinkSchema = z.object({ listId: id });

export const createTimeEntrySchema = z.object({
  durationSeconds: z.number().int().min(1).max(35_996_400),
  description: z.string().trim().max(2_000).default(''),
});
export const startTimerSchema = z.object({ description: z.string().trim().max(2_000).default('') });

/** Links between tasks, from this task's point of view. */
export const TASK_LINK_KINDS = ['blocked_by', 'blocking', 'related'] as const;
export type TaskLinkKind = (typeof TASK_LINK_KINDS)[number];
export const createTaskLinkSchema = z.object({ taskId: id, kind: z.enum(TASK_LINK_KINDS) });
export const taskSearchSchema = z.object({
  q: z.string().trim().min(1).max(200),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const createCommentSchema = z.object({ body: z.string().trim().min(1).max(20_000), mentionIds: z.array(id).max(50).default([]) });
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
  type: z.enum(['list', 'board']),
  config: viewConfigSchema.default({ filters: [], sort: null, groupBy: null, showSubtasks: false, showClosed: false }),
});
export const updateViewSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  config: viewConfigSchema.optional(),
});

export const createRoleSchema = z.object({
  name: z.string().trim().min(1).max(40),
  kind: z.enum(['member', 'guest']),
  permissions: z.array(z.enum(ALL_PERMISSIONS as [string, ...string[]])),
});
export const updateRoleSchema = createRoleSchema.partial().omit({ kind: true });

export const guestShareSchema = z.object({
  scopeType: z.enum(['space', 'folder', 'list']),
  scopeId: id,
  canEdit: z.boolean().default(false),
});
export const createInviteSchema = z.object({
  email: z.email(),
  roleId: id,
  shares: z.array(guestShareSchema).max(100).default([]),
});
export const updateMemberSchema = z.object({ roleId: id });
export const putGuestSharesSchema = z.object({ shares: z.array(guestShareSchema).max(100) });

/** A Space's task ID prefix: 2 to 10 letters or digits, starting with a letter. Stored upper case. */
export const taskPrefixSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9]{1,9}$/, 'Use 2 to 10 letters or digits, starting with a letter');
export const putTaskIdsSchema = z.object({
  prefix: taskPrefixSchema,
  /** The number the next task gets. Can only move forward once IDs are in use. */
  startAt: z.number().int().min(1).max(1_000_000_000).optional(),
});

/** "mkt-42" → "MKT-42"; null if it is not a task ID. */
export function normalizeTaskKey(text: string): string | null {
  const m = /^([A-Za-z][A-Za-z0-9]{1,9})-(\d{1,10})$/.exec(text.trim());
  return m ? `${m[1]!.toUpperCase()}-${Number(m[2])}` : null;
}
