import { describe, expect, it, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { getApp, signup, seedWorkspace, roleId, randomIp } from './helpers.ts';
import { outbox } from '../src/lib/mailer.ts';
import { config } from '../src/config.ts';
import { totpCode } from '../src/auth/totp.ts';
import { runAdmin } from '../src/admin.ts';

/** The token at the end of the link in the newest email to `to` whose link contains `path`. */
function tokenFromMail(to: string, path: string) {
  const mail = [...outbox].reverse().find((m) => m.to === to && m.text.includes(path));
  if (!mail) throw new Error(`no ${path} email to ${to}`);
  return mail.text.split(path)[1]!.split(/\s/)[0]!;
}

const nowCode = (secret: string) => totpCode(secret, Math.floor(Date.now() / 30_000));

async function login(email: string, password = 'correct horse battery') {
  const app = await getApp();
  return app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'x-forwarded-for': randomIp() }, payload: { email, password } });
}

const cookieOf = (res: { cookies: { name: string; value: string }[] }) => res.cookies.map((c) => `${c.name}=${c.value}`).join('; ');

describe('email verification', () => {
  afterEach(() => {
    config.requireEmailVerification = false;
  });

  it('sends a link on sign-up that confirms the address', async () => {
    const u = await signup('Vera');
    expect((await u.get('/api/me')).user.emailVerified).toBe(false);
    const token = tokenFromMail(u.email, '/verify-email/');
    await u.post('/api/auth/verify-email', { token });
    expect((await u.get('/api/me')).user.emailVerified).toBe(true);
    // Single use.
    expect((await u.req('POST', '/api/auth/verify-email', { token })).statusCode).toBe(400);
  });

  it('blocks creating a workspace until the email is confirmed, when required', async () => {
    config.requireEmailVerification = true;
    const u = await signup('Una');
    const res = await u.req('POST', '/api/workspaces', { name: 'Nope' });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('email_unverified');
    await u.post('/api/auth/verify-email/resend');
    await u.post('/api/auth/verify-email', { token: tokenFromMail(u.email, '/verify-email/') });
    expect((await u.req('POST', '/api/workspaces', { name: 'Yes' })).statusCode).toBe(200);
  });

  it('still lets an unconfirmed person accept an invite, since the invite link is the proof', async () => {
    config.requireEmailVerification = true;
    const owner = await signup('Owner');
    config.requireEmailVerification = false;
    const { w } = await seedWorkspace(owner);
    config.requireEmailVerification = true;
    const guest = await signup('Guest');
    const { link } = await owner.post(`${w}/invites`, { email: guest.email, roleId: await roleId(owner, w, 'member') });
    expect((await guest.req('POST', `/api/invites/${link.split('/invite/')[1]}/accept`)).statusCode).toBe(200);
  });
});

describe('password reset', () => {
  it('resets the password, signs out everywhere and never reveals unknown emails', async () => {
    const u = await signup('Rita');
    const unknown = await u.req('POST', '/api/auth/password/forgot', { email: `nobody-${randomUUID()}@example.com` });
    expect(unknown.statusCode).toBe(200);

    await u.post('/api/auth/password/forgot', { email: u.email.toUpperCase() });
    const token = tokenFromMail(u.email, '/reset-password/');
    await u.post('/api/auth/password/reset', { token, password: 'a brand new password' });
    // The old session is gone, the old password no longer works, the new one does.
    expect((await u.req('GET', '/api/me')).statusCode).toBe(401);
    expect((await login(u.email)).statusCode).toBe(401);
    expect((await login(u.email, 'a brand new password')).statusCode).toBe(200);
    // Single use.
    const again = await u.req('POST', '/api/auth/password/reset', { token, password: 'another password' });
    expect(again.statusCode).toBe(400);
    expect(outbox.some((m) => m.to === u.email && m.subject.includes('security notice'))).toBe(true);
  });

  it('changes the password from the account and keeps only this session', async () => {
    const u = await signup('Carl');
    const other = cookieOf(await login(u.email));
    const bad = await u.req('POST', '/api/me/password', { currentPassword: 'wrong', newPassword: 'whatever123' });
    expect(bad.statusCode).toBe(400);
    await u.post('/api/me/password', { currentPassword: 'correct horse battery', newPassword: 'new horse battery' });
    expect((await u.req('GET', '/api/me')).statusCode).toBe(200);
    const app = await getApp();
    expect((await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: other } })).statusCode).toBe(401);
  });

  it('renames the account', async () => {
    const u = await signup('Nina');
    await u.patch('/api/me', { name: 'Nina Q' });
    expect((await u.get('/api/me')).user.name).toBe('Nina Q');
  });
});

