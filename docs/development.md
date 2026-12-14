# Development

## Prerequisites

- Node 24 and pnpm 12 (`corepack enable` gives you the pinned pnpm)
- Docker, for Postgres

## First run

```bash
pnpm install
```

```bash
cp .env.example .env
```

```bash
docker compose up -d db
```

```bash
pnpm dev
```

`pnpm dev` starts the API on <http://localhost:3000> (it applies migrations on start) and the web
app on <http://localhost:5173>, which proxies `/api` and the WebSocket to the API. Both reload on
save. To run the background worker too:

```bash
pnpm --filter @drippy/api dev:worker
```

## Commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | API and web app with reload |
| `pnpm test` | Unit tests for `packages/shared` and `apps/web`, and API integration tests (need the `db` container) |
| `pnpm typecheck` | Type-checks every package |
| `pnpm build` | Builds the web app |
| `pnpm db:generate` | Writes a migration from schema changes |
| `pnpm db:migrate` | Applies migrations to `DATABASE_URL` |
| `docker compose build` | Builds the production image |

## Tests

Tests run against a real Postgres. Each run drops and recreates a `drippy_test` database on the
`db` container (override with `TEST_DATABASE_URL`), applies migrations, and drives the API with
Fastify's `inject`, no network needed.

| File | Covers |
| --- | --- |
| `test/isolation.test.ts` | Every route against another workspace's ids; database-level foreign keys; guard rails on the code |
| `test/permissions.test.ts` | Roles as data, owner safety, invites, client guest visibility and edit rights |
| `test/tasks.test.ts` | Ordering, custom field validation, status inheritance and remapping, Drips, moving tasks, history |
| `test/required.test.ts` | Required custom fields on create and on status change |
| `test/estimates.test.ts` | Time estimates: limits, updates, subtasks, moves, history, guests, Drip |
| `test/taskids.test.ts` | Task IDs: numbering, prefixes, the Drip, moves between Spaces, lookups and visibility |
| `test/dependencies.test.ts` | Dependencies: linking, loops, the hard block, visibility, rescheduling, task search |
| `test/closed.test.ts` | The Closed status: defaults, status-set rules, remapping on edit, reset and move, views, guests, and migration `0002` |

Unit tests need no database and run in milliseconds:

| File | Covers |
| --- | --- |
| `packages/shared/src/shared.test.ts` | Status-set rules, view config defaults, custom field values, required fields, durations and estimate totals, Drips |
| `apps/web/src/lib/viewlogic.test.ts` | What a view shows: hiding closed tasks and their subtasks, filters, sorting, grouping |

Keep view logic in `apps/web/src/lib/viewlogic.ts` (plain functions), not in components, so it can be
tested this way.

Add a test with every behaviour change. Any new route goes into the `attacks()` list in the
isolation test.

## Database changes

1. Edit `apps/api/src/db/schema.ts`.
2. A new tenant table needs a `workspace_id` column, an entry in `TENANT_TABLES`, and composite
   `(workspace_id, id)` foreign keys to other tenant tables (use the `wsFk` and `wsUnique` helpers).
3. Run `pnpm db:generate`, read the SQL it writes to `apps/api/drizzle/`, and commit it.
4. Migrations must keep the previous version working (add columns before using them, drop them a
   release later), so upgrades need no downtime.
5. Update [Data model](data-model.md).

## Adding an API route

1. Put the request schema in `packages/shared/src/schemas.ts`.
2. In the route: `const a = await access(req)`, check permission or List access, `parse()` the
   body, use `a.ws` for data, and call `record()` after a change.
3. Add it to the isolation test and to [API reference](api.md).

## Code style

TypeScript strict mode everywhere. Prefer plain functions and data over classes and frameworks.
Keep comments for the *why*.
