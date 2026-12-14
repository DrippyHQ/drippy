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
| `pnpm test` | Shared and web unit tests plus API integration tests (requires Postgres 18) |
| `pnpm test:e2e` | Builds the web app and runs the Chromium workflow suite (requires Postgres 18 and Chromium) |
| `pnpm typecheck` | Type-checks every package |
| `pnpm build` | Builds the web app |
| `pnpm db:generate` | Writes a migration from schema changes |
| `pnpm db:migrate` | Applies migrations to `DATABASE_URL` |
| `docker compose build` | Builds the production image |

## Tests

Tests run against a real Postgres. Each run drops and recreates a `drippy_test` database on the
`db` container (override with `TEST_DATABASE_URL`), applies migrations, and drives the API with
Fastify's `inject`, no network needed. **Use a disposable database only.** The browser suite
uses the same reset procedure. Give concurrent runs different database names.

### Phase 1 workflows

Install the Playwright browser once, then run the browser suite from the repository root.

```bash
pnpm --filter @drippy/api exec playwright install chromium
pnpm test:e2e
```

Alternatively, set `CHROMIUM_EXECUTABLE_PATH` to an existing compatible Chromium executable.
The suite starts the built app on a random loopback port, connects live updates, and uses a
new browser context and workspace for each test. It covers desktop and phone layouts, keyboard
capture, required fields, dashboard totals, reminders in Asia/Kolkata, timers, duplication,
checklists and recovery. Run it separately from the default Vitest suites.

For targeted checks without a browser, run these commands from the repository root.

```bash
pnpm --filter @drippy/api test my-work.test.ts productivity.test.ts trash.test.ts
pnpm --filter @drippy/web test work.test.ts
pnpm --filter @drippy/shared test checklist.test.ts
```

### API test files

| File | Covers |
| --- | --- |
| `test/isolation.test.ts` | Every route against another workspace's ids; database-level foreign keys; guard rails on the code |
| `test/permissions.test.ts` | Built-in roles fixed in code, owner safety, invites, client guest visibility and edit rights |
| `test/tasks.test.ts` | Ordering, custom field validation, status inheritance and remapping, Drips, moving tasks, history |
| `test/account.test.ts` | Email verification, password reset and change, two-factor sign-in and recovery codes, account admin commands, invite emails |
| `test/inbox.test.ts` | Who is notified of what (guests only for tasks they can see), read state, email setting, search and its guest filter |
| `test/attachments.test.ts` | Upload, download headers, size limit, guest rights, file clean-up after deletes |
| `test/integrations.test.ts` | API tokens (one workspace only, follow the owner's role), webhook permissions, signed delivery, retries, private-address check |
| `test/avatars.test.ts` | Profile photos: who can see them, replacing, removing, type and size limits |
| `test/accounts.test.ts` | Leaving a workspace, deleting an account (confirmation, last-owner rule, what stays), `user:delete` |
| `test/my-work.test.ts` | Assignment visibility, personal settings, revoked shares and recent tasks |
| `test/productivity.test.ts` | Checklist persistence, permissions, bulk edits, repeating tasks and tree recovery |
| `test/trash.test.ts` | Concurrent restores, independent deletions, links, blockers, notifications and timers |
| `test/overview.test.ts` | Space overview counts, members only |
| `test/admin.test.ts` | Operator commands: workspace status, plan limits, export and import |

Tests never send email: without `SMTP_URL`, emails land in an in-memory `outbox` (`src/lib/mailer.ts`)
that tests read links from. In development the same emails are printed in the API log, so you can
open a verification or reset link from there.

GitHub Actions (`.github/workflows/ci.yml`) runs the type check, the tests against Postgres 18 and
the web build on every pull request.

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

In the web app, use the colour tokens from [Design system](design.md) rather than raw colours, and
check new screens in both the light and dark theme (the button at the foot of the sidebar).
