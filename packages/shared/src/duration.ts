/** Time estimates are stored as whole minutes. */
export const MAX_ESTIMATE_MINUTES = 9999 * 60;

const UNIT_MINUTES: Record<string, number> = {
  h: 60,
  hr: 60,
  hrs: 60,
  hour: 60,
  hours: 60,
  m: 1,
  min: 1,
  mins: 1,
  minute: 1,
  minutes: 1,
};

/**
 * Reads what people type for a duration: "2h 30m", "2h30m", "1.5h", "90m",
 * "45 min", or a bare number, which means hours ("1.5" is 90 minutes).
 * Returns whole minutes, null for an empty string, or throws on anything else.
 */
export function parseDuration(input: string): number | null {
  const text = input.trim().toLowerCase();
  if (!text) return null;
  if (/^\d+(\.\d+)?$/.test(text)) return checked(Number(text) * 60);
  const part = /(\d+(?:\.\d+)?)\s*([a-z]+)/g;
  let total = 0;
  let consumed = '';
  const seen = new Set<number>();
  for (const m of text.matchAll(part)) {
    const unit = UNIT_MINUTES[m[2]!];
    if (unit === undefined) throw new Error(`Unknown unit "${m[2]}"`);
    // "2h 3h" is a typo, not five hours.
    if (seen.has(unit)) throw new Error('Each unit can appear once');
    seen.add(unit);
    total += Number(m[1]) * unit;
    consumed += m[0];
  }
  if (!seen.size || consumed.replace(/\s/g, '') !== text.replace(/\s/g, '')) throw new Error(`Can't read "${input.trim()}" as a duration`);
  return checked(total);
}

function checked(minutes: number) {
  const rounded = Math.round(minutes);
  if (rounded > MAX_ESTIMATE_MINUTES) throw new Error('That is more than 9,999 hours');
  return rounded;
}

/** 150 → "2h 30m", 45 → "45m", 120 → "2h", 0 → "0m". */
export function formatDuration(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined) return '';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/**
 * For each task, the total estimate of everything below it (subtasks at any
 * depth), not counting its own. Tasks with nothing below them are left out.
 */
export function subtaskEstimateTotals(tasks: { id: string; parentTaskId: string | null; timeEstimate?: number | null }[]): Map<string, number> {
  const children = new Map<string, string[]>();
  const own = new Map<string, number>();
  for (const t of tasks) {
    own.set(t.id, t.timeEstimate ?? 0);
    if (t.parentTaskId) children.set(t.parentTaskId, [...(children.get(t.parentTaskId) ?? []), t.id]);
  }
  const totals = new Map<string, number>();
  const below = (id: string, path: Set<string>): number => {
    const known = totals.get(id);
    if (known !== undefined) return known;
    let sum = 0;
    for (const c of children.get(id) ?? []) {
      if (path.has(c)) continue; // a loop in bad data
      sum += (own.get(c) ?? 0) + below(c, new Set(path).add(c));
    }
    if (children.has(id)) totals.set(id, sum);
    return sum;
  };
  for (const id of children.keys()) below(id, new Set([id]));
  return totals;
}
