import { describe, expect, it, beforeAll } from 'vitest';
import { join, seedWorkspace, signup, uploadRaw, type Client } from './helpers.ts';

const upload = async (...args: Parameters<typeof uploadRaw>) => (await uploadRaw(...args)).json();

let owner: Client;
let member: Client;
let stranger: Client;
let A: Awaited<ReturnType<typeof seedWorkspace>>;
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 9, 8, 7, 6]);

beforeAll(async () => {
  owner = await signup('Owner');
  member = await signup('Mia');
  stranger = await signup('Stranger');
  A = await seedWorkspace(owner);
  await join(owner, A.w, member, 'member');
});

describe('profile photos', () => {
  it('uploads a photo that people in the same workspace can see, and nobody else', async () => {
    const { avatarUrl } = await upload(member, '/api/me/avatar', 'me.png', 'image/png', png);
    expect(avatarUrl).toMatch(new RegExp(`^/api/avatars/${member.userId}\\?v=`));
    expect((await member.get('/api/me')).user.avatarUrl).toBe(avatarUrl);
    const { members } = await owner.get(`${A.w}/members`);
    expect(members.find((m: any) => m.userId === member.userId).avatarUrl).toBe(avatarUrl);

    for (const c of [member, owner]) {
      const res = await c.req('GET', avatarUrl);
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe('image/png');
      expect(res.rawPayload.equals(png)).toBe(true);
    }
    expect((await stranger.req('GET', avatarUrl)).statusCode).toBe(404);
  });

  it('replaces and removes the photo', async () => {
    const first = (await member.get('/api/me')).user.avatarUrl;
    const { avatarUrl } = await upload(member, '/api/me/avatar', 'me.jpg', 'image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 1]));
    expect(avatarUrl).not.toBe(first);
    expect((await owner.req('GET', avatarUrl)).headers['content-type']).toBe('image/jpeg');
    await member.del('/api/me/avatar');
    expect((await member.get('/api/me')).user.avatarUrl).toBeNull();
    expect((await owner.req('GET', avatarUrl)).statusCode).toBe(404);
  });

  it('refuses SVG and anything over 2 MB', async () => {
    const svg = await uploadRaw(member, '/api/me/avatar', 'x.svg', 'image/svg+xml', Buffer.from('<svg onload="alert(1)"/>'));
    expect(svg.statusCode).toBe(400);
    const big = await uploadRaw(member, '/api/me/avatar', 'big.png', 'image/png', Buffer.alloc(2 * 1024 * 1024 + 10));
    expect(big.statusCode).toBe(413);
    expect((await member.get('/api/me')).user.avatarUrl).toBeNull();
  });
});
