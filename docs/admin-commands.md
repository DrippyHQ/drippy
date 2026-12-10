# Admin commands

`drippy admin` runs one operator command against the database and exits. It is for whoever runs the
server: a self-hoster, the Drippy Console's agent, or Drippy Cloud staff. Members of a workspace can never
reach these commands; there is no HTTP route to them. Anyone who can run a command in the container can.

Every command prints one JSON object on stdout. On failure it prints `{"error": "..."}` and exits with code 1,
so scripts can check the exit code and read the message.

## Running them

With Docker Compose (the image's entrypoint takes the role as its first argument):

```bash
docker compose run --rm api admin health
docker compose run --rm api admin workspace:list
```

In development:

```bash
pnpm --filter @drippy/api exec tsx src/main.ts admin workspace:list
```

`admin` never applies migrations. Run `migrate` on purpose, after a backup.

## Commands

| Command | Options | Prints |
| --- | --- | --- |
| `health` | | `{ ok, version }` after checking the database |
| `workspace:list` | | Every workspace with `status`, `plan`, `limits` and `seats` |
| `workspace:get` | `--id` | One workspace and its members with their roles |
| `workspace:create` | `--name`, `--owner-email`, optional `--plan`, `--limits` | The workspace, and either `ownerUserId` (the email already has an account, now owner) or `inviteLink` (an owner invite, valid 14 days) |
| `workspace:status` | `--id`, `--status active\|read_only\|suspended` | The workspace |
| `workspace:plan` | `--id`, optional `--plan`, `--limits` | The workspace. Options left out keep their value; `--plan ""` clears the plan name |
| `workspace:export` | `--id`, optional `--out <file>`, `--with-credentials` | The export itself, or a summary when `--out` is given |
| `workspace:import` | `--in <file>` | What was restored: row counts, users created and matched |
| `workspace:delete` | `--id`, `--confirm <same id>` | `{ deleted }`. Removes the workspace and all its data; user accounts stay |
| `user:reset-link` | `--email` | `{ email, link, expiresInMinutes }`: a password reset link to hand over yourself, for servers without email or a lost inbox |
| `user:verify-email` | `--email` | `{ email, emailVerified: true }`. Marks the address as confirmed |
| `user:2fa-reset` | `--email` | Turns two-factor off and signs the account out everywhere. Check who is asking first |
| `user:delete` | `--email`, `--confirm` (the same email) | `{ deleted, deletedWorkspaces }`. Deletes the account for a data-deletion request, the same as deleting it under Your account. Refused while the person is the last owner of a workspace other people use |

## Status

| Status | Members can | API answer otherwise |
| --- | --- | --- |
| `active` | Everything their role allows | |
| `read_only` | Read only | `423` with code `workspace_read_only` on any change |
| `suspended` | Nothing | `423` with code `workspace_suspended` on every request |

Drippy Cloud uses `read_only` after a failed payment's grace period and `suspended` for abuse or after
cancellation. Self-hosters can use them to freeze a workspace before a move.

## Plan limits

`--limits` takes JSON. A key left out means no limit.

```json
{ "maxMembers": 10, "maxGuests": 50 }
```

- `maxMembers` counts members (any role that is not a guest role) plus pending member invites.
- `maxGuests` counts guests plus pending guest invites.
- Going over a limit refuses the new invite, or the role change from guest to member, with `402` and code
  `plan_limit`. Lowering a limit never removes anyone.

`--plan` is a free-form name such as `free` or `team`, stored for display. The limits are what is enforced.

## Export and import

An export is one JSON file holding the workspace row, every row of its tables exactly as stored, and the
accounts those rows mention.

- Without `--with-credentials` the accounts carry no password hashes. Use this for a customer's own download.
- With `--with-credentials` they do, so people can still sign in after a move between servers or cells.
- Two-factor settings never travel, because they are sealed with the old server's `DRIPPY_SECRET_KEY`.
  People who had it on sign in with their password after a move and turn it on again.
  Treat that file as a secret.

An import keeps every id and runs in one transaction, so it either restores everything or nothing.

- It refuses a workspace id that already exists on this server.
- Accounts are matched by email. Someone who already has an account here keeps it, and the workspace's rows
  are pointed at it. Anyone else gets a new account (with no password if the export had no credentials).

To move a workspace: set it `read_only`, export with credentials, import on the target, check it, then
delete it on the source.

Format (version 1):

```json
{
  "format": "drippy-workspace",
  "version": 1,
  "appVersion": "0.1.0",
  "exportedAt": "2026-12-09T12:00:00.000Z",
  "withCredentials": false,
  "workspace": { "id": "…", "name": "…", "status": "active", "plan": null, "limits": {} },
  "users": [{ "id": "…", "email": "…", "name": "…", "created_at": "…" }],
  "tables": { "roles": [], "members": [], "…": [] }
}
```

Import into a server on the same or a newer Drippy version. Migrations only add things for at least one
release, so an older export still fits.

## Health endpoint

`GET /api/health` returns `{ "ok": true, "version": "0.1.0" }` after a database check, and fails when the
database is unreachable. Set `DRIPPY_VERSION` in the image to report the release tag instead of the package
version.
