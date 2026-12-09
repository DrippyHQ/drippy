# Architecture

Drippy is one TypeScript codebase with as few moving parts as possible. A self-hosted install is
one container image and Postgres.

```
browser ── HTTP + WebSocket ──▶ api  ─┐
                                      ├──▶ Postgres (data, job queue, change notifications)
                                worker┘
```

## Repository layout

```
apps/api           Fastify server, background worker and migrations
  src/main.ts        entry point; the first argument picks the role: api | worker | migrate
  src/server.ts      builds the Fastify app, auth hook, error handler, route registration
  src/routes/        one file per area (auth, workspaces, structure, settings, tasks, …)
  src/data/          the data layer: scoped(), access checks, metadata, invites
  src/db/schema.ts   every table (Drizzle)
  drizzle/           generated SQL migrations
  test/              integration tests against a real Postgres
apps/web           React + Vite single-page app
  src/pages/         one component per screen
  src/components/    List view, Board view, task panel, filters, field editors
  src/lib/           API client, React Query hooks, view logic (filter, sort, group)
packages/shared    Code used by both apps: request schemas (zod), permissions, Drips, field types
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
- **Job queue**: [pg-boss](https://github.com/timgit/pg-boss), in its own `pgboss` schema. v1 has one
  hourly job that deletes expired sessions. Notifications, webhooks and imports will run here.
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
`users`, `sessions` and `workspaces` has `workspace_id`, and fails if a route file imports the raw
database client (only `routes/auth.ts`, which touches global tables, may).

Postgres row-level security is a planned second guard, not part of v1.

## Requests, step by step

1. `onRequest` hook: reads the `drippy_session` cookie and loads the user (or `null`).
2. The route calls `access(req)`, which loads the caller's membership, role and, for guests, the
   Lists they can see and edit (`src/data/access.ts`). Not a member → `404`, so a workspace's
   existence is never revealed.
3. The route checks a permission (`a.require('tasks.create')`) or List access
   (`a.loadList(id, 'edit')`), validates the body with a shared zod schema, and works through
   `a.ws` (the scoped handle).
4. Changes are logged with `record()`, which writes the activity row and publishes the live event.

## Web app

React 19, React Router and TanStack Query. Each screen reads through hooks in `src/lib/queries.ts`.
Task edits are optimistic (the cache changes first and rolls back on error). Filters, sort and
grouping are applied in the browser (`src/lib/viewlogic.ts`) to all tasks of the List, which is
fast for thousands of tasks; long lists use `content-visibility` so off-screen rows cost little.
Drag and drop uses dnd-kit.

## Small choices that save pain later

- **UUIDv7 ids** (Postgres 18's `uuidv7()`), so records sort by creation time.
- **Fractional position keys** (`fractional-indexing`), stored with `COLLATE "C"`. Moving a task
  writes only that task's row.
- **Settings are data**, attached to a Space or List; the nearest wins.
