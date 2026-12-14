import { describe, expect, it, beforeAll } from 'vitest';
import { existsSync } from 'node:fs';
import { join as joinPath } from 'node:path';
import { getApp, join, seedWorkspace, signup, upload, uploadRaw, type Client } from './helpers.ts';
import { collectStorageGarbage } from '../src/data/files.ts';
import { config } from '../src/config.ts';

let owner: Client;
let A: Awaited<ReturnType<typeof seedWorkspace>>;
const fileOf = (id: string) => joinPath(config.storage.dir, A.workspace.id, id);

beforeAll(async () => {
  owner = await signup('Owner');
  A = await seedWorkspace(owner);
});

describe('attachments', () => {
  it('uploads, lists on the task and downloads the same bytes', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
    const att = await upload(owner, `${A.w}/tasks/${A.task.id}/attachments`, 'mock-up.png', 'image/png', png);
    expect(att).toMatchObject({ name: 'mock-up.png', contentType: 'image/png', size: 8, taskId: A.task.id });
    expect(att.storageKey).toBeUndefined();
    const { attachments } = await owner.get(`${A.w}/tasks/${A.task.id}`);
    expect(attachments.map((x: any) => x.name)).toContain('mock-up.png');

    const res = await owner.req('GET', `${A.w}/attachments/${att.id}`);
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(png)).toBe(true);
    expect(res.headers['content-disposition']).toMatch(/^inline/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('always downloads risky types like HTML and SVG', async () => {
    const att = await upload(owner, `${A.w}/tasks/${A.task.id}/attachments`, 'x.svg', 'image/svg+xml', '<svg onload="alert(1)"/>');
    const res = await owner.req('GET', `${A.w}/attachments/${att.id}`);
    expect(res.headers['content-disposition']).toMatch(/^attachment/);
  });

  it('cleans file names', async () => {
    const att = await upload(owner, `${A.w}/tasks/${A.task.id}/attachments`, '..hidden\u0007.txt', 'text/plain', 'x');
    expect(att.name).toBe('hidden_.txt');
  });

  it('refuses files over the limit and keeps nothing', async () => {
    const before = config.storage.maxUploadMb;
    config.storage.maxUploadMb = 0.001; // about 1 KB
    try {
      const res = await uploadRaw(owner, `${A.w}/tasks/${A.task.id}/attachments`, 'big.bin', 'application/octet-stream', Buffer.alloc(5000));
      expect(res.statusCode).toBe(413);
    } finally {
      config.storage.maxUploadMb = before;
    }
    const { attachments } = await owner.get(`${A.w}/tasks/${A.task.id}`);
    expect(attachments.some((x: any) => x.name === 'big.bin')).toBe(false);
  });

  it('lets view-only guests download but not upload, and hides other Lists', async () => {
    const guest = await signup('Guest');
    await join(owner, A.w, guest, 'guest', [{ scopeType: 'list', scopeId: A.list.id, canEdit: false }]);
    expect((await guest.req('GET', `${A.w}/attachments/${A.attachment.id}`)).statusCode).toBe(200);
    const up = await uploadRaw(guest, `${A.w}/tasks/${A.task.id}/attachments`, 'x.txt', 'text/plain', 'x');
    expect(up.statusCode).toBe(403);
    const hidden = await upload(owner, `${A.w}/tasks/${A.hiddenTask.id}/attachments`, 'secret.txt', 'text/plain', 'secret');
    expect((await guest.req('GET', `${A.w}/attachments/${hidden.id}`)).statusCode).toBe(404);
    expect((await guest.req('DELETE', `${A.w}/attachments/${A.attachment.id}`)).statusCode).toBe(403);
  });

  it('removes deleted attachments but retains files for tasks in Trash', async () => {
    const att = await upload(owner, `${A.w}/tasks/${A.task.id}/attachments`, 'old.txt', 'text/plain', 'old');
    expect(existsSync(fileOf(att.id))).toBe(true);
    await owner.del(`${A.w}/attachments/${att.id}`);
    await collectStorageGarbage();
    expect(existsSync(fileOf(att.id))).toBe(false);

    const { task } = await owner.post(`${A.w}/tasks`, { listId: A.list.id, title: 'Doomed' });
    const att2 = await upload(owner, `${A.w}/tasks/${task.id}/attachments`, 'doomed.txt', 'text/plain', 'bye');
    expect(existsSync(fileOf(att2.id))).toBe(true);
    await owner.del(`${A.w}/tasks/${task.id}`);
    await collectStorageGarbage();
    expect(existsSync(fileOf(att2.id))).toBe(true);
    const path = `${A.w}/attachments/${att2.id}`;
    expect((await owner.req('GET', path)).statusCode).toBe(404);
    await owner.post(`${A.w}/trash/${task.id}/restore`);
    expect((await owner.req('GET', path)).body).toBe('bye');
  });

  it('needs multipart', async () => {
    const app = await getApp();
    const res = await app.inject({
      method: 'POST',
      url: `${A.w}/tasks/${A.task.id}/attachments`,
      headers: { cookie: owner.cookie },
      payload: { name: 'x' },
    });
    expect(res.statusCode).toBe(400);
  });
});
