import { z } from 'zod';

/**
 * How a task repeats. When a repeating task is finished, the next one is
 * created with the next due date and the rule moves to it.
 * Weekdays: 0 = Sunday … 6 = Saturday (as in JavaScript dates).
 */
export const recurrenceSchema = z.object({
  freq: z.enum(['daily', 'weekly', 'monthly', 'yearly']),
  interval: z.number().int().min(1).max(365).default(1),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  /**
   * Monthly and yearly: the day of the month the task is meant for. Kept on the
   * rule so a task due on the 31st goes back to the 31st after a short month
   * (31 Jan, 28 Feb, 31 Mar), instead of staying on the 28th from then on.
   */
  monthDay: z.number().int().min(1).max(31).optional(),
});
export type Recurrence = z.infer<typeof recurrenceSchema>;

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const parse = (d: string) => new Date(`${d}T00:00:00Z`);
const fmt = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

/** Same day of the month `months` later, or the month's last day when it is shorter. */
function addMonths(d: Date, months: number, day = d.getUTCDate()) {
  const total = d.getUTCMonth() + months;
  const y = d.getUTCFullYear() + Math.floor(total / 12);
  const m = ((total % 12) + 12) % 12;
  return new Date(Date.UTC(y, m, Math.min(day, daysInMonth(y, m))));
}

/** The occurrence after `from` (YYYY-MM-DD). */
export function nextOccurrence(from: string, rule: Recurrence): string {
  const d = parse(from);
  const n = rule.interval ?? 1;
  switch (rule.freq) {
    case 'daily':
      return fmt(addDays(d, n));
    case 'weekly': {
      const days = [...new Set(rule.weekdays?.length ? rule.weekdays : [d.getUTCDay()])].sort();
      // A later chosen day this week, else the first chosen day `n` weeks on.
      const later = days.find((w) => w > d.getUTCDay());
      if (later !== undefined) return fmt(addDays(d, later - d.getUTCDay()));
      const startOfWeek = addDays(d, -d.getUTCDay());
      return fmt(addDays(startOfWeek, 7 * n + days[0]!));
    }
    case 'monthly':
      return fmt(addMonths(d, n, rule.monthDay));
    case 'yearly':
      return fmt(addMonths(d, 12 * n, rule.monthDay));
  }
}

/** The rule with its day of the month pinned to `due`, for monthly and yearly rules that have none yet. */
export function anchorRecurrence(rule: Recurrence, due: string): Recurrence {
  if ((rule.freq !== 'monthly' && rule.freq !== 'yearly') || rule.monthDay) return rule;
  return { ...rule, monthDay: parse(due).getUTCDate() };
}

/**
 * The next due date once a task is finished: the occurrence after its due
 * date (or after `today` when it had none), skipping any that are already
 * past, so finishing late does not create a pile of overdue copies.
 */
export function nextDueDate(due: string | null, rule: Recurrence, today: string): string {
  let next = nextOccurrence(due ?? today, rule);
  for (let i = 0; next <= today && i < 1000; i++) next = nextOccurrence(next, rule);
  return next;
}

/** "Every 2 weeks on Monday, Thursday" */
export function describeRecurrence(rule: Recurrence): string {
  const n = rule.interval ?? 1;
  const unit = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' }[rule.freq];
  const every = n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`;
  if (rule.freq === 'weekly' && rule.weekdays?.length)
    return `${every} on ${[...rule.weekdays].sort().map((w) => WEEKDAY_NAMES[w]).join(', ')}`;
  return every;
}
