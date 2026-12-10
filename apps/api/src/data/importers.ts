import { PRIORITIES, type Priority } from '@drippy/shared';
import { csvObjects } from '../lib/csv.ts';
import { badRequest } from '../lib/errors.ts';

/**
 * Turns another tool's export into plain rows. Everything here is pure: it
 * reads text and returns data, so each format is easy to test.
 */
export interface ImportRow {
  /** The source's id for the task (or the row number), to link subtasks. */
  key: string;
  parentKey: string | null;
  title: string;
  description: string;
  /** Status name in the source, matched to this List's statuses by name. */
  status: string | null;
  /** The source said the task is finished. */
  done: boolean;
  priority: Priority | null;
  dueDate: string | null;
  /** Emails or names, matched to members of the workspace. */
  assignees: string[];
  /** Every column of a CSV row, to fill custom fields whose name matches a column. */
  columns: Record<string, string>;
}

export const IMPORT_FORMATS = ['csv', 'trello', 'asana', 'clickup'] as const;
export type ImportFormat = (typeof IMPORT_FORMATS)[number];
export const MAX_IMPORT_ROWS = 5000;

const pick = (row: Record<string, string>, ...names: string[]) => {
  const lower = new Map(Object.entries(row).map(([k, v]) => [k.toLowerCase(), v]));
  for (const n of names) {
    const v = lower.get(n.toLowerCase());
    if (v !== undefined && v !== '') return v;
  }
  return '';
};

/** YYYY-MM-DD from an ISO date, a date-time, or Unix seconds or milliseconds. */
export function toDate(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  if (/^\d{9,13}$/.test(s)) {
    const n = Number(s);
    return new Date(s.length > 10 ? n : n * 1000).toISOString().slice(0, 10);
  }
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 10);
}

export function toPriority(raw: string): Priority | null {
  const s = raw.trim().toLowerCase();
  if ((PRIORITIES as readonly string[]).includes(s)) return s as Priority;
  const n = { '1': 'urgent', '2': 'high', '3': 'normal', '4': 'low', medium: 'normal' }[s];
  return (n as Priority) ?? null;
}

const splitList = (s: string) =>
  s
    .split(/[,;]/)
    .map((x) => x.trim().replace(/^\[|\]$/g, ''))
    .filter(Boolean);

const DONE_WORDS = /^(done|complete|completed|closed|finished|archived)$/i;

/** Drippy's own CSV (what List export writes), and any CSV with similar column names. */
function fromCsv(text: string): ImportRow[] {
  return csvObjects(text).map((r, i) => {
    const status = pick(r, 'Status', 'Section/Column', 'Section', 'Column', 'List') || null;
    return {
      key: pick(r, 'ID', 'Task ID') || `row-${i + 2}`,
      parentKey: pick(r, 'Parent ID', 'Parent task', 'Parent Task ID', 'Parent') || null,
      title: pick(r, 'Title', 'Name', 'Task Name', 'Task'),
      description: pick(r, 'Description', 'Notes', 'Task Content', 'Content'),
      status,
      done: !!pick(r, 'Completed At', 'Date Closed', 'Date Done') || DONE_WORDS.test(status ?? ''),
      priority: toPriority(pick(r, 'Priority')),
      dueDate: toDate(pick(r, 'Due Date', 'Due date', 'Due')),
      assignees: splitList(pick(r, 'Assignee Emails', 'Assignee Email', 'Assignees', 'Assignee')),
      columns: r,
    };
  });
}

/**
 * A Trello board export (Board menu › Print and export › JSON). Each card
 * becomes a task whose status is its Trello list's name; checklist items
 * become subtasks; archived cards are left out.
 */
function fromTrello(text: string): ImportRow[] {
  let board: {
    cards?: { id: string; name: string; desc?: string; idList: string; due?: string | null; dueComplete?: boolean; closed?: boolean; idMembers?: string[] }[];
    lists?: { id: string; name: string; closed?: boolean }[];
    checklists?: { idCard: string; checkItems?: { id: string; name: string; state?: string }[] }[];
    members?: { id: string; fullName?: string; username?: string }[];
  };
  try {
    board = JSON.parse(text);
  } catch {
    throw badRequest('That is not a Trello JSON export');
  }
  if (!Array.isArray(board.cards) || !Array.isArray(board.lists)) throw badRequest('That is not a Trello JSON export');
  const listName = new Map(board.lists.map((l) => [l.id, l.name]));
  const memberName = new Map((board.members ?? []).map((m) => [m.id, m.fullName || m.username || '']));
  const rows: ImportRow[] = [];
  for (const c of board.cards) {
    if (c.closed) continue;
    rows.push({
      key: c.id,
      parentKey: null,
      title: c.name,
      description: c.desc ?? '',
      status: listName.get(c.idList) ?? null,
      done: !!c.dueComplete,
      priority: null,
      dueDate: c.due ? toDate(c.due) : null,
      assignees: (c.idMembers ?? []).map((id) => memberName.get(id) ?? '').filter(Boolean),
      columns: {},
    });
    for (const cl of (board.checklists ?? []).filter((x) => x.idCard === c.id))
      for (const item of cl.checkItems ?? [])
        rows.push({
          key: item.id,
          parentKey: c.id,
          title: item.name,
          description: '',
          status: null,
          done: item.state === 'complete',
          priority: null,
          dueDate: null,
          assignees: [],
          columns: {},
        });
  }
  return rows;
}

export function parseImport(format: ImportFormat, content: string): ImportRow[] {
  // Asana's and ClickUp's CSV exports use column names the CSV reader knows.
  const rows = format === 'trello' ? fromTrello(content) : fromCsv(content);
  const usable = rows.filter((r) => r.title.trim());
  if (!usable.length) throw badRequest('No tasks found in that file. Check the format and that it has a title or name column.');
  if (usable.length > MAX_IMPORT_ROWS) throw badRequest(`At most ${MAX_IMPORT_ROWS} tasks per import`);
  return usable.map((r) => ({ ...r, title: r.title.trim().slice(0, 500), description: r.description.slice(0, 50_000) }));
}
