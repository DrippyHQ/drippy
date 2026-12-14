import { readFileSync } from 'node:fs';
import { eq, getTableName, inArray, sql } from 'drizzle-orm';
import { db, pool } from '../db/client.ts';
import {
  TENANT_TABLES,
  invites,
  members,
  roles,
  users,
  workspaces,
  WORKSPACE_STATUSES,
  type WorkspaceLimits,
  type WorkspaceStatus,
} from '../db/schema.ts';
import { deleteUserSessions, newToken, sha256 } from '../auth/sessions.ts';
import { createAuthToken } from '../auth/tokens.ts';
import { disableTwoFactor } from '../auth/twoFactor.ts';
import { config } from '../config.ts';
import { seatsUsed } from './limits.ts';
import { scoped } from './scoped.ts';
import { deleteAccount } from './accounts.ts';
import { seedWorkspace } from './workspaces.ts';

/**
 * Operator functions behind `drippy admin …` (see src/admin.ts). They act on
 * whole workspaces across tenants, so they are never reachable over HTTP:
 * only someone who can run a command in the container can call them.
 */

const OWNER_INVITE_DAYS = 14;

export const VERSION: string =
  process.env.DRIPPY_VERSION ?? JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;

export async function health() {
  await pool.query('select 1');
  return { ok: true, version: VERSION };
}

export class AdminError extends Error {}

async function mustGet(workspaceId: string) {
  const [w] = await db.select().from(workspaces).where(eq(workspaces.id, workspaceId));
  if (!w) throw new AdminError(`No workspace with id ${workspaceId}`);
  return w;
}

async function describe(w: typeof workspaces.$inferSelect) {
  const ws = scoped(w.id);
  return { ...w, seats: { members: await seatsUsed(ws, 'member'), guests: await seatsUsed(ws, 'guest') } };
}

export async function listWorkspaces() {
  const rows = await db.select().from(workspaces).orderBy(workspaces.createdAt);
  return Promise.all(rows.map(describe));
}

export async function getWorkspaceInfo(workspaceId: string) {
  return describe(await mustGet(workspaceId));
}

/**
 * Creates a workspace for an owner by email. If they already have an
 * account they become the owner now; otherwise they get an owner invite
 * link, which works once they sign up with that email.
 */
export async function createWorkspaceFor(input: { name: string; ownerEmail: string; plan?: string; limits?: WorkspaceLimits }) {
  const email = input.ownerEmail.toLowerCase();
  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
  const { workspace, ownerRoleId } = await seedWorkspace(input.name, existing?.id ?? null, {
    plan: input.plan ?? null,
    limits: input.limits ?? {},
  });
  if (existing) return { workspace, ownerUserId: existing.id, inviteLink: null };

  const token = newToken();
  await scoped(workspace.id).insert(invites, {
    email,
    roleId: ownerRoleId,
    tokenHash: sha256(token),
    shares: [],
    invitedBy: null,
    expiresAt: new Date(Date.now() + OWNER_INVITE_DAYS * 86_400_000),
  });
  return { workspace, ownerUserId: null, inviteLink: `${config.appUrl}/invite/${token}` };
}

export async function setStatus(workspaceId: string, status: string) {
  if (!WORKSPACE_STATUSES.includes(status as WorkspaceStatus))
    throw new AdminError(`Status must be one of: ${WORKSPACE_STATUSES.join(', ')}`);
  await mustGet(workspaceId);
  const [w] = await db
    .update(workspaces)
    .set({ status: status as WorkspaceStatus })
    .where(eq(workspaces.id, workspaceId))
    .returning();
  return w!;
}

export function parseLimits(raw: unknown): WorkspaceLimits {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new AdminError('Limits must be a JSON object');
  const out: WorkspaceLimits = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k !== 'maxMembers' && k !== 'maxGuests') throw new AdminError(`Unknown limit "${k}". Known: maxMembers, maxGuests`);
    if (v === null) continue;
    if (!Number.isInteger(v) || (v as number) < 0) throw new AdminError(`${k} must be a whole number, 0 or more`);
    out[k] = v as number;
  }
  return out;
}

/**
 * Sets the plan name and replaces the limits. Existing members are never
 * removed when a limit drops below current use; only new seats are refused.
 */
