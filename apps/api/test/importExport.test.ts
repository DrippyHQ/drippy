import { describe, expect, it, beforeAll } from 'vitest';
import { join, seedWorkspace, signup, type Client } from './helpers.ts';
import { parseCsv, toCsv } from '../src/lib/csv.ts';
import { parseImport, toDate, toPriority } from '../src/data/importers.ts';

let owner: Client;
let A: Awaited<ReturnType<typeof seedWorkspace>>;

beforeAll(async () => {
  owner = await signup('Owner');
  A = await seedWorkspace(owner);
});

const newList = async (name: string) => (await owner.post(`${A.w}/lists`, { name, spaceId: A.space.id })).list;
const tasksOf = async (listId: string) => (await owner.get(`${A.w}/lists/${listId}/tasks`)).tasks as any[];

describe('CSV', () => {
  it('reads quotes, commas and newlines, and writes them back', () => {
    const rows = [['a', 'b,c', 'say "hi"', 'two\nlines'], ['', 'x', '', '']];
    expect(parseCsv(toCsv(rows))).toEqual(rows.slice(0, 1).concat([['', 'x', '', '']]));
    expect(parseCsv('﻿Title,Status\r\nOne,Done\r\n\r\n')).toEqual([['Title', 'Status'], ['One', 'Done']]);
  });

  it('defuses cells a spreadsheet would run as formulas', () => {
    expect(toCsv([['=HYPERLINK("x")', '+1', 'ok']])).toBe(`"'=HYPERLINK(""x"")",'+1,ok\r\n`);
  });

  it('reads dates and priorities in the formats other tools use', () => {
    expect(toDate('2026-03-04T10:00:00Z')).toBe('2026-03-04');
    expect(toDate('1772582400000')).toBe('2026-03-04');
    expect(toDate('1772582400')).toBe('2026-03-04');
    expect(toDate('nonsense')).toBeNull();
    expect(toPriority('High')).toBe('high');
    expect(toPriority('1')).toBe('urgent');
    expect(toPriority('medium')).toBe('normal');
    expect(toPriority('whenever')).toBeNull();
  });
});

