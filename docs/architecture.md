# Architecture

Drippy is one TypeScript codebase with as few moving parts as possible. A self-hosted install is
one container image, Postgres, and a folder or bucket for attachments.

```
browser ── HTTP + WebSocket ──▶ api  ─┐
                                      ├──▶ Postgres (data, job queue, change notifications)
                                worker┘    file storage (a volume, or an S3-compatible bucket)
```

## Repository layout

```
apps/api           Fastify server, background worker and migrations
  src/main.ts        entry point; the first argument picks the role: api | worker | migrate
  src/server.ts      builds the Fastify app, auth hook, error handler, route registration
  src/routes/        one file per area (auth, workspaces, structure, settings, tasks, …)
  src/auth/          sessions, single-use tokens, two-factor (TOTP) and secret sealing
  src/lib/           errors, live updates, email
  src/data/          the data layer: scoped(), access checks, metadata, invites
  src/mcp/           the MCP server for AI assistants and its OAuth sign-in
  src/db/schema.ts   every table (Drizzle)
  drizzle/           generated SQL migrations
  test/              integration tests against a real Postgres
apps/web           React + Vite single-page app
  src/pages/         one component per screen
  src/components/    List view, Board view, task panel, filters, field editors
  src/lib/           API client, React Query hooks, view logic (filter, sort, group)
packages/shared    Code used by both apps: request schemas (zod), permissions, Drips, field types
integrations/      n8n nodes (npm package) and the Make app; outside the pnpm workspace, each ships on its own
```

## One image, three roles

The Docker image runs `node --import tsx src/main.ts <role>`:

| Role | What it does |
| --- | --- |
| `api` (default) | Serves `/api/*`, the WebSocket at `/api/w/:ws/live`, and the built web app |
| `worker` | Runs background and scheduled jobs from the queue |
| `migrate` | Applies database migrations and exits |

`api` and `worker` also apply pending migrations on start unless `MIGRATE=false`. To scale, run
more copies of either role; the API is stateless.

## Postgres does the infrastructure work

