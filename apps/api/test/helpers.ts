import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { randomUUID } from 'node:crypto';
import { buildServer } from '../src/server.ts';

let app: FastifyInstance | undefined;

export const randomIp = () => `10.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`;
export async function getApp() {
  app ??= await buildServer({ logger: false });
  return app;
}

/** A signed-in user who makes requests with their own session cookie. */
export interface Client {
  userId: string;
  email: string;
  cookie: string;
  req(method: string, url: string, body?: unknown): Promise<LightMyRequestResponse>;
  get<T = any>(url: string): Promise<T>;
  post<T = any>(url: string, body?: unknown): Promise<T>;
  patch<T = any>(url: string, body?: unknown): Promise<T>;
  put<T = any>(url: string, body?: unknown): Promise<T>;
  del<T = any>(url: string): Promise<T>;
}

export async function signup(name = 'Test'): Promise<Client> {
  const a = await getApp();
  const email = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${randomUUID().slice(0, 8)}@example.com`;
  // Each test user comes from its own address, so the sign-in rate limit (per address) stays out of the way.
  const res = await a.inject({
    method: 'POST',
    url: '/api/auth/signup',
    headers: { 'x-forwarded-for': randomIp() },
    payload: { email, name, password: 'correct horse battery' },
  });
  if (res.statusCode !== 200) throw new Error(`signup failed: ${res.body}`);
  const cookie = res.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  const userId = res.json().user.id;
  const ip = randomIp();
  const req = (method: string, url: string, body?: unknown) =>
    a.inject({ method: method as 'GET', url, headers: { cookie, 'x-forwarded-for': ip }, ...(body !== undefined ? { payload: body as object } : {}) });
  const ok = async (method: string, url: string, body?: unknown) => {
    const r = await req(method, url, body);
    if (r.statusCode >= 300) throw new Error(`${method} ${url} -> ${r.statusCode} ${r.body}`);
    return r.json();
  };
  return {
    userId,
    email,
    cookie,
    req,
    get: (u) => ok('GET', u),
    post: (u, b) => ok('POST', u, b ?? {}),
    patch: (u, b) => ok('PATCH', u, b ?? {}),
    put: (u, b) => ok('PUT', u, b ?? {}),
    del: (u) => ok('DELETE', u),
  };
}

/** A workspace with one of everything, owned by `owner`. */
export async function seedWorkspace(owner: Client, name = 'Agency') {
  const { workspace } = await owner.post('/api/workspaces', { name });
  const w = `/api/w/${workspace.id}`;
  const { space } = await owner.post(`${w}/spaces`, { name: 'Acme' });
  const { folder } = await owner.post(`${w}/folders`, { name: 'Campaigns', spaceId: space.id });
  const { list } = await owner.post(`${w}/lists`, { name: 'Spring launch', spaceId: space.id, folderId: folder.id });
  const { list: otherList } = await owner.post(`${w}/lists`, { name: 'Internal', spaceId: space.id });
  const { field } = await owner.post(`${w}/fields`, {
    scopeType: 'space',
    scopeId: space.id,
    name: 'Channel',
    type: 'dropdown',
    config: { options: [{ id: 'ig', label: 'Instagram' }, { id: 'li', label: 'LinkedIn' }] },
  });
  const { tag } = await owner.post(`${w}/spaces/${space.id}/tags`, { name: 'Seasonal', color: '#0e7c7b' });
  const { task } = await owner.post(`${w}/tasks`, { listId: list.id, title: 'Write launch post', customValues: { [field.id]: 'ig' } });
  const { task: subtask } = await owner.post(`${w}/tasks`, { listId: list.id, title: 'Draft copy', parentTaskId: task.id });
  const { task: hiddenTask } = await owner.post(`${w}/tasks`, { listId: otherList.id, title: 'Internal budget' });
  const { comment } = await owner.post(`${w}/tasks/${task.id}/comments`, { body: 'Looks good' });
  const { views } = await owner.get(`${w}/lists/${list.id}/views`);
  const { roles } = await owner.get(`${w}/roles`);
  const role = roles.find((r: any) => r.systemKey === 'member');
  const { invite } = await owner.post(`${w}/invites`, { email: 'someone@example.com', roleId: role.id });
  const { members } = await owner.get(`${w}/members`);
  const { apiToken } = await owner.post(`${w}/api-tokens`, { name: 'Seed token' });
  const { webhook } = await owner.post(`${w}/webhooks`, { url: 'http://127.0.0.1:9/drippy', events: ['task.created'] });
  const attachment = await upload(owner, `${w}/tasks/${task.id}/attachments`, 'brief.txt', 'text/plain', 'Launch brief');
  const timeEntry = (await owner.post(`${w}/tasks/${task.id}/time`, { minutes: 30 })).entries[0];
  return { workspace, w, space, folder, list, otherList, field, tag, task, subtask, hiddenTask, comment, view: views[0], role, invite, member: members[0], attachment, apiToken, webhook, timeEntry };
}

export async function roleId(owner: Client, w: string, systemKey: string) {
  const { roles } = await owner.get(`${w}/roles`);
  return roles.find((r: any) => r.systemKey === systemKey).id as string;
}

/** Invites `user` to the workspace with a role (and guest shares) and accepts. */
export async function join(owner: Client, w: string, user: Client, roleKey: string, shares: unknown[] = []) {
  const rid = await roleId(owner, w, roleKey);
  const { link } = await owner.post(`${w}/invites`, { email: user.email, roleId: rid, shares });
  const token = link.split('/invite/')[1];
  await user.post(`/api/invites/${token}/accept`);
}

/** Uploads one file as multipart/form-data; returns the attachment. */
export async function upload(c: Client, url: string, name: string, type: string, content: string | Buffer) {
  const res = await uploadRaw(c, url, name, type, content);
  if (res.statusCode !== 200) throw new Error(`upload failed: ${res.statusCode} ${res.body}`);
  return res.json().attachment;
}

export async function uploadRaw(c: Client, url: string, name: string, type: string, content: string | Buffer) {
  const a = await getApp();
  const boundary = '----drippy' + randomUUID();
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`),
    Buffer.isBuffer(content) ? content : Buffer.from(content),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return a.inject({
    method: 'POST',
    url,
    headers: { cookie: c.cookie, 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: body,
  });
}
