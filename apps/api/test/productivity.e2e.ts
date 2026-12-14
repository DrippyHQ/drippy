import { randomUUID } from 'node:crypto';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { startListening } from '../src/lib/realtime.ts';
import { getApp } from './helpers.ts';

let browser: Browser;
let page: Page;
let origin: string;
let stopListening: () => Promise<void>;
let home: string;
let listId: string;
let userId: string;
let errors: string[];

beforeAll(async () => {
  const app = await getApp();
  origin = await app.listen({ host: '127.0.0.1', port: 0 });
  stopListening = await startListening(app.log);
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
});
afterAll(async () => {
  await browser?.close();
  await stopListening?.();
  await (await getApp()).close();
});

async function post(path: string, data: Record<string, unknown>) {
  const result = await page.request.post('/api' + path, { data });
  expect(result.status(), path).toBe(200);
  return result.json();
}
async function get(path: string) {
  const result = await page.request.get('/api' + home + path);
  expect(result.status(), path).toBe(200);
  return result.json();
}
const button = (name: string) => page.getByRole('button', { name, exact: true });
const link = (name: string) => page.getByRole('link', { name, exact: true });
const make = async (title: string, fields: Record<string, unknown> = {}) =>
  (await post(home + '/tasks', { listId, title, assigneeIds: [userId], ...fields })).task.id as string;
const open = async (id: string) => {
  await page.goto(home + '/l/' + listId + '?task=' + id);
  await button('Duplicate').waitFor();
};
const dashboard = async () => {
  await page.goto(home);
  await page.getByRole('heading', { name: 'My Work' }).waitFor();
};