- **Data**: everything, including customisation (see [Data model](data-model.md)).
- **Job queue**: [pg-boss](https://github.com/timgit/pg-boss), in its own `pgboss` schema. One
  hourly job deletes expired sessions and sign-in tokens; `storage-gc` deletes files; `digest`
  runs every half hour and emails the daily digest to people for whom it is 8 AM (`src/data/digest.ts`).
- **Live updates**: after every change the API records an activity row and calls
  `pg_notify('drippy_changes', …)`. Each API copy holds one `LISTEN` connection and forwards events
  to the browsers connected for that workspace. Events only say *what* changed (topic and ids); the
  browser refetches through the normal API, so permission checks always apply. Guests receive the
  topic without ids.

There is no Redis or Valkey. Add one only when measured load needs it.

## Tenant isolation

Many workspaces share one database, so keeping them apart is the most important property of the
code. It is enforced in two layers:

1. **The data layer.** Route code never imports the database client. It gets a handle from
   `scoped(workspaceId)` (`apps/api/src/data/scoped.ts`), whose `select`, `one`, `insert`,
   `update` and `delete` always add `workspace_id = $workspace` and always set it on inserts.
2. **The database.** Every link between tenant tables is a composite foreign key on
   `(workspace_id, id)`. Even a buggy query cannot make a task point at another workspace's
   List, status or parent task.

`apps/api/test/isolation.test.ts` enforces both: it calls every route against another workspace's
ids, tries cross-workspace inserts through the data layer, checks that every table except
`users`, `sessions`, `auth_tokens` and `workspaces` has `workspace_id`, and fails if a route file imports
the raw database client (only `routes/auth.ts`, which touches global tables, may).

Postgres row-level security is a planned second guard, not part of v1.

## Queries that stay fast as data grows

- **Trees in one query.** Subtasks nest to any depth and "waits on" links can chain, so walking them
  uses recursive SQL (`descendantsOf`, `ancestorIds` in `src/data/subtasks.ts`, `reaches` in
  `src/data/dependencies.ts`): one round trip whatever the depth. They filter `workspace_id` by hand
  on every step, since they go through `ws.raw`, and use `UNION` so bad data with a loop still ends.
- **Set-based writes.** Moving a task tree, renumbering task IDs and removing a deleted tag each run
  as one `UPDATE` (a `CASE` or an array expression), not one statement per row.
- **One rule set, many tasks.** `updateTask()` in `src/routes/tasks.ts` is the single place a task
  change is checked and saved. `PATCH /tasks/:id` and the bulk route both call it, so rights,
  required fields, Drips and notifications behave the same; the bulk route reads each List's
  settings once per request (`metaMemo`).

## Requests, step by step

1. `onRequest` hook: reads the `drippy_session` cookie and loads the user (or `null`).
2. The route calls `access(req)`, which loads the caller's membership, role and, for guests, the
   Lists they can see and edit (`src/data/access.ts`). Not a member → `404`, so a workspace's
   existence is never revealed.
3. The route checks a permission (`a.require('tasks.create')`) or List access
   (`a.loadList(id, 'edit')`), validates the body with a shared zod schema, and works through
   `a.ws` (the scoped handle).
4. Changes are logged with `record()`, which writes the activity row and publishes the live event.

## Accounts and email

- **Passwords** are hashed with Argon2. **Sessions** are random cookie tokens; only their SHA-256 is
  stored.
- **Email** (`src/lib/mailer.ts`) goes over SMTP when `SMTP_URL` is set. It is sent without making the
  request wait, so a slow mail server never breaks sign-up. Without SMTP, each email is written to the
  log. Templates are plain text in `src/lib/emails.ts`.
- **Single-use tokens** (`src/auth/tokens.ts`, table `auth_tokens`) carry email verification, password
  reset and the step between password and two-factor code. Only their SHA-256 is stored; a new one
  replaces the old one of the same kind.
- **Two-factor** (`src/auth/twoFactor.ts`, `src/auth/totp.ts`) is TOTP (RFC 6238) with ten recovery
  codes. The secret is sealed with AES-256-GCM under `DRIPPY_SECRET_KEY` (`src/auth/crypto.ts`).
  Turning it on, changing the password and resetting it sign out other sessions, and send a security
  notice by email.
- **Google sign-in** (`src/auth/google.ts`) is the OpenID Connect code flow with PKCE, done entirely
  by the server: state and verifier sit in a short-lived cookie scoped to `/api/auth/google`, the
  code is traded for an access token, and the userinfo endpoint names the account (`users.google_sub`).
  No Google library is needed.

## Files

`src/lib/storage.ts` stores attachments in a folder (`STORAGE_DIR`, a Docker volume) or an
S3-compatible bucket (`S3_BUCKET`), streaming uploads through a size limit so nothing large is held
in memory. Downloads always go through the API's permission check; there are no public or signed
URLs. Deleting an `attachments` row, directly or by cascade, fires a trigger that queues the file in
`storage_garbage`; the worker's `storage-gc` job deletes queued files every ten minutes.

## API tokens and webhooks

- **API tokens** (`src/data/apiTokens.ts`): the `onRequest` hook reads `Authorization: Bearer drp_…`,
  finds the token by its SHA-256, and signs the request in as the token's owner, remembering the one
  workspace it belongs to. `access()` refuses any other workspace (`404`), and `requireUser()` refuses
  account routes, so a leaked token can never touch more than one workspace.
- **Webhooks** (`src/data/webhooks.ts`): `record()`, which logs every change, also writes one
  `webhook_deliveries` row per active webhook that wants that event, in the same request. The worker
  claims due rows with `FOR UPDATE SKIP LOCKED` (safe with several workers), POSTs them signed with
  HMAC-SHA256, and reschedules failures with backoff. No extra queue service is needed.
- With `WEBHOOK_ALLOW_PRIVATE=false`, webhook URLs that resolve to private or local addresses are
  refused when saved and again before each delivery.

## AI assistants (MCP)

`src/mcp/` serves an MCP server at `POST /api/mcp` with the official TypeScript SDK, stateless (a fresh
server per request, nothing kept between requests). It accepts only API tokens. Each tool calls the
REST routes in-process with `app.inject()` and the caller's own token, so permissions, guest shares,
read-only workspaces, notifications, webhooks and the activity log behave exactly as in the app; the
MCP code reads no workspace data itself. Drippy is also the OAuth authorization server for it (`src/mcp/oauth.ts`):
assistants register themselves, the person allows one workspace on `/oauth/authorize`, and the code
is exchanged for an ordinary API token. See [AI assistants](assistants.md).

## Notifications and search

After a task or comment changes, `notify()` (`src/data/notifications.ts`) works out who should
hear about it (mentions, new assignees, the assignees and creator), drops the actor, anyone not in
the workspace and guests who cannot see the task, writes one `notifications` row per person, and
publishes a `notifications` event that only those people's sockets receive. Assignments and
mentions also go out by email, without making the request wait.

Search is plain `ILIKE` over task titles and descriptions and List names, limited to what the caller
can see. It is fast enough for tens of thousands of tasks per workspace; a `pg_trgm` index or full
text search can come when a workspace outgrows it.

## Import and export

Format readers live in `src/data/importers.ts` and are pure: text in, plain rows out, so a new
source is one function plus a test. `src/routes/importExport.ts` matches those rows to the List
(statuses, members, custom fields, parents), reports what it could not match, and inserts
everything in one transaction in batches of 500. `src/lib/csv.ts` is a small RFC 4180 reader and
writer, so no CSV dependency is needed. The workspace export reuses `exportWorkspace` from the admin
commands and strips anything secret.

## Web app

React 19, React Router and TanStack Query. Each screen reads through hooks in `src/lib/queries.ts`.
Task edits are optimistic (the cache changes first and rolls back on error). Filters, sort and
grouping are applied in the browser (`src/lib/viewlogic.ts`) to all tasks of the List, which is
fast for thousands of tasks; long lists use `content-visibility` so off-screen rows cost little.
Drag and drop uses dnd-kit.

Styling is one plain stylesheet, `src/styles.css`, built on CSS custom properties, with a light and
a dark set; see [Design system](design.md). Fonts are bundled, not loaded from a CDN.

## Small choices that save pain later

- **UUIDv7 ids** (Postgres 18's `uuidv7()`), so records sort by creation time.
- **Fractional position keys** (`fractional-indexing`), stored with `COLLATE "C"`. Moving a task
  writes only that task's row.
- **Settings are data**, attached to a Space or List; the nearest wins.