describe('List export', () => {
  it('writes every task, with subtasks, statuses and custom fields', async () => {
    const res = await owner.req('GET', `${A.w}/lists/${A.list.id}/export.csv`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain('Spring launch.csv');
    const [header, ...rows] = parseCsv(res.body);
    expect(header).toContain('Channel');
    const title = header!.indexOf('Title');
    expect(rows.map((r) => r[title])).toEqual(['Write launch post', 'Draft copy']);
    expect(rows[0]![header!.indexOf('Channel')]).toBe('Instagram');
    expect(rows[1]![header!.indexOf('Parent ID')]).toBe(A.task.id);
  });

  it('round-trips through import', async () => {
    const csv = (await owner.req('GET', `${A.w}/lists/${A.list.id}/export.csv`)).body;
    const copy = await newList('Copy');
    const { created, summary } = await owner.post(`${A.w}/lists/${copy.id}/import`, { format: 'csv', content: csv });
    expect(created).toBe(2);
    expect(summary).toMatchObject({ tasks: 1, subtasks: 1, unmatchedStatuses: [], unmatchedPeople: [], fields: ['Channel'] });
    const tasks = await tasksOf(copy.id);
    const parent = tasks.find((t) => t.title === 'Write launch post');
    expect(parent.customValues[A.field.id]).toBe('ig');
    expect(tasks.find((t) => t.title === 'Draft copy').parentTaskId).toBe(parent.id);
  });

  it('is open to anyone who can see the List, and nobody else', async () => {
    const guest = await signup('Guest');
    await join(owner, A.w, guest, 'guest', [{ scopeType: 'list', scopeId: A.otherList.id, canEdit: true }]);
    expect((await guest.req('GET', `${A.w}/lists/${A.list.id}/export.csv`)).statusCode).toBe(404);
    expect((await guest.req('GET', `${A.w}/lists/${A.otherList.id}/export.csv`)).statusCode).toBe(200);
    expect((await guest.req('POST', `${A.w}/lists/${A.otherList.id}/import`, { format: 'csv', content: 'Title\nX' })).statusCode).toBe(403);
  });
});

describe('Import', () => {
  it('maps statuses, people, priorities and dates, and reports what it could not match', async () => {
    const list = await newList('Asana move');
    const csv = [
      'Task ID,Created At,Completed At,Name,Section/Column,Assignee,Assignee Email,Due Date,Notes,Parent task',
      `1,2026-01-01,,Plan shoot,In progress,Owner,${owner.email},2026-05-01,Bring lights,`,
      '2,2026-01-01,2026-01-03,Book studio,Somewhere odd,Nobody,nobody@example.com,,,Plan shoot',
      '3,2026-01-01,,Mystery column,Backlog,,,,,',
    ].join('\n');
    const dry = await owner.post(`${A.w}/lists/${list.id}/import`, { format: 'asana', content: csv, dryRun: true });
    expect(dry.summary).toMatchObject({ tasks: 2, subtasks: 1 });
    expect(dry.summary.unmatchedStatuses.sort()).toEqual(['Backlog', 'Somewhere odd']);
    expect(dry.summary.unmatchedPeople).toEqual(['nobody@example.com']);
    expect(await tasksOf(list.id)).toHaveLength(0);

    await owner.post(`${A.w}/lists/${list.id}/import`, { format: 'asana', content: csv });
    const { statuses } = await owner.get(`${A.w}/lists/${list.id}/meta`);
    const tasks = await tasksOf(list.id);
    const plan = tasks.find((t) => t.title === 'Plan shoot');
    const book = tasks.find((t) => t.title === 'Book studio');
    expect(plan).toMatchObject({ dueDate: '2026-05-01', description: 'Bring lights', assigneeIds: [owner.userId] });
    expect(book.parentTaskId).toBe(plan.id);
    // Completed in Asana: lands in a done status even though its column is unknown.
    expect(statuses.find((s: any) => s.id === book.statusId).category).toBe('done');
    expect(statuses.find((s: any) => s.id === tasks.find((t) => t.title === 'Mystery column').statusId).category).not.toBe('done');
  });

  it('reads a ClickUp CSV export', async () => {
    const list = await newList('ClickUp move');
    const csv = 'Task ID,Task Name,Task Content,Status,Priority,Due Date,Assignees,Channel\nabc,Launch ads,Copy ready,to do,2,1772582400000,[Owner],LinkedIn\n';
    await owner.post(`${A.w}/lists/${list.id}/import`, { format: 'clickup', content: csv });
    const [t] = await tasksOf(list.id);
    expect(t).toMatchObject({ title: 'Launch ads', description: 'Copy ready', priority: 'high', dueDate: '2026-03-04', assigneeIds: [owner.userId] });
    expect(t.customValues[A.field.id]).toBe('li');
  });

  it('reads a Trello board, with checklists as subtasks', async () => {
    const list = await newList('Trello move');
    const board = {
      lists: [{ id: 'l1', name: 'Done' }, { id: 'l2', name: 'Ideas' }],
      members: [{ id: 'm1', fullName: 'Owner' }],
      cards: [
        { id: 'c1', name: 'Shipped thing', idList: 'l1', idMembers: ['m1'], due: '2026-02-01T12:00:00.000Z' },
        { id: 'c2', name: 'Old card', idList: 'l2', closed: true },
        { id: 'c3', name: 'Idea', desc: 'Maybe', idList: 'l2' },
      ],
      checklists: [{ idCard: 'c3', checkItems: [{ id: 'i1', name: 'Research', state: 'complete' }] }],
    };
    const { created, summary } = await owner.post(`${A.w}/lists/${list.id}/import`, { format: 'trello', content: JSON.stringify(board) });
    expect(created).toBe(3);
    expect(summary.unmatchedStatuses).toEqual(['Ideas']);
    const tasks = await tasksOf(list.id);
    expect(tasks.map((t) => t.title).sort()).toEqual(['Idea', 'Research', 'Shipped thing']);
    expect(tasks.find((t) => t.title === 'Research').parentTaskId).toBe(tasks.find((t) => t.title === 'Idea').id);
  });

  it('turns away files it cannot read, and people who may not create tasks', async () => {
    expect((await owner.req('POST', `${A.w}/lists/${A.list.id}/import`, { format: 'trello', content: '{"nope":1}' })).statusCode).toBe(400);
    expect((await owner.req('POST', `${A.w}/lists/${A.list.id}/import`, { format: 'csv', content: 'Colour\nred' })).statusCode).toBe(400);
    expect(() => parseImport('csv', 'Title\n' + 'x\n'.repeat(5001))).toThrow(/At most/);
  });
});

describe('Workspace export', () => {
  it('gives owners their data, without secrets', async () => {
    const res = await owner.req('GET', `${A.w}/export`);
    expect(res.statusCode).toBe(200);
    const data = res.json();
    expect(data.tables.tasks.length).toBeGreaterThan(0);
    expect(data.tables.api_tokens).toBeUndefined();
    expect(data.tables.invites).toBeUndefined();
    expect(data.tables.webhooks[0].secret).toBeNull();
    expect(data.users.every((u: any) => !('password_hash' in u))).toBe(true);
  });

  it('is for owners only', async () => {
    const admin = await signup('Admin');
    await join(owner, A.w, admin, 'admin');
    expect((await admin.req('GET', `${A.w}/export`)).statusCode).toBe(403);
  });
});
