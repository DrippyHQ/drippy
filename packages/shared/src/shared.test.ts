import { describe, it, expect } from 'vitest';
import { isFilled, missingRequired, validateFieldValue } from './fields.ts';
import { putStatusesSchema, viewConfigSchema, createViewSchema, taskPrefixSchema, normalizeTaskKey, createTaskLinkSchema, taskSearchSchema } from './schemas.ts';
import { DRIPS, resolveDripSettings, resolveDrips } from './drips.ts';
import { MAX_ESTIMATE_MINUTES, formatDuration, parseDuration, subtaskEstimateTotals } from './duration.ts';
import { containsMention } from './mentions.ts';

const S = '0190a0b0-0000-7000-8000-000000000001';
const st = (name: string, category: string) => ({ name, color: '#888888', category });
const statusSet = (...statuses: ReturnType<typeof st>[]) => putStatusesSchema.safeParse({ scopeType: 'space', scopeId: S, statuses });

describe('status sets', () => {
  it('accepts a set with exactly one Closed status that is not first', () => {
    expect(statusSet(st('To do', 'todo'), st('Closed', 'closed')).success).toBe(true);
    expect(statusSet(st('To do', 'todo'), st('Closed', 'closed'), st('Done', 'done')).success).toBe(true);
  });
  it('refuses a set with no Closed status', () => {
    const r = statusSet(st('To do', 'todo'), st('Done', 'done'));
    expect(r.success).toBe(false);
    expect(r.error!.issues[0]!.message).toMatch(/exactly one Closed/);
  });
  it('refuses two Closed statuses', () => {
    expect(statusSet(st('To do', 'todo'), st('Closed', 'closed'), st('Gone', 'closed')).success).toBe(false);
  });
  it('refuses Closed as the first status, since new tasks take the first open one', () => {
    const r = statusSet(st('Closed', 'closed'), st('To do', 'todo'));
    expect(r.success).toBe(false);
    expect(r.error!.issues[0]!.message).toMatch(/first status/);
  });
  it('refuses a set with only one status, and more than 30', () => {
    expect(statusSet(st('Closed', 'closed')).success).toBe(false);
    const many = Array.from({ length: 30 }, (_, i) => st(`S${i}`, 'todo'));
    expect(statusSet(...many, st('Closed', 'closed')).success).toBe(false);
  });
  it('refuses unknown categories and bad colours', () => {
    expect(statusSet(st('To do', 'later'), st('Closed', 'closed')).success).toBe(false);
    expect(statusSet({ name: 'To do', color: 'red', category: 'todo' }, st('Closed', 'closed')).success).toBe(false);
  });
});

describe('view config', () => {
  it('fills defaults, including showClosed, for configs saved before it existed', () => {
    const old = viewConfigSchema.parse({ filters: [], sort: null, groupBy: null, showSubtasks: true });
    expect(old.showClosed).toBe(false);
    expect(old.showSubtasks).toBe(true);
    expect(viewConfigSchema.parse({})).toEqual({ filters: [], sort: null, groupBy: null, showSubtasks: false, showClosed: false });
  });
  it('gives a new view a full default config', () => {
    const v = createViewSchema.parse({ listId: S, name: 'Mine', type: 'list' });
    expect(v.config.showClosed).toBe(false);
  });
  it('refuses unknown filter ops and too many filters', () => {
    expect(viewConfigSchema.safeParse({ filters: [{ field: 'status', op: 'like' }] }).success).toBe(false);
    const filters = Array.from({ length: 21 }, () => ({ field: 'status', op: 'empty' }));
    expect(viewConfigSchema.safeParse({ filters }).success).toBe(false);
  });
});

describe('custom field values', () => {
  const opts = { options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] };
  it('turns null, undefined and empty strings into null for every type', () => {
    for (const type of ['text', 'number', 'date', 'dropdown', 'labels', 'person', 'checkbox', 'url'] as const) {
      expect(validateFieldValue(type, opts, null)).toBeNull();
      expect(validateFieldValue(type, opts, '')).toBeNull();
      expect(validateFieldValue(type, opts, undefined)).toBeNull();
    }
  });
  it('accepts only finite numbers', () => {
    expect(validateFieldValue('number', {}, 0)).toBe(0);
    expect(validateFieldValue('number', {}, -2.5)).toBe(-2.5);
    expect(() => validateFieldValue('number', {}, '5')).toThrow();
    expect(() => validateFieldValue('number', {}, Infinity)).toThrow();
  });
  it('accepts dates and datetimes but not other strings', () => {
    expect(validateFieldValue('date', {}, '2026-12-14')).toBe('2026-12-14');
    expect(validateFieldValue('date', {}, '2026-12-14T10:00:00Z')).toBe('2026-12-14T10:00:00Z');
    expect(() => validateFieldValue('date', {}, '14/12/2026')).toThrow();
  });
  it('accepts http(s) URLs only', () => {
    expect(validateFieldValue('url', {}, 'https://drippy.dev')).toBe('https://drippy.dev');
    expect(() => validateFieldValue('url', {}, 'javascript:alert(1)')).toThrow();
    expect(() => validateFieldValue('url', {}, 'ftp://x.y')).toThrow();
  });
  it('checks dropdown and labels against the field options, and de-duplicates labels', () => {
    expect(validateFieldValue('dropdown', opts, 'a')).toBe('a');
    expect(() => validateFieldValue('dropdown', opts, 'z')).toThrow();
    expect(validateFieldValue('labels', opts, ['a', 'b', 'a'])).toEqual(['a', 'b']);
    expect(() => validateFieldValue('labels', opts, ['a', 'z'])).toThrow();
  });
  it('accepts only booleans for checkboxes and uuids for people', () => {
    expect(validateFieldValue('checkbox', {}, false)).toBe(false);
    expect(() => validateFieldValue('checkbox', {}, 'yes')).toThrow();
    expect(validateFieldValue('person', {}, [S])).toEqual([S]);
    expect(() => validateFieldValue('person', {}, ['bob'])).toThrow();
  });
  it('limits text length', () => {
    expect(() => validateFieldValue('text', {}, 'x'.repeat(5001))).toThrow();
  });
});

