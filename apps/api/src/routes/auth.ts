import type { FastifyInstance, FastifyReply } from 'fastify';
import { eq } from 'drizzle-orm';
import {
  changePasswordSchema,
  deleteAccountSchema,
  disableTwoFactorSchema,
  forgotPasswordSchema,
  loginSchema,
  loginTwoFactorSchema,
  resetPasswordSchema,
  signupSchema,
  totpCodeSchema,
  updateProfileSchema,
  verifyEmailSchema,
} from '@drippy/shared';
import { db } from '../db/client.ts';
import { users } from '../db/schema.ts';
import {
  SESSION_COOKIE,
  createSession,
  deleteSession,
  deleteUserSessions,
  hashPassword,
  verifyPassword,
  type SessionUser,
} from '../auth/sessions.ts';
import { consumeAuthToken, countFailedAttempt, createAuthToken, peekAuthToken } from '../auth/tokens.ts';
import {
  checkSecondFactor,
  disableTwoFactor,
  enableTwoFactor,
  newRecoveryCodesFor,
  requireSecondFactor,
  startTwoFactor,
  twoFactorOn,
  twoFactorStatus,
} from '../auth/twoFactor.ts';
import { parse, requireUser } from '../server.ts';
import { HttpError, badRequest } from '../lib/errors.ts';
import { sendMailInBackground } from '../lib/mailer.ts';
import { accountDeletedMail, resetPasswordMail, securityNoticeMail, verifyEmailMail } from '../lib/emails.ts';
import { workspacesForUser } from '../data/workspaces.ts';
import { emailPrefsOf } from '../data/notifications.ts';
import { avatarUrl } from '../data/avatars.ts';
import { accountDeletionPlan, deleteAccount } from '../data/accounts.ts';
import { googleAuthStart, googleEnabled, googleProfile, safeNext, type GoogleProfile } from '../auth/google.ts';
import { config } from '../config.ts';

/** Sign-in, sign-up and anything that guesses a secret: 10 tries a minute per address. */
const limited = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };

async function startSession(reply: FastifyReply, userId: string) {
  const { token, expiresAt } = await createSession(userId);
  reply.setCookie(SESSION_COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: config.secureCookies,
    expires: expiresAt,
  });
}

/** What the browser may know about the signed-in person. */
const publicUser = (u: SessionUser) => ({ id: u.id, email: u.email, name: u.name, emailVerified: u.emailVerified });

async function sendVerification(user: { id: string; email: string; name: string }, log: FastifyInstance['log']) {
  const token = await createAuthToken(user.id, 'verify_email');
  sendMailInBackground(verifyEmailMail(user.email, user.name, token), log);
}

async function loadUser(id: string) {
  const [u] = await db.select().from(users).where(eq(users.id, id));
  if (!u) throw badRequest('No such account');
  return u;
}

const OAUTH_COOKIE = 'drippy_oauth';

/**
 * The account a Google sign-in belongs to: the one already linked, else the
 * one with the same email (linked now), else a new one. Google has confirmed
 * the address, so it counts as verified. An unverified account found by email
 * may have been registered by someone else, so its password and sessions go.
 */
async function userForGoogle(p: GoogleProfile) {
  const [linked] = await db.select().from(users).where(eq(users.googleSub, p.sub));
  if (linked) return linked;
  const [byEmail] = await db.select().from(users).where(eq(users.email, p.email));
  if (byEmail) {
    const unverified = !byEmail.emailVerifiedAt;
    const [u] = await db
      .update(users)
      .set({ googleSub: p.sub, emailVerifiedAt: byEmail.emailVerifiedAt ?? new Date(), ...(unverified ? { passwordHash: null } : {}) })
      .where(eq(users.id, byEmail.id))
      .returning();
    if (unverified) await deleteUserSessions(byEmail.id);
    return u!;
  }
  const [u] = await db.insert(users).values({ email: p.email, name: p.name, googleSub: p.sub, emailVerifiedAt: new Date() }).returning();
  return u!;
}