export async function setPlan(workspaceId: string, plan: string | null, limits: WorkspaceLimits) {
  await mustGet(workspaceId);
  const [w] = await db.update(workspaces).set({ plan, limits }).where(eq(workspaces.id, workspaceId)).returning();
  return describe(w!);
}

/** Deletes a workspace and all its data. Users stay; they may belong elsewhere. */
export async function deleteWorkspace(workspaceId: string) {
  await mustGet(workspaceId);
  await db.delete(workspaces).where(eq(workspaces.id, workspaceId));
  return { deleted: workspaceId };
}

// ---------------------------------------------------------------- export and import

export const EXPORT_FORMAT = 'drippy-workspace';
export const EXPORT_VERSION = 1;

export interface WorkspaceExport {
  format: typeof EXPORT_FORMAT;
  version: typeof EXPORT_VERSION;
  appVersion: string;
  exportedAt: string;
  /** Whether users carry password hashes (for moving a workspace between servers). */
  withCredentials: boolean;
  workspace: Record<string, unknown>;
  users: Record<string, unknown>[];
  /** Raw rows per table, keyed by table name, in insert order. */
  tables: Record<string, Record<string, unknown>[]>;
}

const TABLE_ORDER = Object.values(TENANT_TABLES).map((t) => getTableName(t));

/** Every user id a workspace's rows mention, so their accounts travel with it. */
async function referencedUserIds(client: { query: typeof pool.query }, workspaceId: string): Promise<string[]> {
  const { rows } = await client.query<{ id: string }>(
    `select user_id as id from members where workspace_id = $1
     union select invited_by from invites where workspace_id = $1 and invited_by is not null
     union select created_by from views where workspace_id = $1 and created_by is not null
     union select created_by from tasks where workspace_id = $1 and created_by is not null
     union select unnest(assignee_ids) from tasks where workspace_id = $1
     union select author_id from comments where workspace_id = $1 and author_id is not null
     union select actor_id from activity where workspace_id = $1 and actor_id is not null
     union select user_id from notifications where workspace_id = $1
     union select created_by from task_dependencies where workspace_id = $1 and created_by is not null
     union select user_id from time_entries where workspace_id = $1 and user_id is not null
     union select user_id from personal_tasks where workspace_id = $1
     union select user_id from task_followers where workspace_id = $1
     union select actor_id from notifications where workspace_id = $1 and actor_id is not null`,
    [workspaceId],
  );
  return rows.map((r) => r.id);
}

/**
 * One workspace as JSON. Rows are exported exactly as stored (Postgres does
 * the JSON conversion), so an import restores them unchanged.
 * A customer download leaves password hashes out; a move between servers
 * keeps them so people can still sign in.
 */
