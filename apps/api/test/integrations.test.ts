import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { getApp, join, seedWorkspace, signup, type Client } from './helpers.ts';
import { deliverDueWebhooks } from '../src/data/webhooks.ts';
import { config } from '../src/config.ts';

let owner: Client;
let A: Awaited<ReturnType<typeof seedWorkspace>>;

beforeAll(async () => {
  owner = await signup('Owner');
  A = await seedWorkspace(owner);
});

async function withToken(token: string, method: string, url: string, body?: unknown) {
  const app = await getApp();
  return app.inject({ method: method as 'GET', url, headers: { authorization: `Bearer ${token}` }, ...(body ? { payload: body as object } : {}) });
}

describe('API tokens', () => {
  it('act as their owner, in one workspace only', async () => {
    const { token, apiToken } = await owner.post(`${A.w}/api-tokens`, { name: 'Zapier' });
    expect(token).toMatch(/^drp_/);
    expect(apiToken.prefix).toBe(token.slice(0, 10));
    expect(apiToken.tokenHash).toBeUndefined();

    const created = await withToken(token, 'POST', `${A.w}/tasks`, { listId: A.list.id, title: 'From a script' });
    expect(created.statusCode).toBe(200);
    expect(created.json().task.createdBy).toBe(owner.userId);

    // Another workspace of the same person stays out of reach.
    const { workspace: other } = await owner.post('/api/workspaces', { name: 'Side project' });
    expect((await withToken(token, 'GET', `/api/w/${other.id}/tree`)).statusCode).toBe(404);
    const me = (await withToken(token, 'GET', '/api/me')).json();
    expect(me.workspaces.map((w: any) => w.id)).toEqual([A.workspace.id]);

    // Account and workspace-creating routes need a signed-in person.
    expect((await withToken(token, 'POST', '/api/workspaces', { name: 'x' })).statusCode).toBe(403);
    expect((await withToken(token, 'POST', '/api/me/password', { currentPassword: 'x', newPassword: 'yyyyyyyy' })).statusCode).toBe(403);
    expect((await withToken(token, 'POST', `${A.w}/api-tokens`, { name: 'more' })).statusCode).toBe(403);

    await owner.del(`${A.w}/api-tokens/${apiToken.id}`);
    expect((await withToken(token, 'GET', `${A.w}/tree`)).statusCode).toBe(401);
    expect((await withToken('drp_nonsense', 'GET', `${A.w}/tree`)).statusCode).toBe(401);
  });

  it("follow the owner's role, and stop when they leave", async () => {
    const member = await signup('Member');
    await join(owner, A.w, member, 'member');
    const { token } = await member.post(`${A.w}/api-tokens`, { name: 'mine' });
    expect((await withToken(token, 'POST', `${A.w}/spaces`, { name: 'Nope' })).statusCode).toBe(403);
    // Only your own tokens are listed.
    expect((await member.get(`${A.w}/api-tokens`)).apiTokens.map((t: any) => t.name)).toEqual(['mine']);
    const { members } = await owner.get(`${A.w}/members`);
    await owner.del(`${A.w}/members/${members.find((m: any) => m.userId === member.userId).id}`);
    expect((await withToken(token, 'GET', `${A.w}/tree`)).statusCode).toBe(401);
  });

  it('are not for guests', async () => {
    const guest = await signup('Guest');
    await join(owner, A.w, guest, 'guest', [{ scopeType: 'list', scopeId: A.list.id, canEdit: true }]);
    expect((await guest.req('POST', `${A.w}/api-tokens`, { name: 'x' })).statusCode).toBe(404);
    expect((await guest.req('GET', `${A.w}/webhooks`)).statusCode).toBe(404);
  });
});

describe('webhooks', () => {
  let server: Server;
  let url: string;
  const received: { headers: Record<string, string | string[] | undefined>; body: string }[] = [];
  let status = 200;

  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        received.push({ headers: req.headers, body });
        res.writeHead(status).end('ok');
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it('needs integrations.manage', async () => {
    const member = await signup('Member');
    await join(owner, A.w, member, 'member');
    expect((await member.req('POST', `${A.w}/webhooks`, { url })).statusCode).toBe(403);
    const admin = await signup('Admin');
    await join(owner, A.w, admin, 'admin');
    expect((await admin.req('GET', `${A.w}/webhooks`)).statusCode).toBe(200);
  });

  it('sends signed events for the changes it asked for', async () => {
    const { webhook, secret } = await owner.post(`${A.w}/webhooks`, { url, events: ['task.created', 'task.commented'] });
    expect(secret).toMatch(/^whsec_/);
    expect(webhook.secret).toBeUndefined();
    received.length = 0;
    const { task } = await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Hooked' });
    await owner.patch(`${A.w}/tasks/${task.id}`, { title: 'Not sent: task.updated was not asked for' });
    await owner.post(`${A.w}/tasks/${task.id}/comments`, { body: 'hello' });
    while ((await deliverDueWebhooks()) > 0);

    const mine = received.filter((r) => JSON.parse(r.body).workspaceId === A.workspace.id && r.headers['drippy-delivery']);
    const events = mine.map((r) => r.headers['drippy-event']);
    expect(events).toContain('task.created');
    expect(events).toContain('task.commented');
    expect(events).not.toContain('task.updated');

    const first = mine.find((r) => r.headers['drippy-event'] === 'task.created')!;
    const payload = JSON.parse(first.body);
    expect(payload).toMatchObject({ event: 'task.created', object: { type: 'task', id: task.id }, task: { title: 'Hooked' } });
    const [t, v1] = String(first.headers['drippy-signature']).split(',').map((p) => p.split('=')[1]);
    expect(v1).toBe(createHmac('sha256', secret).update(`${t}.${first.body}`).digest('hex'));

    const { deliveries } = await owner.get(`${A.w}/webhooks/${webhook.id}/deliveries`);
    expect(deliveries.every((d: any) => d.state === 'delivered')).toBe(true);
    await owner.del(`${A.w}/webhooks/${webhook.id}`);
  });

  it('retries failures with backoff, and can be pinged', async () => {
    const { webhook } = await owner.post(`${A.w}/webhooks`, { url });
    status = 500;
    await owner.post(`${A.w}/webhooks/${webhook.id}/ping`);
    while ((await deliverDueWebhooks()) > 0);
    let { deliveries } = await owner.get(`${A.w}/webhooks/${webhook.id}/deliveries`);
    expect(deliveries[0]).toMatchObject({ event: 'ping', state: 'pending', attempts: 1, lastStatus: 500 });
    expect(new Date(deliveries[0].nextAttemptAt).getTime()).toBeGreaterThan(Date.now() + 30_000);
    status = 200;
    await owner.del(`${A.w}/webhooks/${webhook.id}`);
  });

  it('refuses private addresses when the server says so', async () => {
    config.webhooks.allowPrivate = false;
    try {
      const res = await owner.req('POST', `${A.w}/webhooks`, { url: 'http://192.168.1.10/hook' });
      expect(res.statusCode).toBe(400);
      expect((await owner.req('POST', `${A.w}/webhooks`, { url: 'http://localhost:5678/hook' })).statusCode).toBe(400);
      expect((await owner.req('POST', `${A.w}/webhooks`, { url: 'ftp://example.com' })).statusCode).toBe(400);
    } finally {
      config.webhooks.allowPrivate = true;
    }
  });
});