describe('Drips', () => {
  it('uses each Drip’s default when nothing is stored', () => {
    const d = resolveDrips([]);
    for (const drip of DRIPS) expect(d[drip.key]).toBe(drip.defaultEnabled);
  });
  it('lets stored rows override defaults and ignores unknown keys', () => {
    const d = resolveDrips([
      { key: 'priority', enabled: false },
      { key: 'no_such_drip', enabled: true },
    ]);
    expect(d.priority).toBe(false);
    expect('no_such_drip' in d).toBe(false);
  });
});

describe('required fields', () => {
  it('counts empty strings, empty lists and missing values as not filled', () => {
    expect(isFilled('text', '')).toBe(false);
    expect(isFilled('text', 'x')).toBe(true);
    expect(isFilled('labels', [])).toBe(false);
    expect(isFilled('person', ['u'])).toBe(true);
    expect(isFilled('number', undefined)).toBe(false);
    expect(isFilled('number', 0)).toBe(true);
  });
  it('needs a required checkbox to be ticked', () => {
    expect(isFilled('checkbox', false)).toBe(false);
    expect(isFilled('checkbox', true)).toBe(true);
  });
  it('lists the missing required fields in order, ignoring optional ones', () => {
    const fields = [
      { id: 'a', type: 'text', required: true },
      { id: 'b', type: 'number', required: false },
      { id: 'c', type: 'checkbox', required: true },
      { id: 'd', type: 'dropdown', required: true },
    ];
    expect(missingRequired(fields, {}).map((f) => f.id)).toEqual(['a', 'c', 'd']);
    expect(missingRequired(fields, { a: 'x', c: false, d: 'opt' }).map((f) => f.id)).toEqual(['c']);
    expect(missingRequired(fields, { a: 'x', c: true, d: 'opt' })).toEqual([]);
  });
});

describe('durations', () => {
  it('reads common ways of writing a duration', () => {
    const cases: [string, number][] = [
      ['2h', 120],
      ['2h 30m', 150],
      ['2h30m', 150],
      ['2H 30M', 150],
      ['90m', 90],
      ['45 min', 45],
      ['1 hour 15 minutes', 75],
      ['1.5h', 90],
      ['1.5', 90],
      ['3', 180],
      ['0', 0],
      ['0.25h', 15],
      ['  2h  ', 120],
    ];
    for (const [text, minutes] of cases) expect(parseDuration(text), text).toBe(minutes);
  });
  it('returns null for an empty value', () => {
    expect(parseDuration('')).toBeNull();
    expect(parseDuration('   ')).toBeNull();
  });
  it('rounds to whole minutes', () => {
    expect(parseDuration('0.01h')).toBe(1);
    expect(parseDuration('1.4m')).toBe(1);
  });
  it('refuses text it cannot read, unknown units, repeated units and negatives', () => {
    for (const bad of ['soon', '2 days', '2d', '2h 3h', '-1h', '-2', 'h', '2h tomorrow', '1,5h', '2h-30m']) {
      expect(() => parseDuration(bad), bad).toThrow();
    }
  });
  it('refuses more than 9,999 hours, and accepts exactly that', () => {
    expect(parseDuration('9999h')).toBe(MAX_ESTIMATE_MINUTES);
    expect(() => parseDuration('10000h')).toThrow(/9,999/);
  });
  it('formats minutes back to text that parses to the same value', () => {
    expect(formatDuration(150)).toBe('2h 30m');
    expect(formatDuration(120)).toBe('2h');
    expect(formatDuration(45)).toBe('45m');
    expect(formatDuration(0)).toBe('0m');
    expect(formatDuration(null)).toBe('');
    for (const n of [0, 1, 59, 60, 61, 150, 6000]) expect(parseDuration(formatDuration(n))).toBe(n);
  });
});

