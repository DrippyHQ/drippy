import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import { getApp, randomIp, signup } from './helpers.ts';
import { config } from '../src/config.ts';
import { safeNext } from '../src/auth/google.ts';
import { totpCode } from '../src/auth/totp.ts';
import { db } from '../src/db/client.ts';
import { users } from '../src/db/schema.ts';
import { eq } from 'drizzle-orm';

const realFetch = globalThis.fetch;
let profile: Record<string, unknown>;

beforeAll(() => {
  config.google.clientId = 'test-client';
  config.google.clientSecret = 'test-secret';
  // Google's two endpoints, answered locally.
  vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    if (u === 'https://oauth2.googleapis.com/token') {
      const body = new URLSearchParams(String(init?.body));
      if (body.get('code') !== 'good-code' || !body.get('code_verifier')) return new Response('{}', { status: 400 });
      return Response.json({ access_token: 'at' });
    }
    if (u === 'https://openidconnect.googleapis.com/v1/userinfo') return Response.json(profile);
    return realFetch(url, init);
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
  config.google.clientId = '';
  config.google.clientSecret = '';
});

/** Runs the whole redirect dance; returns the final redirect and any session cookie. */
async function googleSignIn(next = '/w/abc', code = 'good-code') {
  const app = await getApp();
  const ip = randomIp();
  const start = await app.inject({ method: 'GET', url: `/api/auth/google?next=${encodeURIComponent(next)}`, headers: { 'x-forwarded-for': ip } });
  expect(start.statusCode).toBe(302);
  const to = new URL(start.headers.location as string);
  expect(to.host).toBe('accounts.google.com');
  expect(to.searchParams.get('code_challenge_method')).toBe('S256');
  const oauth = start.cookies.find((c) => c.name === 'drippy_oauth')!;
  const back = await app.inject({
    method: 'GET',
    url: `/api/auth/google/callback?code=${code}&state=${to.searchParams.get('state')}`,
    headers: { cookie: `drippy_oauth=${encodeURIComponent(oauth.value)}`, 'x-forwarded-for': ip },
  });
  const session = back.cookies.find((c) => c.name === 'drippy_session');
  return { location: back.headers.location as string, cookie: session ? `drippy_session=${session.value}` : null };
}

async function me(cookie: string) {
  const app = await getApp();
  return (await app.inject({ method: 'GET', url: '/api/me', headers: { cookie } })).json();
}

describe('Sign in with Google', () => {
  it('is offered only when configured', async () => {
    const app = await getApp();
    expect((await app.inject({ method: 'GET', url: '/api/auth/providers' })).json()).toEqual({ google: true });
  });

  it('creates a verified account without a password, and lands on next', async () => {
    const email = `g-${Date.now()}@example.com`;
    profile = { sub: `sub-${Date.now()}`, email, email_verified: true, name: 'Gita Google' };
    const { location, cookie } = await googleSignIn('/w/abc');
    expect(location).toBe('/w/abc');
    const m = await me(cookie!);
    expect(m.user).toMatchObject({ email, name: 'Gita Google', emailVerified: true });
    expect(m).toMatchObject({ hasPassword: false, googleLinked: true });

    // Setting a first password needs no current one; then email sign-in works too.
    const app = await getApp();
    const set = await app.inject({ method: 'POST', url: '/api/me/password', headers: { cookie: cookie! }, payload: { newPassword: 'a long new password' } });
    expect(set.statusCode).toBe(200);
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'x-forwarded-for': randomIp() }, payload: { email, password: 'a long new password' } });
    expect(login.statusCode).toBe(200);
  });

  it('links to a confirmed account with the same email, keeping its password', async () => {
    const user = await signup('Linker');
    await db.update(users).set({ emailVerifiedAt: new Date() }).where(eq(users.id, user.userId));
    profile = { sub: `sub-l-${Date.now()}`, email: user.email, email_verified: true, name: 'Other name' };
    const { cookie } = await googleSignIn();
    const m = await me(cookie!);
    expect(m.user).toMatchObject({ id: user.userId, name: 'Linker' });
    expect(m).toMatchObject({ hasPassword: true, googleLinked: true });
  });

  it('takes over an unconfirmed account: its password and sessions go', async () => {
    const squatter = await signup('Squatter');
    profile = { sub: `sub-s-${Date.now()}`, email: squatter.email, email_verified: true, name: 'Real owner' };
    const { cookie } = await googleSignIn();
    const m = await me(cookie!);
    expect(m.user).toMatchObject({ id: squatter.userId, emailVerified: true });
    expect(m.hasPassword).toBe(false);
    expect((await squatter.req('GET', '/api/me')).statusCode).toBe(401);
  });

  it('still asks for the second factor', async () => {
    const user = await signup('Careful');
    profile = { sub: `sub-2-${Date.now()}`, email: user.email, email_verified: true, name: 'Careful' };
    const { cookie: first } = await googleSignIn();
    const app = await getApp();
    const { secret } = (await app.inject({ method: 'POST', url: '/api/me/2fa/setup', headers: { cookie: first! } })).json();
    const enabled = await app.inject({
      method: 'POST',
      url: '/api/me/2fa/enable',
      headers: { cookie: first! },
      payload: { code: totpCode(secret, Math.floor(Date.now() / 30_000)) },
    });
    expect(enabled.statusCode).toBe(200);
    const { location, cookie } = await googleSignIn('/new');
    expect(cookie).toBeNull();
    expect(location).toMatch(/^\/login\?challenge=.+&next=%2Fnew$/);
  });

  it('refuses bad state, failed exchanges and unverified emails', async () => {
    const app = await getApp();
    const forged = await app.inject({ method: 'GET', url: '/api/auth/google/callback?code=good-code&state=x' });
    expect(forged.headers.location).toBe('/login?error=google');
    profile = { sub: 'x', email: 'x@example.com', email_verified: true };
    expect((await googleSignIn('/', 'bad-code')).location).toBe('/login?error=google');
    profile = { sub: `sub-u-${Date.now()}`, email: 'unverified@example.com', email_verified: false };
    const r = await googleSignIn();
    expect(r).toEqual({ location: '/login?error=google_unverified', cookie: null });
  });

  it('only redirects within the site', () => {
    expect(safeNext('/w/1?x=2')).toBe('/w/1?x=2');
    expect(safeNext('//evil.com')).toBe('/');
    expect(safeNext('/\\evil.com')).toBe('/');
    expect(safeNext('https://evil.com')).toBe('/');
    expect(safeNext(undefined)).toBe('/');
  });
});
