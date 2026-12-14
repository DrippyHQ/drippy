/**
 * Tenant isolation: one workspace must never read or change another's data.
 *
 * Bob owns his own workspace (so he has every permission there) and tries to
 * reach Alice's objects in two ways:
 *   1. through Alice's workspace URL, where he is not a member;
 *   2. through his own workspace URL, passing Alice's object ids.
 * Every attempt must fail with 404, and Alice's data must be unchanged.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { getTableConfig } from 'drizzle-orm/pg-core';
import * as schema from '../src/db/schema.ts';
import { signup, seedWorkspace, type Client } from './helpers.ts';

let alice: Client;
let bob: Client;
let A: Awaited<ReturnType<typeof seedWorkspace>>;
let B: Awaited<ReturnType<typeof seedWorkspace>>;

beforeAll(async () => {
  alice = await signup('Alice');
  bob = await signup('Bob');
  A = await seedWorkspace(alice, 'Alice agency');
  B = await seedWorkspace(bob, 'Bob agency');
  await alice.post(`${A.w}/tasks/${A.task.id}/dependencies`, { dependsOnId: A.hiddenTask.id });
});

/** Every route, filled in with Alice's ids. `w` is the workspace prefix to use. */
function attacks(w: string) {
  return [
    ['GET', `${w}`],
    ['PATCH', `${w}`, { name: 'pwned' }],
    ['GET', `${w}/tree`],
    ['PATCH', `${w}/spaces/${A.space.id}`, { name: 'pwned' }],
    ['DELETE', `${w}/spaces/${A.space.id}`],
    ['POST', `${w}/folders`, { name: 'x', spaceId: A.space.id }],
    ['PATCH', `${w}/folders/${A.folder.id}`, { name: 'pwned' }],
    ['DELETE', `${w}/folders/${A.folder.id}`],
    ['POST', `${w}/lists`, { name: 'x', spaceId: A.space.id }],
    ['PATCH', `${w}/lists/${A.list.id}`, { name: 'pwned' }],
    ['DELETE', `${w}/lists/${A.list.id}`],
    ['GET', `${w}/lists/${A.list.id}/meta`],
    ['GET', `${w}/lists/${A.list.id}/tasks`],
    ['GET', `${w}/lists/${A.list.id}/views`],
    ['GET', `${w}/statuses?scopeType=space&scopeId=${A.space.id}`],
    ['GET', `${w}/fields?scopeType=space&scopeId=${A.space.id}`],
    ['PUT', `${w}/statuses`, { scopeType: 'space', scopeId: A.space.id, statuses: [{ name: 'x', color: '#000000', category: 'todo' }, { name: 'y', color: '#000000', category: 'closed' }] }],
    ['DELETE', `${w}/lists/${A.list.id}/statuses`],
    ['POST', `${w}/fields`, { scopeType: 'space', scopeId: A.space.id, name: 'x', type: 'text' }],
    ['PATCH', `${w}/fields/${A.field.id}`, { name: 'pwned' }],
    ['DELETE', `${w}/fields/${A.field.id}`],
    ['POST', `${w}/tasks/bulk`, { ids: [A.task.id], set: { title: 'pwned' } }],
    ['POST', `${w}/tasks/bulk-delete`, { ids: [A.task.id] }],
    ['GET', `${w}/spaces/${A.space.id}/tags`],
    ['POST', `${w}/spaces/${A.space.id}/tags`, { name: 'pwned', color: '#000000' }],
    ['PATCH', `${w}/tags/${A.tag.id}`, { name: 'pwned' }],
    ['DELETE', `${w}/tags/${A.tag.id}`],
    ['GET', `${w}/spaces/${A.space.id}/drips`],
    ['GET', `${w}/spaces/${A.space.id}/overview`],
    ['PUT', `${w}/spaces/${A.space.id}/drips`, { drips: [{ key: 'priority', enabled: false }] }],
    ['PUT', `${w}/spaces/${A.space.id}/task-ids`, { prefix: 'PWN' }],
    ['GET', `${w}/tasks/key/ALICE-1`],
    ['POST', `${w}/tasks/${A.task.id}/dependencies`, { dependsOnId: A.hiddenTask.id }],
    ['DELETE', `${w}/tasks/${A.task.id}/dependencies/${A.hiddenTask.id}`],
    ['GET', `${w}/tasks/${A.task.id}`],
    ['POST', `${w}/tasks`, { listId: A.list.id, title: 'x' }],
    ['PATCH', `${w}/tasks/${A.task.id}`, { title: 'pwned' }],
    ['DELETE', `${w}/tasks/${A.task.id}`],
    ['POST', `${w}/tasks/${A.task.id}/lists`, { listId: A.otherList.id }],
    ['POST', `${w}/tasks/${A.task.id}/comments`, { body: 'x' }],
    ['PATCH', `${w}/comments/${A.comment.id}`, { body: 'pwned' }],
    ['DELETE', `${w}/comments/${A.comment.id}`],
    ['POST', `${w}/views`, { listId: A.list.id, name: 'x', type: 'list' }],
    ['PATCH', `${w}/views/${A.view.id}`, { name: 'pwned' }],
    ['DELETE', `${w}/views/${A.view.id}`],
    ['PATCH', `${w}/members/${A.member.id}`, { roleId: A.role.id }],
    ['DELETE', `${w}/members/${A.member.id}`],
    ['GET', `${w}/members/${A.member.id}/shares`],
    ['PUT', `${w}/members/${A.member.id}/shares`, { shares: [] }],
    ['POST', `${w}/invites`, { email: 'x@example.com', roleId: A.role.id }],
    ['DELETE', `${w}/invites/${A.invite.id}`],
    ['GET', `${w}/attachments/${A.attachment.id}`],
    ['DELETE', `${w}/attachments/${A.attachment.id}`],
    ['DELETE', `${w}/api-tokens/${A.apiToken.id}`],
    ['PATCH', `${w}/webhooks/${A.webhook.id}`, { active: false }],
    ['POST', `${w}/webhooks/${A.webhook.id}/secret`],
    ['POST', `${w}/webhooks/${A.webhook.id}/ping`],
    ['GET', `${w}/webhooks/${A.webhook.id}/deliveries`],
    ['DELETE', `${w}/webhooks/${A.webhook.id}`],
    ['GET', `${w}/notifications`],
    ['POST', `${w}/notifications/read`, {}],
    ['GET', `${w}/search?q=launch`],
    ['GET', `${w}/lists/${A.list.id}/export.csv`],
    ['POST', `${w}/lists/${A.list.id}/import`, { format: 'csv', content: 'Title\nSneaky' }],
    ['GET', `${w}/export`],
    ['POST', `${w}/tasks/${A.task.id}/dependencies`, { dependsOnId: A.hiddenTask.id }],
    ['DELETE', `${w}/tasks/${A.task.id}/dependencies/${A.hiddenTask.id}`],
    ['GET', `${w}/tasks/${A.task.id}/followers`],
    ['PUT', `${w}/tasks/${A.task.id}/follow`, { following: true }],
    ['GET', `${w}/tasks/${A.task.id}/time`],
    ['POST', `${w}/tasks/${A.task.id}/time`, { minutes: 5 }],
    ['POST', `${w}/tasks/${A.task.id}/timer`],
    ['GET', `${w}/timer`],
    ['DELETE', `${w}/timer`],
    ['PATCH', `${w}/time/${A.timeEntry.id}`, { minutes: 1 }],
    ['DELETE', `${w}/time/${A.timeEntry.id}`],
  ] as [string, string, unknown?][];
}

