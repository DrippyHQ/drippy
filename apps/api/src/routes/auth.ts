import type { FastifyInstance, FastifyReply } from 'fastify';
import { eq } from 'drizzle-orm';
import { loginSchema, signupSchema } from '@drippy/shared';
import { db } from '../db/client.ts';
import { users } from '../db/schema.ts';
import {
  SESSION_COOKIE,
  createSession,
  deleteSession,
  hashPassword,
  verifyPassword,
} from '../auth/sessions.ts';
import { parse, requireUser } from '../server.ts';
import { HttpError } from '../lib/errors.ts';
import { workspacesForUser } from '../data/workspaces.ts';
import { config } from '../config.ts';

const loginLimit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };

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

export function authRoutes(app: FastifyInstance) {
  app.post('/auth/signup', loginLimit, async (req, reply) => {
    const body = parse(signupSchema, req.body);
    const email = body.email.toLowerCase();
    const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
    if (existing) throw new HttpError(409, 'An account with this email already exists', 'email_taken');
    const [user] = await db
      .insert(users)
      .values({ email, name: body.name, passwordHash: await hashPassword(body.password) })
      .returning({ id: users.id, email: users.email, name: users.name });
    await startSession(reply, user!.id);
    return { user };
  });

  app.post('/auth/login', loginLimit, async (req, reply) => {
    const body = parse(loginSchema, req.body);
    const [user] = await db.select().from(users).where(eq(users.email, body.email.toLowerCase()));
    const ok = user?.passwordHash ? await verifyPassword(user.passwordHash, body.password) : false;
    if (!user || !ok) throw new HttpError(401, 'Email or password is wrong', 'bad_credentials');
    await startSession(reply, user.id);
    return { user: { id: user.id, email: user.email, name: user.name } };
  });

  app.post('/auth/logout', async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) await deleteSession(token);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/me', async (req) => {
    const user = requireUser(req);
    return { user, workspaces: await workspacesForUser(user.id) };
  });
}
