import { z } from 'zod';
/**
 * Drips are per-Space feature toggles. In v1 a Drip is configuration only:
 * it switches parts of the UI and API on or off for one Space.
 */
export interface DripDef {
  key: string;
  name: string;
  description: string;
  defaultEnabled: boolean;
}

export const DRIPS = [
  {
    key: 'priority',
    name: 'Priority',
    description: 'Mark tasks urgent, high, normal or low.',
    defaultEnabled: true,
  },
  {
    key: 'due_dates',
    name: 'Due dates',
    description: 'Give tasks a due date.',
    defaultEnabled: true,
  },
  {
    key: 'subtasks',
    name: 'Subtasks',
    description: 'Break tasks into smaller tasks.',
    defaultEnabled: true,
  },
  {
    key: 'tags',
    name: 'Tags',
    description: 'Label tasks with tags shared across the Space, and filter by them.',
    defaultEnabled: true,
  },
  {
    key: 'dependencies',
    name: 'Dependencies',
    description: 'Link tasks: blocked by, blocking, related. A task cannot be finished while a task blocking it is open.',
    defaultEnabled: true,
  },
  {
    key: 'time_estimates',
    name: 'Time estimates',
    description: 'Estimate how long tasks will take. Parents show their subtasks’ total.',
    defaultEnabled: true,
  },
  {
    key: 'time_tracking',
    name: 'Time tracking',
    description: 'Track actual time spent on tasks with timers and manual work logs.',
    defaultEnabled: true,
  },
  {
    key: 'custom_fields',
    name: 'Custom fields',
    description: 'Add your own fields to tasks.',
    defaultEnabled: true,
  },
  {
    key: 'multi_list',
    name: 'Tasks in several Lists',
    description: 'Let one task appear in more than one List.',
    defaultEnabled: false,
  },
  {
    key: 'task_ids',
    name: 'Task IDs',
    description: 'Give every task a short ID like MKT-42. Set a prefix below to turn it on.',
    defaultEnabled: false,
  },
  {
    key: 'client_guests',
    name: 'Client guests',
    description: 'Allow Lists in this Space to be shared with client guests.',
    defaultEnabled: true,
  },
] as const satisfies readonly DripDef[];

export type DripKey = (typeof DRIPS)[number]['key'];
export const DRIP_KEYS = DRIPS.map((d) => d.key) as DripKey[];

/** Drips with settings, and the shape of those settings. */
export const DRIP_SETTINGS = {
  dependencies: z.object({
    /** Moving a blocking task's due date moves its waiting tasks' due dates by the same days. */
    reschedule: z.boolean().default(false),
  }),
} as const;
export type DripSettings = { [K in keyof typeof DRIP_SETTINGS]: z.infer<(typeof DRIP_SETTINGS)[K]> };

/** Stored Drip settings, with defaults filled in. */
export function resolveDripSettings(rows: { key: string; config: unknown }[]): DripSettings {
  const out = {} as Record<string, unknown>;
  for (const [key, schema] of Object.entries(DRIP_SETTINGS)) {
    const parsed = schema.safeParse(rows.find((r) => r.key === key)?.config ?? {});
    out[key] = parsed.success ? parsed.data : schema.parse({});
  }
  return out as DripSettings;
}

export function resolveDrips(rows: { key: string; enabled: boolean }[]): Record<DripKey, boolean> {
  const out = {} as Record<DripKey, boolean>;
  for (const d of DRIPS) out[d.key] = d.defaultEnabled;
  for (const r of rows) if (r.key in out) out[r.key as DripKey] = r.enabled;
  return out;
}