beforeEach(async () => {
  page = await browser.newPage({ baseURL: origin, timezoneId: 'Asia/Kolkata', viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(5000);
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => {
    if (r.status() >= 500) errors.push(r.status() + ' ' + r.url());
  });
  page.on('dialog', async (dialog) => {
    if (dialog.type() === 'confirm' && dialog.message().includes('Trash')) await dialog.accept();
    else {
      errors.push(dialog.message());
      await dialog.dismiss();
    }
  });
  const signup = await post('/auth/signup', { name: 'Test User', email: randomUUID() + '@example.com', password: 'correct horse battery' });
  userId = signup.user.id;
  home = '/w/' + (await post('/workspaces', { name: 'Studio' })).workspace.id;
  const spaceId = (await post(home + '/spaces', { name: 'Client' })).space.id;
  listId = (await post(home + '/lists', { spaceId, name: 'Production' })).list.id;
});
afterEach(async () => {
  await page?.close();
  expect(errors).toEqual([]);
});

it('captures a task with the keyboard and enforces required fields in the selected List', async () => {
  const { field } = await post(home + '/fields', { scopeType: 'list', scopeId: listId, name: 'Client name', type: 'text', required: true });
  await dashboard();
  await page.getByRole('button', { name: /Quick capture/ }).waitFor();
  await page.keyboard.press('c');
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Destination List').selectOption(listId);
  await dialog.getByLabel('Task title').fill('Prepare brief');
  await dialog.getByText('Client name *').waitFor();
  expect(await button('Create task').isDisabled()).toBe(true);
  await dialog.getByPlaceholder('—').fill('Acme');
  await button('Today').click();
  await button('Create task').click();
  await dialog.waitFor({ state: 'detached' });
  await page.getByRole('link', { name: /Prepare brief/ }).waitFor();
  expect(new URL(page.url()).pathname).toBe(home);
  const { tasks } = await get('/lists/' + listId + '/tasks');
  expect(tasks).toHaveLength(1);
  expect(tasks[0]).toMatchObject({ title: 'Prepare brief', assigneeIds: [userId], customValues: { [field.id]: 'Acme' } });
  expect(tasks[0].dueDate).toBe(await page.evaluate(() => new Date().toLocaleDateString('sv-SE')));
});

it('ignores the capture shortcut in a search box and cancels without creating a task', async () => {
  await dashboard();
  const search = page.getByRole('searchbox');
  await search.press('c');
  expect(await search.inputValue()).toBe('c');
  expect(await page.getByRole('dialog').count()).toBe(0);
  await page.getByRole('button', { name: /Quick capture/ }).click();
  await page.getByLabel('Task title').fill('Discard me');
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  expect((await get('/my-work')).tasks).toEqual([]);
});

it('pins once, persists favorites across reloads and records recent visits', async () => {
  await make('Layout');
  await dashboard();
  await button('Focus').click();
  await page.getByRole('heading', { name: /Today's focus/ }).waitFor();
  expect(await page.getByRole('link', { name: /Layout/ }).count()).toBe(1);
  await button('Favorite Layout').click();
  await page.getByRole('button', { name: 'Favorite Layout', pressed: true }).waitFor();
  await page.reload();
  await button('Unpin').click();
  await button('Focus').waitFor();
  await button('Favorites').click();
  await page.getByRole('link', { name: /Layout/ }).click();
  await button('Duplicate').waitFor();
  await expect.poll(async () => (await get('/my-work')).tasks[0].openedAt).toBeTruthy();
  await page.getByTitle('Close (Esc)').click();
  await link('My Work').click();
  await button('Recent').click();
  await page.getByRole('link', { name: /Layout/ }).waitFor();
});

it('copies details with unchecked checklist items and leaves comments and progress on the original', async () => {
  const id = await make('Design', { description: 'Brand refresh', priority: 'high', timeEstimate: 60 });
  await post(home + '/tasks/' + id + '/comments', { body: 'Private draft' });
  await open(id);
  const input = page.getByPlaceholder('Add checklist item');
  await input.fill('Proofread');
  await input.press('Enter');
  await page.getByText('Proofread', { exact: true }).click();
  await page.getByText('Checklist · 1/1').waitFor();
  await button('Duplicate').click();
  await page.getByText('Checklist · 0/1').waitFor();
  const copy = new URL(page.url()).searchParams.get('task');
  expect(copy).not.toBe(id);
  expect(await get('/tasks/' + copy)).toMatchObject({
    comments: [],
    task: {
      title: 'Copy of Design',
      description: 'Brand refresh',
      priority: 'high',
      timeEstimate: 60,
      checklist: [{ text: 'Proofread', done: false }],
    },
  });
  expect(await get('/tasks/' + id)).toMatchObject({
    comments: [{ body: 'Private draft' }],
    task: { checklist: [{ text: 'Proofread', done: true }] },
  });
});

it('sets a local reminder, clears it and handles an overdue reminder through snooze and dismiss', async () => {
  const id = await make('Call client');
  await open(id);
  await page.getByText('Remind me', { exact: true }).click();
  const date = await page.evaluate(() => new Date().getFullYear() + 1 + '-01-10T09:00');
  await page.getByLabel('Reminder time').fill(date);
  await button('Set').click();
  await page.getByText(/Reminder ·/).click();
  expect((await get('/my-work')).tasks[0].remindAt).toBe(date.slice(0, 10) + 'T03:30:00.000Z');
  await button('Clear').click();
  await page.getByText('Remind me', { exact: true }).waitFor();
  const overdue = async () => {
    const r = await page.request.patch('/api' + home + '/tasks/' + id + '/personal', { data: { remindAt: '2000-01-01T00:00:00Z' } });
    expect(r.ok()).toBe(true);
    await dashboard();
    await button('Snooze 1h').waitFor();
  };
  await overdue();
  const start = Date.now();
  await button('Snooze 1h').click();
  await button('Snooze 1h').waitFor({ state: 'hidden' });
  const snoozed = Date.parse((await get('/my-work')).tasks[0].remindAt);
  expect(snoozed).toBeGreaterThanOrEqual(start + 3600000);
  expect(snoozed).toBeLessThanOrEqual(Date.now() + 3600000);
  await overdue();
  await button('Dismiss').click();
  await button('Dismiss').waitFor({ state: 'hidden' });
  expect((await get('/my-work')).tasks[0].remindAt).toBeNull();
});

it('switches the global timer across tasks and stops it after navigation', async () => {
  const first = await make('First');
  const second = await make('Second');
  await dashboard();
  const row = (title: string) => page.locator('.work-row').filter({ hasText: title });
  await row('First').getByTitle('Start timer').click();
  await row('Second').getByTitle('Switch timer to this task').click();
  await row('Second').getByTitle('Stop timer').waitFor();
  expect((await get('/timer')).timer.taskId).toBe(second);
  expect((await get('/tasks/' + first + '/time')).entries[0].running).toBe(false);
  await link('Inbox').click();
  await button('Stop timer').click();
  await button('Stop timer').waitFor({ state: 'hidden' });
  expect((await get('/timer')).timer).toBeNull();
});

it('undoes a deletion immediately and restores a second deletion after a reload', async () => {
  const id = await make('Recoverable');
  await open(id);
  await button('Delete').click();
  await button('Undo').click();
  await expect.poll(async () => (await get('/trash')).tasks.length).toBe(0);
  await open(id);
  await button('Delete').click();
  await button('Undo').waitFor();
  await link('Trash').click();
  await button('Restore').waitFor();
  await page.reload();
  await button('Restore').click();
  await page.getByText('Trash is empty.').waitFor();
  expect((await get('/tasks/' + id)).task.title).toBe('Recoverable');
});

it('restores both roots from the List bulk action', async () => {
  await make('Logo');
  await make('Poster');
  await page.goto(home + '/l/' + listId);
  await page.getByLabel('Select Logo').check();
  await page.getByLabel('Select Poster').check();
  await button('Delete').click();
  await button('Undo').waitFor();
  expect((await get('/trash')).tasks).toHaveLength(2);
  await button('Undo').click();
  await expect.poll(async () => (await get('/lists/' + listId + '/tasks')).tasks.length).toBe(2);
});

it('keeps long titles and capture controls within a phone viewport', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await make('Extended'.repeat(50));
  await dashboard();
  await button('Focus').waitFor();
  expect(await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await button('Open menu').click();
  await page.getByRole('button', { name: /Quick capture/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await dialog.getByLabel('Task title').fill('Mobile capture');
  await button('Create task').click();
  await page.getByRole('link', { name: /Mobile capture/ }).waitFor();
});

it('balances dashboard counts and estimates across focused, blocked and unassigned work', async () => {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const blocker = await make('Waiting for client', { assigneeIds: [], dueDate: today, timeEstimate: 300 });
  const id = await make('Review assets', { dueDate: today, timeEstimate: 75 });
  await post(home + '/tasks/' + id + '/dependencies', { dependsOnId: blocker });
  await make('Write copy', { dueDate: today, timeEstimate: 30 });
  await make('Overdue report', { dueDate: '2001-01-01' });
  await make('Upcoming launch', { dueDate: '2099-01-01' });
  await make('Backlog');
  await dashboard();
  const stats = page.locator('.work-stats strong');
  expect(await stats.allTextContents()).toEqual(['5', '1', '2', '1h 45m']);
  const groups = [
    ['Overdue', 'Overdue report'],
    ['Today', 'Write copy'],
    ['Upcoming', 'Upcoming launch'],
    ['Waiting on others', 'Review assets'],
    ['No due date', 'Backlog'],
  ] as const;
  for (const [label, title] of groups) {
    const section = page.locator('section').filter({ has: page.getByRole('heading', { name: label + ' 1', exact: true }) });
    expect(await section.getByRole('link').innerText()).toContain(title);
  }
  await page.locator('.work-row').filter({ hasText: 'Write copy' }).getByRole('button', { name: 'Focus' }).click();
  await button('Unpin').waitFor();
  expect(await stats.allTextContents()).toEqual(['5', '1', '2', '1h 45m']);
  expect(await page.locator('.work-row').count()).toBe(5);
});