export async function exportWorkspace(workspaceId: string, opts: { withCredentials?: boolean } = {}): Promise<WorkspaceExport> {
  await mustGet(workspaceId);
  const client = await pool.connect();
  try {
    // One snapshot for every table, so the export is consistent.
    await client.query('begin isolation level repeatable read read only');
    const one = async (q: string, params: unknown[]) => (await client.query(q, params)).rows[0].j;
    const workspace = await one(`select row_to_json(t) as j from workspaces t where id = $1`, [workspaceId]);
    const tables: WorkspaceExport['tables'] = {};
    for (const name of TABLE_ORDER) {
      // Reading history and reminders stay out of shared downloads.
      if (name === 'personal_tasks' && !opts.withCredentials) continue;
      tables[name] = await one(`select coalesce(json_agg(t), '[]'::json) as j from "${name}" t where workspace_id = $1`, [workspaceId]);
    }
    const ids = await referencedUserIds(client, workspaceId);
    // Two-factor secrets never travel: they are sealed with this server's key. People turn it on again after a move.
    const cols = opts.withCredentials
      ? 'id, email, name, password_hash, google_sub, email_verified_at, created_at'
      : 'id, email, name, email_verified_at, created_at';
    const userRows = await one(
      `select coalesce(json_agg(t), '[]'::json) as j from (select ${cols} from users where id = any($1::uuid[])) t`,
      [ids],
    );
    await client.query('commit');
    return {
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      appVersion: VERSION,
      exportedAt: new Date().toISOString(),
      withCredentials: !!opts.withCredentials,
      workspace,
      users: userRows,
      tables,
    };
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Restores an export into this database, keeping every id. Fails if the
 * workspace id already exists here. Users are matched by email: someone who
 * already has an account here keeps it, and the workspace's rows are
 * pointed at that account.
 */
export async function importWorkspace(data: WorkspaceExport) {
  if (data?.format !== EXPORT_FORMAT) throw new AdminError('This file is not a Drippy workspace export');
  if (data.version !== EXPORT_VERSION) throw new AdminError(`Unsupported export version ${data.version}`);
  const workspaceId = data.workspace.id as string;
  const [clash] = await db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, workspaceId));
  if (clash) throw new AdminError(`Workspace ${workspaceId} already exists here`);

  // Map exported user ids to accounts that already exist here, by email.
  const emails = data.users.map((u) => String(u.email).toLowerCase());
  const existing = emails.length ? await db.select().from(users).where(inArray(users.email, emails)) : [];
  const byEmail = new Map(existing.map((u) => [u.email, u.id]));
  const remap = new Map<string, string>();
  const newUsers: Record<string, unknown>[] = [];
  for (const u of data.users) {
    const here = byEmail.get(String(u.email).toLowerCase());
    if (here) {
      if (here !== u.id) remap.set(u.id as string, here);
    } else {
      // Without credentials, a new account has no password until its owner resets it.
      newUsers.push({ password_hash: null, ...u });
    }
  }

  // UUIDs are unique, so swapping them as text is exact.
  let tablesJson = JSON.stringify(data.tables);
  for (const [from, to] of remap) tablesJson = tablesJson.split(from).join(to);
  const tables = JSON.parse(tablesJson) as WorkspaceExport['tables'];

  const client = await pool.connect();
  try {
    await client.query('begin');
    const insert = (name: string, rows: unknown[]) =>
      client.query(`insert into "${name}" select * from json_populate_recordset(null::"${name}", $1::json)`, [JSON.stringify(rows)]);
    if (newUsers.length) await insert('users', newUsers);
    await insert('workspaces', [data.workspace]);
    for (const name of TABLE_ORDER) {
      const rows = tables[name] ?? [];
      // json_populate_recordset supplies null for columns missing in older exports.
      if (name === 'tasks') for (const row of rows) row.checklist ??= [];
      if (rows.length) await insert(name, rows);
    }
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  return {
    workspaceId,
    createdUsers: newUsers.length,
    matchedUsers: data.users.length - newUsers.length,
    rows: Object.fromEntries(TABLE_ORDER.map((n) => [n, tables[n]?.length ?? 0])),
  };
}

/** Members and their roles, for the operator's overview. */
export async function workspaceMembers(workspaceId: string) {
  await mustGet(workspaceId);
  return db
    .select({ userId: users.id, email: users.email, name: users.name, role: roles.name, kind: roles.kind })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(eq(members.workspaceId, workspaceId))
    .orderBy(sql`${users.email}`);
}

// ---------------------------------------------------------------- accounts

async function userByEmail(email: string) {
  const [u] = await db.select().from(users).where(eq(users.email, email.toLowerCase()));
  if (!u) throw new AdminError(`No account with email ${email}`);
  return u;
}

/**
 * A password reset link for someone who cannot get the email (no mail
 * server set up, or a lost inbox). Hand it to them in person.
 */
export async function passwordResetLink(email: string) {
  const u = await userByEmail(email);
  const token = await createAuthToken(u.id, 'reset_password');
  return { email: u.email, link: `${config.appUrl}/reset-password/${token}`, expiresInMinutes: 60 };
}

/** Marks an email address as confirmed, for servers without a mail server. */
export async function markEmailVerified(email: string) {
  const u = await userByEmail(email);
  await db.update(users).set({ emailVerifiedAt: u.emailVerifiedAt ?? new Date() }).where(eq(users.id, u.id));
  return { email: u.email, emailVerified: true };
}

/**
 * Turns two-factor off for someone who lost their phone and their recovery
 * codes, and signs them out everywhere. Check who is asking first.
 */
export async function resetTwoFactor(email: string) {
  const u = await userByEmail(email);
  await disableTwoFactor(u.id);
  await deleteUserSessions(u.id);
  return { email: u.email, twoFactor: false, signedOut: true };
}

/** `user:delete`: a data-deletion request handled by the operator. */
export async function deleteUserByEmail(email: string) {
  const u = await userByEmail(email);
  try {
    return { deleted: email, ...(await deleteAccount(u.id)) };
  } catch (err) {
    throw new AdminError((err as Error).message);
  }
}
