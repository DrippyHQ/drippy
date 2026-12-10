import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import {
  AdminError,
  createWorkspaceFor,
  deleteUserByEmail,
  deleteWorkspace,
  exportWorkspace,
  getWorkspaceInfo,
  health,
  importWorkspace,
  listWorkspaces,
  markEmailVerified,
  passwordResetLink,
  resetTwoFactor,
  parseLimits,
  setPlan,
  setStatus,
  workspaceMembers,
} from './data/admin.ts';

/**
 * `drippy admin <command> [options]`: operator commands for whoever runs the
 * server (a self-hoster, the Drippy Console's agent, Drippy Cloud staff).
 *
 * Every command prints one JSON object on stdout, so scripts and the agent
 * can read the result. Errors print `{"error": "..."}` and exit with code 1.
 * See docs/admin-commands.md.
 */

const USAGE = `Usage: drippy admin <command> [options]

  health                                       Check the database; print the app version
  workspace:list                               Every workspace with its status, plan and seats
  workspace:get     --id <id>                  One workspace, with its members
  workspace:create  --name <name> --owner-email <email> [--plan <plan>] [--limits <json>]
  workspace:status  --id <id> --status active|read_only|suspended
  workspace:plan    --id <id> [--plan <plan>] [--limits <json>]
  workspace:export  --id <id> [--out <file>] [--with-credentials]
  workspace:import  --in <file>
  workspace:delete  --id <id> --confirm <id>
  user:reset-link   --email <email>            A password reset link to hand over (works 1 hour)
  user:verify-email --email <email>            Mark an email address as confirmed
  user:2fa-reset    --email <email>            Turn two-factor off and sign the account out everywhere
  user:delete       --email <email> --confirm <email>
                                               Delete an account (a data-deletion request). Refused while
                                               they are the last owner of a workspace others use

Limits JSON: {"maxMembers": 10, "maxGuests": 50}. Leave a key out for no limit.`;

const OPTIONS = {
  id: { type: 'string' },
  name: { type: 'string' },
  'owner-email': { type: 'string' },
  email: { type: 'string' },
  plan: { type: 'string' },
  limits: { type: 'string' },
  status: { type: 'string' },
  out: { type: 'string' },
  in: { type: 'string' },
  confirm: { type: 'string' },
  'with-credentials': { type: 'boolean' },
  help: { type: 'boolean' },
} as const;

function need(value: string | undefined, flag: string): string {
  if (!value) throw new AdminError(`--${flag} is required`);
  return value;
}

function limitsFrom(raw: string | undefined) {
  if (raw === undefined) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new AdminError('--limits must be JSON, e.g. {"maxMembers": 10}');
  }
  return parseLimits(parsed);
}

export async function runAdmin(argv: string[]): Promise<unknown> {
  const [command, ...rest] = argv;
  const { values: o } = parseArgs({ args: rest, options: OPTIONS, strict: true });
  if (!command || o.help || command === 'help') return { usage: USAGE };

  switch (command) {
    case 'health':
      return health();

    case 'workspace:list':
      return { workspaces: await listWorkspaces() };

    case 'workspace:get': {
      const id = need(o.id, 'id');
      return { workspace: await getWorkspaceInfo(id), members: await workspaceMembers(id) };
    }

    case 'workspace:create': {
      const limits = limitsFrom(o.limits);
      return createWorkspaceFor({
        name: need(o.name, 'name'),
        ownerEmail: need(o['owner-email'], 'owner-email'),
        ...(o.plan !== undefined ? { plan: o.plan } : {}),
        ...(limits ? { limits } : {}),
      });
    }

    case 'workspace:status':
      return { workspace: await setStatus(need(o.id, 'id'), need(o.status, 'status')) };

    case 'workspace:plan': {
      const id = need(o.id, 'id');
      const current = await getWorkspaceInfo(id);
      const plan = o.plan === undefined ? current.plan : o.plan || null;
      return { workspace: await setPlan(id, plan, limitsFrom(o.limits) ?? current.limits) };
    }

    case 'workspace:export': {
      const data = await exportWorkspace(need(o.id, 'id'), { withCredentials: o['with-credentials'] ?? false });
      if (!o.out) return data;
      writeFileSync(o.out, JSON.stringify(data));
      const rows = Object.values(data.tables).reduce((n, t) => n + t.length, 0);
      return { file: o.out, workspaceId: data.workspace.id, users: data.users.length, rows };
    }

    case 'workspace:import': {
      const file = need(o.in, 'in');
      let data;
      try {
        data = JSON.parse(readFileSync(file, 'utf8'));
      } catch (err) {
        throw new AdminError(`Could not read ${file}: ${(err as Error).message}`);
      }
      return importWorkspace(data);
    }

    case 'workspace:delete': {
      const id = need(o.id, 'id');
      if (o.confirm !== id) throw new AdminError('Pass --confirm with the same id to delete a workspace and all its data');
      return deleteWorkspace(id);
    }

    case 'user:reset-link':
      return passwordResetLink(need(o.email, 'email'));

    case 'user:verify-email':
      return markEmailVerified(need(o.email, 'email'));

    case 'user:2fa-reset':
      return resetTwoFactor(need(o.email, 'email'));

    case 'user:delete': {
      const email = need(o.email, 'email');
      if (o.confirm !== email) throw new AdminError('Pass --confirm with the same email to delete an account');
      return deleteUserByEmail(email);
    }

    default:
      throw new AdminError(`Unknown command "${command}".\n\n${USAGE}`);
  }
}

/** Entry point used by src/main.ts. Returns the process exit code. */
export async function adminMain(argv: string[]): Promise<number> {
  try {
    const result = await runAdmin(argv);
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    return 0;
  } catch (err) {
    const known = err instanceof AdminError || (err as { code?: string }).code?.startsWith('ERR_PARSE_ARGS');
    process.stdout.write(JSON.stringify({ error: (err as Error).message }) + '\n');
    if (!known) console.error(err);
    return 1;
  }
}