describe('tenant isolation', () => {
  it("blocks every route on a workspace you don't belong to", async () => {
    for (const [method, url, body] of attacks(A.w)) {
      const res = await bob.req(method, url, body);
      expect(res.statusCode, `${method} ${url}`).toBe(404);
    }
  });

  it("blocks another workspace's ids through your own workspace", async () => {
    // Skip the routes that act on the workspace itself; they are Bob's own.
    const own = ['/tree', '/notifications', '/notifications/read', '/search?q=launch', '/export', '/timer'];
    const cross = attacks(B.w).filter(([, url]) => url !== B.w && !own.some((o) => url.endsWith(o)));
    for (const [method, url, body] of cross) {
      const res = await bob.req(method, url, body);
      if (url.includes('/tasks/bulk')) {
        // Bulk routes answer per task: every one of Alice's ids must come back not found.
        expect(res.statusCode, `${method} ${url}`).toBe(200);
        expect(res.json().results.every((r: any) => !r.ok && r.status === 404), `${method} ${url} -> ${res.body}`).toBe(true);
        continue;
      }
      expect([400, 404], `${method} ${url} -> ${res.body}`).toContain(res.statusCode);
    }
  });

  it("never links to, or finds by search, another workspace's tasks", async () => {
    // Bob's own task, pointed at Alice's: her task is not found from his workspace.
    const res = await bob.req('POST', `${B.w}/tasks/${B.task.id}/dependencies`, { dependsOnId: A.task.id });
    expect(res.statusCode).toBe(404);
    // Both seeds have a task with this title; Bob only ever gets his own.
    const { tasks } = await bob.get(`${B.w}/search?q=${encodeURIComponent('Write launch post')}`);
    expect(tasks.length).toBeGreaterThan(0);
    expect(tasks.map((t: any) => t.id)).not.toContain(A.task.id);
    expect((await bob.req('GET', `${A.w}/search?q=Write`)).statusCode).toBe(404);
    // Alice's dependency is still there.
    expect((await alice.get(`${A.w}/tasks/${A.task.id}`)).blockedBy.map((t: any) => t.id)).toEqual([A.hiddenTask.id]);
  });

  it("never finds another workspace's task by its task ID", async () => {
    await alice.put(`${A.w}/spaces/${A.space.id}/task-ids`, { prefix: 'ALICE' });
    expect((await alice.req('GET', `${A.w}/tasks/key/ALICE-1`)).statusCode).toBe(200);
    expect((await bob.req('GET', `${B.w}/tasks/key/ALICE-1`)).statusCode).toBe(404);
    expect((await bob.req('GET', `${A.w}/tasks/key/ALICE-1`)).statusCode).toBe(404);
    // Bob can use the same prefix in his own workspace without touching Alice's.
    await bob.put(`${B.w}/spaces/${B.space.id}/task-ids`, { prefix: 'ALICE' });
    const mine = (await bob.get(`${B.w}/tasks/key/ALICE-1`)).task;
    const hers = (await alice.get(`${A.w}/tasks/key/ALICE-1`)).task;
    expect(mine.id).not.toBe(hers.id);
  });

  it("leaves Alice's data untouched", async () => {
    const tree = await alice.get(`${A.w}/tree`);
    expect(tree.spaces.map((s: any) => s.name)).toContain('Acme');
    expect(tree.folders).toHaveLength(1);
    expect(tree.lists).toHaveLength(3);
    const { task, comments, subtasks } = await alice.get(`${A.w}/tasks/${A.task.id}`);
    expect(task.title).toBe('Write launch post');
    expect(subtasks).toHaveLength(1);
    expect(comments.map((c: any) => c.body)).toEqual(['Looks good']);
    const { roles } = await alice.get(`${A.w}/roles`);
    expect(roles.find((r: any) => r.id === A.role.id).name).toBe('Member');
    const { invites } = await alice.get(`${A.w}/invites`);
    expect(invites.some((i: any) => i.id === A.invite.id)).toBe(true);
    const meta = await alice.get(`${A.w}/lists/${A.list.id}/meta`);
    expect(meta.fields.map((f: any) => f.name)).toEqual(['Channel']);
    expect(meta.drips.priority).toBe(true);
  });

  it("never mixes another workspace's rows into your own lists", async () => {
    const tree = await bob.get(`${B.w}/tree`);
    const ids = [...tree.spaces, ...tree.folders, ...tree.lists].map((x: any) => x.id);
    expect(ids).not.toContain(A.space.id);
    expect(ids).not.toContain(A.list.id);
    const { members } = await bob.get(`${B.w}/members`);
    expect(members.map((m: any) => m.userId)).toEqual([bob.userId]);
  });

  it('does not let a member assign a task to someone outside the workspace', async () => {
    const res = await bob.req('PATCH', `${B.w}/tasks/${B.task.id}`, { assigneeIds: [alice.userId] });
    expect(res.statusCode).toBe(400);
  });

  it('does not accept a status from another workspace', async () => {
    const meta = await alice.get(`${A.w}/lists/${A.list.id}/meta`);
    const res = await bob.req('PATCH', `${B.w}/tasks/${B.task.id}`, { statusId: meta.statuses[0].id });
    expect(res.statusCode).toBe(400);
  });
});

