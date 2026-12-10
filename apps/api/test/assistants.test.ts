/**
 * The MCP server for AI assistants: tokens, roles and guest shares,
 * the tools, and the OAuth sign-in that Claude uses.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const h = await import('./helpers.ts');
const { db } = await import('../src/db/client.ts');
const { workspaces } = await import('../src/db/schema.ts');
const { eq } = await import('drizzle-orm');

let base: string;
let owner: Awaited<ReturnType<typeof h.signup>>;
let guest: Awaited<ReturnType<typeof h.signup>>;
let seed: Awaited<ReturnType<typeof h.seedWorkspace>>;
let wsId: string;
let ownerToken: string;
let guestToken: string;
const open: Client[] = [];

async function connect(token: string | null, era: 'modern' | 'legacy' = 'modern') {
  const client = new Client({ name: 'test', version: '1.0.0' }, era === 'modern' ? { versionNegotiation: { mode: { pin: '2026-07-28' } } } : {});
  const transport = new StreamableHTTPClientTransport(new URL(`${base}/api/mcp`), {
    requestInit: { headers: token ? { authorization: `Bearer ${token}` } : {} },
  });
  await client.connect(transport);
  open.push(client);
  return client;
}

async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
  const t = r.content[0]!.text;
  let data: any;
  try {
    data = JSON.parse(t);
  } catch {
    data = t;
  }
  return { error: !!r.isError, data };
}

beforeAll(async () => {
  const app = await h.getApp();
  await app.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  owner = await h.signup('Owner');
  seed = await h.seedWorkspace(owner);
  wsId = seed.workspace.id;
  ownerToken = (await owner.post(`/api/w/${wsId}/api-tokens`, { name: 'Claude Code' })).token;

  // A guest who can only see the "Spring launch" List, and only view it.
  guest = await h.signup('Guest');
  await h.join(owner, seed.w, guest, 'guest', [{ scopeType: 'list', scopeId: seed.list.id, canEdit: false, canComment: false }]);
  // The app never gives guests tokens; make one directly to check the MCP server holds the line anyway.
  const { loadAccess } = await import('../src/data/access.ts');
  const { createApiToken } = await import('../src/data/apiTokens.ts');
  guestToken = (await createApiToken(await loadAccess(guest.userId, wsId), 'Sneaky')).token;
});

afterAll(async () => {
  for (const c of open) await c.close().catch(() => {});
});

describe('MCP server', () => {
  it('asks for sign-in with a 401 that points at the OAuth metadata', async () => {
    const res = await fetch(`${base}/api/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' });
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toMatch(/resource_metadata="http:\/\/localhost:5173\/\.well-known\/oauth-protected-resource\/api\/mcp"/);
    // A revoked or made-up token gets the same answer.
    const bad = await fetch(`${base}/api/mcp`, { method: 'POST', headers: { authorization: 'Bearer drp_nope', 'content-type': 'application/json' }, body: '{}' });
    expect(bad.status).toBe(401);
    expect(bad.headers.get('www-authenticate')).toContain('resource_metadata=');
  });

  it('does not accept a browser session', async () => {
    const res = await (await h.getApp()).inject({ method: 'POST', url: '/api/mcp', headers: { cookie: owner.cookie }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' } });
    expect(res.statusCode).toBe(401);
  });

  it('lists the tools', async () => {
    const client = await connect(ownerToken);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(
      expect.arrayContaining(['search', 'list_spaces', 'list_tasks', 'get_task', 'create_task', 'update_task', 'assign_task', 'add_comment', 'log_time', 'list_time_entries', 'start_timer', 'stop_timer']),
    );
  });

  it('works for a member, over both protocol eras', async () => {
    for (const era of ['modern', 'legacy'] as const) {
      const client = await connect(ownerToken, era);
      const tree = await call(client, 'list_spaces');
      expect(tree.error).toBe(false);
      const acme = tree.data.find((s: any) => s.name === 'Acme');
      expect(acme.folders[0]).toMatchObject({ name: 'Campaigns', lists: [{ id: seed.list.id, name: 'Spring launch' }] });
      expect(acme.lists.map((l: any) => l.name)).toContain('Internal');
    }
  });

  it('searches, reads, creates, updates, assigns, comments and logs time', async () => {
    const client = await connect(ownerToken);
    const found = await call(client, 'search', { query: 'launch post' });
    expect(found.data.tasks[0]).toMatchObject({ id: seed.task.id, title: 'Write launch post' });

    const created = await call(client, 'create_task', { list_id: seed.list.id, title: 'Book photographer', status: 'in progress', priority: 'high', due_date: '2027-01-15' });
    expect(created.error).toBe(false);
    expect(created.data).toMatchObject({ title: 'Book photographer', status: 'In progress', priority: 'high', dueDate: '2027-01-15' });
    expect(created.data.url).toContain(`/w/${wsId}/l/${seed.list.id}?task=`);
    const taskId = created.data.id;

    const badStatus = await call(client, 'update_task', { task_id: taskId, status: 'Nope' });
    expect(badStatus.error).toBe(true);
    expect(badStatus.data).toMatch(/No status "Nope".*In progress/);

    const assigned = await call(client, 'assign_task', { task_id: taskId, add: ['me'] });
    expect(assigned.data.assignees).toEqual([{ id: owner.userId, name: 'Owner' }]);

    const mine = await call(client, 'list_tasks', { list_id: seed.list.id, assignee: 'me' });
    expect(mine.data.tasks.map((t: any) => t.id)).toEqual([taskId]);

    await call(client, 'add_comment', { task_id: taskId, body: 'Asked three studios for quotes' });
    expect((await call(client, 'log_time', { task_id: taskId, minutes: 45, note: 'Calls' })).data.taskTotalMinutes).toBe(45);

    const done = await call(client, 'update_task', { task_id: taskId, status: 'Done' });
    expect(done.data.status).toBe('Done');
    expect((await call(client, 'list_tasks', { list_id: seed.list.id })).data.tasks.map((t: any) => t.id)).not.toContain(taskId);

    const task = await call(client, 'get_task', { task_id: taskId });
    expect(task.data.comments[0]).toMatchObject({ author: 'Owner', body: 'Asked three studios for quotes' });
    expect(task.data.availableStatuses).toContain('Done');
    const time = await call(client, 'list_time_entries', { task_id: taskId });
    expect(time.data).toMatchObject({ totalMinutes: 45, entries: [{ person: 'Owner', minutes: 45, note: 'Calls' }] });

    // The change went through the normal API: it is in the task's history.
    const { activity } = await owner.get(`/api/w/${wsId}/tasks/${taskId}`);
    expect(activity.map((x: any) => x.action)).toEqual(expect.arrayContaining(['created', 'updated', 'commented', 'time_logged']));
  });

  it('keeps a guest token to its shares and view-only rights', async () => {
    const client = await connect(guestToken);
    const tree = await call(client, 'list_spaces');
    const lists = JSON.stringify(tree.data);
    expect(lists).toContain('Spring launch');
    expect(lists).not.toContain('Internal');
    expect((await call(client, 'get_task', { task_id: seed.hiddenTask.id })).error).toBe(true);
    expect((await call(client, 'search', { query: 'budget' })).data.tasks).toEqual([]);
    const write = await call(client, 'update_task', { task_id: seed.task.id, title: 'Hacked' });
    expect(write.error).toBe(true);
    expect((await call(client, 'add_comment', { task_id: seed.task.id, body: 'hi' })).error).toBe(true);
    expect((await call(client, 'log_time', { task_id: seed.task.id, minutes: 5 })).data).toMatch(/workspace members/);
    expect((await call(client, 'get_task', { task_id: seed.task.id })).data.title).toBe('Write launch post');
  });

  it('respects a read-only workspace', async () => {
    await db.update(workspaces).set({ status: 'read_only' }).where(eq(workspaces.id, wsId));
    const client = await connect(ownerToken);
    expect((await call(client, 'list_spaces')).error).toBe(false);
    const r = await call(client, 'create_task', { list_id: seed.list.id, title: 'x' });
    expect(r.error).toBe(true);
    expect(r.data).toMatch(/read-only/);
    await db.update(workspaces).set({ status: 'active' }).where(eq(workspaces.id, wsId));
  });
});

describe('OAuth sign-in for assistants', () => {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const redirect = 'https://claude.ai/api/mcp/auth_callback';
  let clientId: string;

  const form = (body: Record<string, string>) =>
    fetch(`${base}/api/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
  const params = (extra: Record<string, string> = {}) => ({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirect,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: 'xyz',
    resource: 'http://localhost:5173/api/mcp',
    ...extra,
  });

  it('publishes the metadata documents', async () => {
    const prm = await (await fetch(`${base}/.well-known/oauth-protected-resource/api/mcp`)).json();
    expect(prm).toMatchObject({ resource: 'http://localhost:5173/api/mcp', authorization_servers: ['http://localhost:5173'] });
    const as = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
    expect(as).toMatchObject({ code_challenge_methods_supported: ['S256'], registration_endpoint: 'http://localhost:5173/api/oauth/register' });
  });

  it('registers a client, but only with safe redirect URIs', async () => {
    const reg = (redirect_uris: string[]) =>
      fetch(`${base}/api/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude', redirect_uris }) });
    expect((await reg(['http://evil.example/cb'])).status).toBe(400);
    const res = await reg([redirect, 'http://localhost/callback']);
    expect(res.status).toBe(201);
    clientId = (await res.json()).client_id;
  });

  it('shows the consent page only the workspaces that can connect', async () => {
    const { workspace: other } = await owner.post('/api/workspaces', { name: 'Side project' });
    const info = await owner.get(`/api/oauth/authorize?${new URLSearchParams(params())}`);
    expect(info.client.name).toBe('Claude');
    expect(info.redirectHost).toBe('claude.ai');
    expect(info.workspaces).toEqual(
      expect.arrayContaining([
        { id: wsId, name: 'Agency', allowed: true, reason: null },
        { id: other.id, name: 'Side project', allowed: true, reason: null },
      ]),
    );
    await db.update(workspaces).set({ status: 'suspended' }).where(eq(workspaces.id, other.id));
    expect((await owner.req('POST', '/api/oauth/authorize', { ...params(), workspace_id: other.id })).statusCode).toBe(403);
    // Guests are not offered it, and cannot get a code.
    expect((await guest.get(`/api/oauth/authorize?${new URLSearchParams(params())}`)).workspaces).toEqual([
      { id: wsId, name: 'Agency', allowed: false, reason: 'Guests cannot connect AI assistants' },
    ]);
    expect((await guest.req('POST', '/api/oauth/authorize', { ...params(), workspace_id: wsId })).statusCode).toBe(403);
    // Someone else's redirect URI never gets a code.
    expect((await owner.req('GET', `/api/oauth/authorize?${new URLSearchParams(params({ redirect_uri: 'https://evil.example/cb' }))}`)).statusCode).toBe(400);
  });

  it('turns an approved code into an API token that works once', async () => {
    const { redirectTo } = await owner.post('/api/oauth/authorize', { ...params(), workspace_id: wsId });
    const back = new URL(redirectTo);
    expect(back.origin + back.pathname).toBe(redirect);
    expect(back.searchParams.get('state')).toBe('xyz');
    expect(back.searchParams.get('iss')).toBe('http://localhost:5173');
    const code = back.searchParams.get('code')!;

    expect((await form({ grant_type: 'authorization_code', code, redirect_uri: redirect, client_id: clientId, code_verifier: 'x'.repeat(43) })).status).toBe(400);
    // A wrong verifier used the code up.
    const { redirectTo: again } = await owner.post('/api/oauth/authorize', { ...params(), workspace_id: wsId });
    const code2 = new URL(again).searchParams.get('code')!;
    const res = await form({ grant_type: 'authorization_code', code: code2, redirect_uri: redirect, client_id: clientId, code_verifier: verifier });
    expect(res.status).toBe(200);
    const tok = await res.json();
    expect(tok).toMatchObject({ token_type: 'Bearer', scope: 'mcp' });
    expect(tok.access_token).toMatch(/^drp_/);

    const client = await connect(tok.access_token);
    expect((await call(client, 'get_workspace')).data.workspace.name).toBe('Agency');
    const reuse = await form({ grant_type: 'authorization_code', code: code2, redirect_uri: redirect, client_id: clientId, code_verifier: verifier });
    expect((await reuse.json()).error).toBe('invalid_grant');

    // It shows up with the person's API tokens, where they can revoke it.
    const { apiTokens } = await owner.get(`/api/w/${wsId}/api-tokens`);
    expect(apiTokens.map((t: any) => t.name)).toContain('Claude (AI assistant)');
  });

  it('accepts a loopback redirect on any port (Claude Code)', async () => {
    const { redirectTo } = await owner.post('/api/oauth/authorize', { ...params({ redirect_uri: 'http://localhost:51234/callback' }), workspace_id: wsId });
    expect(redirectTo).toMatch(/^http:\/\/localhost:51234\/callback\?code=/);
  });

  it('sends a refusal back to the app', async () => {
    const { redirectTo } = await owner.post('/api/oauth/deny', params());
    expect(new URL(redirectTo).searchParams.get('error')).toBe('access_denied');
  });
});
