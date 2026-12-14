import { expect, it } from 'vitest';
import { group, localDay } from './work.ts';

it('groups unblocked tasks by local calendar date and separates blockers', () => {
  const today = localDay(new Date(2026, 11, 14, 0, 1));
  expect(today).toBe('2026-12-14');
  const section = (dueDate: string | null, blocked = false) => group({ dueDate, blocked }, today);
  expect(section(null)).toBe('No due date');
  expect(section('2026-12-13')).toBe('Overdue');
  expect(section(today)).toBe('Today');
  expect(section('2026-12-15')).toBe('Upcoming');
  expect(section(today, true)).toBe('Waiting on others');
});

it.each([
  [new Date(2024, 1, 29, 0, 0), '2024-02-29'],
  [new Date(2026, 11, 31, 23, 59, 59), '2026-12-31'],
  [new Date(2027, 0, 1, 0, 0), '2027-01-01'],
] as const)('uses the browser calendar day at %s', (date, expected) => {
  const before = date.getTime();
  expect(localDay(date)).toBe(expected);
  expect(date.getTime()).toBe(before);
});

it.each([null, '2025-12-31', '2026-01-01', '2026-01-02'])('keeps blocked tasks with deadline %s in a single group', (dueDate) => {
  expect(group({ blocked: true, dueDate }, '2026-01-01')).toBe('Waiting on others');
});

it('groups across year and leap-day boundaries', () => {
  expect(group({ blocked: false, dueDate: '2027-01-01' }, '2026-12-31')).toBe('Upcoming');
  expect(group({ blocked: false, dueDate: '2024-02-29' }, '2024-03-01')).toBe('Overdue');
});