describe('two-factor authentication', () => {
  it('turns on with a correct code, then needs a code to sign in', async () => {
    const u = await signup('Tom');
    const { secret, otpauthUri } = await u.post('/api/me/2fa/setup');
    expect(otpauthUri).toContain('otpauth://totp/');
    expect((await u.req('POST', '/api/me/2fa/enable', { code: '000000' })).statusCode).toBe(400);
    const { recoveryCodes } = await u.post('/api/me/2fa/enable', { code: nowCode(secret) });
    expect(recoveryCodes).toHaveLength(10);
    expect((await u.get('/api/me')).twoFactor).toEqual({ enabled: true, recoveryCodesLeft: 10 });

    // Password alone gives a challenge, not a session.
    const first = await login(u.email);
    expect(first.json().twoFactorRequired).toBe(true);
    expect(first.cookies).toHaveLength(0);
    const app = await getApp();
    const step2 = (challenge: string, code: string) =>
      app.inject({ method: 'POST', url: '/api/auth/login/2fa', payload: { challenge, code } });
    expect((await step2(first.json().challenge, '123456')).statusCode).toBe(401);
    const ok = await step2(first.json().challenge, nowCode(secret));
    expect(ok.statusCode).toBe(200);
    expect(ok.cookies.length).toBe(1);

    // A recovery code works once.
    const second = await login(u.email);
    expect((await step2(second.json().challenge, recoveryCodes[0].toUpperCase())).statusCode).toBe(200);
    const third = await login(u.email);
    expect((await step2(third.json().challenge, recoveryCodes[0])).statusCode).toBe(401);
  });

  it('stops a challenge after five wrong codes', async () => {
    const u = await signup('Bruno');
    const { secret } = await u.post('/api/me/2fa/setup');
    await u.post('/api/me/2fa/enable', { code: nowCode(secret) });
    const { challenge } = (await login(u.email)).json();
    const app = await getApp();
    for (let i = 0; i < 5; i++)
      await app.inject({ method: 'POST', url: '/api/auth/login/2fa', payload: { challenge, code: '999999' } });
    const res = await app.inject({ method: 'POST', url: '/api/auth/login/2fa', payload: { challenge, code: nowCode(secret) } });
    expect(res.json().code).toBe('challenge_expired');
  });

  it('turns off only with the password and a code', async () => {
    const u = await signup('Dora');
    const { secret } = await u.post('/api/me/2fa/setup');
    await u.post('/api/me/2fa/enable', { code: nowCode(secret) });
    expect((await u.req('POST', '/api/me/2fa/disable', { password: 'wrong', code: nowCode(secret) })).statusCode).toBe(400);
    expect((await u.req('POST', '/api/me/2fa/disable', { password: 'correct horse battery', code: '111111' })).statusCode).toBe(400);
    const { recoveryCodes } = await u.post('/api/me/2fa/recovery-codes', { code: nowCode(secret) });
    expect(recoveryCodes).toHaveLength(10);
    await u.post('/api/me/2fa/disable', { password: 'correct horse battery', code: nowCode(secret) });
    expect((await login(u.email)).json().user.email).toBe(u.email);
  });

  it('stores the secret sealed, not as the plain secret', async () => {
    const u = await signup('Sam');
    const { secret } = await u.post('/api/me/2fa/setup');
    const { db } = await import('../src/db/client.ts');
    const { users } = await import('../src/db/schema.ts');
    const { eq } = await import('drizzle-orm');
    const [row] = await db.select().from(users).where(eq(users.id, u.userId));
    expect(row!.totpSecret).not.toBe(secret);
  });
});

describe('account admin commands', () => {
  it('hands out a reset link, confirms an email and resets two-factor', async () => {
    const u = await signup('Ops');
    const { link } = (await runAdmin(['user:reset-link', '--email', u.email])) as { link: string };
    const app = await getApp();
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/password/reset',
      payload: { token: link.split('/reset-password/')[1], password: 'set by operator link' },
    });
    expect(res.statusCode).toBe(200);

    const v = await signup('Unverified');
    await runAdmin(['user:verify-email', '--email', v.email]);
    expect((await v.get('/api/me')).user.emailVerified).toBe(true);

    const t = await signup('Locked');
    const { secret } = await t.post('/api/me/2fa/setup');
    await t.post('/api/me/2fa/enable', { code: nowCode(secret) });
    await runAdmin(['user:2fa-reset', '--email', t.email]);
    expect((await t.req('GET', '/api/me')).statusCode).toBe(401);
    expect((await login(t.email)).json().user).toBeTruthy();
  });
});

describe('invite emails', () => {
  it('emails the invite link and says whether it was sent', async () => {
    const owner = await signup('Inviter');
    const { w } = await seedWorkspace(owner);
    const email = `client-${randomUUID().slice(0, 6)}@example.com`;
    const res = await owner.post(`${w}/invites`, { email, roleId: await roleId(owner, w, 'guest') });
    expect(res.emailed).toBe(false); // no SMTP_URL in tests
    expect(tokenFromMail(email, '/invite/')).toBe(res.link.split('/invite/')[1]);
  });
});