describe('mentions', () => {
  it('matches a full @name without matching a longer name prefix', () => {
    expect(containsMention('Please review this, @Ann.', 'Ann')).toBe(true);
    expect(containsMention('Thanks @Ann-Marie', 'Ann-Marie')).toBe(true);
    expect(containsMention('Please ask @Anna', 'Ann')).toBe(false);
    expect(containsMention('Please ask @Ann_Lee', 'Ann')).toBe(false);
    expect(containsMention('Please ask @ann!', 'Ann')).toBe(true);
  });
});

describe('subtask estimate totals', () => {
  const t = (id: string, parentTaskId: string | null, timeEstimate: number | null) => ({ id, parentTaskId, timeEstimate });
  it('adds up everything below a task, at any depth, but not the task itself', () => {
    const totals = subtaskEstimateTotals([t('p', null, 60), t('a', 'p', 30), t('b', 'p', null), t('a1', 'a', 15), t('lone', null, 10)]);
    expect(totals.get('p')).toBe(45);
    expect(totals.get('a')).toBe(15);
    expect(totals.has('lone')).toBe(false);
    expect(totals.has('a1')).toBe(false);
  });
  it('gives 0 when subtasks have no estimates', () => {
    expect(subtaskEstimateTotals([t('p', null, 60), t('c', 'p', null)]).get('p')).toBe(0);
  });
  it('survives a parent loop in bad data', () => {
    // Loops never come from the API; this only checks it finishes with sane numbers.
    const totals = subtaskEstimateTotals([t('x', 'y', 10), t('y', 'x', 20)]);
    for (const v of totals.values()) expect(v).toBeGreaterThanOrEqual(0);
    expect(totals.size).toBe(2);
  });
});

describe('task ID formats', () => {
  it('accepts 2 to 10 letters or digits starting with a letter, and upper-cases them', () => {
    expect(taskPrefixSchema.parse('mkt')).toBe('MKT');
    expect(taskPrefixSchema.parse(' Q4 ')).toBe('Q4');
    expect(taskPrefixSchema.parse('ABCDEFGHIJ')).toBe('ABCDEFGHIJ');
  });
  it('refuses prefixes that are too short or long, start with a digit, or have symbols', () => {
    for (const bad of ['M', 'ABCDEFGHIJK', '4Q', 'MK-T', 'MK T', 'MKT_', '', 'ÄBC']) {
      expect(taskPrefixSchema.safeParse(bad).success, bad).toBe(false);
    }
  });
  it('reads task IDs in any case, drops leading zeros, and refuses other text', () => {
    expect(normalizeTaskKey('mkt-42')).toBe('MKT-42');
    expect(normalizeTaskKey(' MKT-007 ')).toBe('MKT-7');
    for (const bad of ['MKT42', 'MKT-', '-42', 'MKT-4a', '42-MKT', 'M-1', 'MKT-12345678901']) expect(normalizeTaskKey(bad), bad).toBeNull();
  });
  it('has a Task IDs Drip that is off by default', () => {
    expect(resolveDrips([]).task_ids).toBe(false);
  });
});

describe('Drip settings', () => {
  it('fills defaults when nothing is stored, or what is stored is broken', () => {
    expect(resolveDripSettings([]).dependencies).toEqual({ reschedule: false });
    expect(resolveDripSettings([{ key: 'dependencies', config: { reschedule: 'yes' } }]).dependencies).toEqual({ reschedule: false });
    expect(resolveDripSettings([{ key: 'dependencies', config: null }]).dependencies).toEqual({ reschedule: false });
  });
  it('reads stored settings', () => {
    expect(resolveDripSettings([{ key: 'dependencies', config: { reschedule: true } }]).dependencies.reschedule).toBe(true);
  });
  it('has a Dependencies Drip that is on by default', () => {
    expect(resolveDrips([]).dependencies).toBe(true);
  });
});

describe('task link requests', () => {
  const T = '0190a0b0-0000-7000-8000-000000000002';
  it('accepts the three kinds and refuses others', () => {
    for (const kind of ['blocked_by', 'blocking', 'related']) expect(createTaskLinkSchema.safeParse({ taskId: T, kind }).success, kind).toBe(true);
    expect(createTaskLinkSchema.safeParse({ taskId: T, kind: 'blocks' }).success).toBe(false);
    expect(createTaskLinkSchema.safeParse({ taskId: 'nope', kind: 'related' }).success).toBe(false);
  });
  it('needs a search query and caps the limit', () => {
    expect(taskSearchSchema.safeParse({ q: '  ' }).success).toBe(false);
    expect(taskSearchSchema.parse({ q: 'x' }).limit).toBe(20);
    expect(taskSearchSchema.parse({ q: 'x', limit: '5' }).limit).toBe(5);
    expect(taskSearchSchema.safeParse({ q: 'x', limit: 500 }).success).toBe(false);
  });
});
