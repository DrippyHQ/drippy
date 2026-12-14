import { describe, it, expect } from 'vitest';
import { isFilled, missingRequired, validateFieldValue } from './fields.ts';
import { putStatusesSchema, viewConfigSchema, createViewSchema } from './schemas.ts';
import { DRIPS, resolveDrips } from './drips.ts';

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