export function authRoutes(app: FastifyInstance) {
  /** Which sign-in methods this server offers, for the sign-in page. */
  app.get('/auth/providers', async () => ({ google: googleEnabled() }));

  /** Starts "Continue with Google". `next` is where to land afterwards. */
  app.get('/auth/google', limited, async (req, reply) => {
    if (!googleEnabled()) return reply.redirect('/login?error=google_off');
    const { state, verifier, url } = googleAuthStart();
    const next = safeNext((req.query as { next?: unknown }).next);
    reply.setCookie(OAUTH_COOKIE, JSON.stringify({ state, verifier, next }), {
      path: '/api/auth/google',
      httpOnly: true,
      sameSite: 'lax',
      secure: config.secureCookies,
      maxAge: 600,
    });
    return reply.redirect(url);
  });

  app.get('/auth/google/callback', limited, async (req, reply) => {
    const q = req.query as { code?: string; state?: string; error?: string };
    let saved: { state?: string; verifier?: string; next?: string } = {};
    try {
      saved = JSON.parse(req.cookies[OAUTH_COOKIE] ?? '{}');
    } catch {
      // treated as missing below
    }
    reply.clearCookie(OAUTH_COOKIE, { path: '/api/auth/google' });
    const fail = (why: string) => reply.redirect(`/login?error=${why}`);
    if (!googleEnabled()) return fail('google_off');
    if (q.error) return fail('google_cancelled');
    if (!q.code || !q.state || !saved.state || q.state !== saved.state || !saved.verifier) return fail('google');
    let profile: GoogleProfile;
    try {
      profile = await googleProfile(q.code, saved.verifier);
    } catch (err) {
      req.log.warn({ err }, 'Google sign-in failed');
      return fail('google');
    }
    if (!profile.emailVerified) return fail('google_unverified');
    const user = await userForGoogle(profile);
    const next = safeNext(saved.next);
    // Two-factor still applies: the sign-in page asks for the code.
    if (twoFactorOn(user)) {
      const challenge = await createAuthToken(user.id, 'login_2fa');
      return reply.redirect(`/login?challenge=${encodeURIComponent(challenge)}&next=${encodeURIComponent(next)}`);
    }
    await startSession(reply, user.id);
    return reply.redirect(next);
  });


  // ------------------------------------------------------------ sign-up and sign-in

  app.post('/auth/signup', limited, async (req, reply) => {
    const body = parse(signupSchema, req.body);
    const email = body.email.toLowerCase();
    const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
    if (existing) throw new HttpError(409, 'An account with this email already exists', 'email_taken');
    const [user] = await db
      .insert(users)
      .values({ email, name: body.name, passwordHash: await hashPassword(body.password) })
      .returning({ id: users.id, email: users.email, name: users.name });
    await sendVerification(user!, req.log);
    await startSession(reply, user!.id);
    return { user: { ...user!, emailVerified: false } };
  });

  /**
   * Accounts with two-factor on get no session here. They get a short-lived
   * `challenge` to send with their code to /auth/login/2fa.
   */
  app.post('/auth/login', limited, async (req, reply) => {
    const body = parse(loginSchema, req.body);
    const [user] = await db.select().from(users).where(eq(users.email, body.email.toLowerCase()));
    const ok = user?.passwordHash ? await verifyPassword(user.passwordHash, body.password) : false;
    if (!user || !ok) throw new HttpError(401, 'Email or password is wrong', 'bad_credentials');
    if (twoFactorOn(user)) return { twoFactorRequired: true, challenge: await createAuthToken(user.id, 'login_2fa') };
    await startSession(reply, user.id);
    return { user: { id: user.id, email: user.email, name: user.name, emailVerified: !!user.emailVerifiedAt } };
  });

  app.post('/auth/login/2fa', limited, async (req, reply) => {
    const { challenge, code } = parse(loginTwoFactorSchema, req.body);
    const userId = await peekAuthToken(challenge, 'login_2fa');
    if (!userId) throw new HttpError(401, 'Sign-in took too long. Enter your password again.', 'challenge_expired');
    if (!(await checkSecondFactor(userId, code))) {
      await countFailedAttempt(challenge);
      throw new HttpError(401, 'That code is not right', 'bad_code');
    }
    if (!(await consumeAuthToken(challenge, 'login_2fa')))
      throw new HttpError(401, 'Sign-in took too long. Enter your password again.', 'challenge_expired');
    await startSession(reply, userId);
    const u = await loadUser(userId);
    return { user: { id: u.id, email: u.email, name: u.name, emailVerified: !!u.emailVerifiedAt } };
  });

  app.post('/auth/logout', async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) await deleteSession(token);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  // ------------------------------------------------------------ email verification

  app.post('/auth/verify-email', limited, async (req) => {
    const { token } = parse(verifyEmailSchema, req.body);
    const userId = await consumeAuthToken(token, 'verify_email');
    if (!userId) throw new HttpError(400, 'This link has expired or was already used', 'bad_token');
    await db.update(users).set({ emailVerifiedAt: new Date() }).where(eq(users.id, userId));
    return { ok: true };
  });

  app.post('/auth/verify-email/resend', limited, async (req) => {
    const user = requireUser(req);
    if (user.emailVerified) return { ok: true, alreadyVerified: true };
    await sendVerification(user, req.log);
    return { ok: true };
  });

  // ------------------------------------------------------------ password reset

  /** Always answers the same, so it never reveals whether an account exists. */
  app.post('/auth/password/forgot', limited, async (req) => {
    const { email } = parse(forgotPasswordSchema, req.body);
    const [user] = await db.select().from(users).where(eq(users.email, email.toLowerCase()));
    if (user) {
      const token = await createAuthToken(user.id, 'reset_password');
      sendMailInBackground(resetPasswordMail(user.email, user.name, token), req.log);
    }
    return { ok: true };
  });

  /**
   * Sets a new password and signs the account out everywhere. Following the
   * emailed link also proves the email address. Two-factor stays on: the
   * person signs in afterwards with the new password and their code.
   */
  app.post('/auth/password/reset', limited, async (req) => {
    const { token, password } = parse(resetPasswordSchema, req.body);
    const userId = await consumeAuthToken(token, 'reset_password');
    if (!userId) throw new HttpError(400, 'This link has expired or was already used', 'bad_token');
    const u = await loadUser(userId);
    await db
      .update(users)
      .set({ passwordHash: await hashPassword(password), emailVerifiedAt: u.emailVerifiedAt ?? new Date() })
      .where(eq(users.id, userId));
    await deleteUserSessions(userId);
    sendMailInBackground(securityNoticeMail(u.email, u.name, 'your password was reset'), req.log);
    return { ok: true };
  });

  // ------------------------------------------------------------ the signed-in account

  app.get('/me', async (req) => {
    const user = requireUser(req, { allowToken: true });
    const u = await loadUser(user.id);
    return {
      user: { ...publicUser(user), avatarUrl: avatarUrl(user.id, u.avatarKey) },
      notifyByEmail: u.notifyByEmail,
      emailPrefs: emailPrefsOf(u),
      timeZone: u.timeZone,
      twoFactor: await twoFactorStatus(user.id),
      hasPassword: !!u.passwordHash,
      googleLinked: !!u.googleSub,
      requireEmailVerification: config.requireEmailVerification,
      // An API token only knows its own workspace.
      workspaces: (await workspacesForUser(user.id)).filter((w) => !req.tokenWorkspaceId || w.id === req.tokenWorkspaceId),
    };
  });

  app.patch('/me', async (req) => {
    const user = requireUser(req);
    const body = parse(updateProfileSchema, req.body);
    const { emailPrefs, ...rest } = body;
    const before = await loadUser(user.id);
    const set = { ...rest, ...(emailPrefs ? { emailPrefs: { ...before.emailPrefs, ...emailPrefs } } : {}) };
    if (Object.keys(set).length) await db.update(users).set(set).where(eq(users.id, user.id));
    const u = await loadUser(user.id);
    return { user: { ...publicUser(user), name: u.name }, notifyByEmail: u.notifyByEmail, emailPrefs: emailPrefsOf(u), timeZone: u.timeZone };
  });

  /** Changing the password signs out every other session. */
  app.post('/me/password', limited, async (req) => {
    const user = requireUser(req);
    const { currentPassword, newPassword } = parse(changePasswordSchema, req.body);
    const u = await loadUser(user.id);
    // Accounts made with Google have no password to check until they set one.
    if (u.passwordHash && !(await verifyPassword(u.passwordHash, currentPassword ?? '')))
      throw new HttpError(400, 'Your current password is wrong', 'bad_credentials');
    await db.update(users).set({ passwordHash: await hashPassword(newPassword) }).where(eq(users.id, user.id));
    await deleteUserSessions(user.id, user.sessionId);
    sendMailInBackground(securityNoticeMail(u.email, u.name, 'your password was changed'), req.log);
    return { ok: true };
  });

  /** Step 1 of turning on two-factor: a new secret for the authenticator app. */
  app.post('/me/2fa/setup', async (req) => {
    const user = requireUser(req);
    return startTwoFactor(user.id);
  });

  /** Step 2: prove the app works. Returns the recovery codes, shown once. Signs out other sessions. */
  app.post('/me/2fa/enable', limited, async (req) => {
    const user = requireUser(req);
    const { code } = parse(totpCodeSchema, req.body);
    const result = await enableTwoFactor(user.id, code);
    await deleteUserSessions(user.id, user.sessionId);
    sendMailInBackground(securityNoticeMail(user.email, user.name, 'two-factor authentication was turned on'), req.log);
    return result;
  });

  app.post('/me/2fa/disable', limited, async (req) => {
    const user = requireUser(req);
    const { password, code } = parse(disableTwoFactorSchema, req.body);
    const u = await loadUser(user.id);
    if (!twoFactorOn(u)) throw badRequest('Two-factor authentication is not on');
    if (u.passwordHash && !(await verifyPassword(u.passwordHash, password ?? '')))
      throw new HttpError(400, 'Your password is wrong', 'bad_credentials');
    await requireSecondFactor(user.id, code);
    await disableTwoFactor(user.id);
    sendMailInBackground(securityNoticeMail(u.email, u.name, 'two-factor authentication was turned off'), req.log);
    return { ok: true };
  });

  /** What deleting the account would do, for the confirmation screen. */
  app.get('/me/deletion', async (req) => {
    const user = requireUser(req);
    return accountDeletionPlan(user.id);
  });

  /**
   * Deletes the account for good. Needs the email typed out, the password (if the account
   * has one) and a two-factor code (if it is on). Refused while the person is the last owner
   * of a workspace others use.
   */
  app.delete('/me', limited, async (req, reply) => {
    const user = requireUser(req);
    const { confirmEmail, password, code } = parse(deleteAccountSchema, req.body ?? {});
    const u = await loadUser(user.id);
    if (confirmEmail.toLowerCase() !== u.email.toLowerCase()) throw badRequest('Type your email address to confirm');
    if (u.passwordHash && !(await verifyPassword(u.passwordHash, password ?? '')))
      throw new HttpError(400, 'Your password is wrong', 'bad_credentials');
    if (twoFactorOn(u)) await requireSecondFactor(user.id, code ?? '');
    const result = await deleteAccount(user.id);
    sendMailInBackground(accountDeletedMail(u.email, u.name), req.log);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true, ...result };
  });

  /** New recovery codes replace the old ones. */
  app.post('/me/2fa/recovery-codes', limited, async (req) => {
    const user = requireUser(req);
    const { code } = parse(totpCodeSchema, req.body);
    return newRecoveryCodesFor(user.id, code);
  });
}