const FK_VIOLATION = { cause: { code: '23503' } };

describe('isolation guard rails in the database', () => {
  it("refuses a row that points at another workspace's data, even from the data layer", async () => {
    const { scoped } = await import('../src/data/scoped.ts');
    const { views, tasks, comments } = await import('../src/db/schema.ts');
    const ws = scoped(B.workspace.id);
    await expect(
      ws.insert(views, { listId: A.list.id, name: 'x', type: 'list', config: {}, position: 'a0' }),
    ).rejects.toMatchObject(FK_VIOLATION);
    await expect(ws.insert(comments, { taskId: A.task.id, body: 'x' })).rejects.toMatchObject(FK_VIOLATION);
    const meta = await alice.get(`${A.w}/lists/${A.list.id}/meta`);
    await expect(
      ws.insert(tasks, { listId: B.list.id, title: 'x', statusId: meta.statuses[0].id, position: 'a0' }),
    ).rejects.toMatchObject(FK_VIOLATION);
  });
});

describe('isolation guard rails in the code', () => {
  it('gives every tenant table a workspace_id column, and lists every table', () => {
    const GLOBAL = new Set(['users', 'sessions', 'auth_tokens', 'workspaces', 'storage_garbage', 'oauth_clients', 'oauth_codes']);
    const tenant = new Set(Object.values(schema.TENANT_TABLES).map((t) => getTableConfig(t).name));
    for (const value of Object.values(schema)) {
      if (!value || typeof value !== 'object' || !('getSQL' in value)) continue;
      let name: string;
      try {
        name = getTableConfig(value as never).name;
      } catch {
        continue;
      }
      if (GLOBAL.has(name)) continue;
      expect(tenant.has(name), `${name} must be in TENANT_TABLES`).toBe(true);
    }
    for (const t of Object.values(schema.TENANT_TABLES)) {
      const cols = getTableConfig(t).columns.map((c) => c.name);
      expect(cols, getTableConfig(t).name).toContain('workspace_id');
    }
  });

  it('keeps raw database access out of route code', () => {
    // auth.ts works on global tables only (users, sessions, auth_tokens).
    const allowed = new Set(['auth.ts']);
    const dir = new URL('../src/routes/', import.meta.url);
    for (const file of readdirSync(dir)) {
      if (allowed.has(file)) continue;
      const src = readFileSync(new URL(file, dir), 'utf8');
      expect(src, file).not.toMatch(/from '\.\.\/db\/client/);
    }
  });
});
