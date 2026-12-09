# Drippy

Open-source work management for agencies. Spaces, Folders, Lists and tasks; your own statuses,
custom fields and roles; List and Board views; and client guests who see only what you share.
Every feature is in this repository. Licensed AGPL-3.0.

## Run it

You need Docker.

```bash
docker compose up -d
```

Open <http://localhost:3000> and create an account. The first workspace is yours.

A self-hosted Drippy is one image (started as the API and again as the worker) plus Postgres.
Set `POSTGRES_PASSWORD`, `APP_URL` and, behind HTTPS, `SECURE_COOKIES=true` before you put it on a server.

## Develop

Node 24 and pnpm 12.

```bash
pnpm install
docker compose up -d db
pnpm --filter @drippy/api db:migrate
pnpm dev
```

The web app runs on <http://localhost:5173> and proxies `/api` to the API on port 3000.

```bash
pnpm test
```

```bash
pnpm typecheck
```

## How it fits together

```
apps/api         Fastify API, worker, migrations and admin commands: one image, four roles (api | worker | migrate | admin)
apps/web         React + Vite + TanStack Query
packages/shared  Permissions, Drips, field types and request schemas used by both
```

- **Postgres does everything.** Data, the job queue (pg-boss), and live updates (LISTEN/NOTIFY → WebSocket).
  No Redis or Valkey.
- **Tenant isolation, twice over.** All tenant data goes through `scoped(workspaceId)`, which adds the
  workspace filter to every query. Underneath, composite `(workspace_id, id)` foreign keys stop any row
  from pointing at another workspace's data. `apps/api/test/isolation.test.ts` tries every route
  against another workspace's ids and checks it gets nothing.
- **Metadata-driven.** Statuses (per Space, a List can override), custom fields (8 types), saved views,
  roles and permissions, and Drips (per-Space feature toggles) are all rows in the database.
- **Positions** use fractional keys, so reordering writes one row. **Ids** are UUIDv7.

## Running Drippy for other people

Hosting operators (Drippy Cloud, partners, a self-hoster with several teams) manage workspaces with
`drippy admin`: create a workspace for an owner, set it read-only or suspended, set plan limits on members
and guests, and export or import a whole workspace to move or back it up.

```bash
docker compose run --rm api admin workspace:list
```

See [docs/admin-commands.md](docs/admin-commands.md).

## v1 scope

Workspace › Space › Folder › List › Task with subtasks · tasks in several Lists ·
statuses and 8 custom field types · List and Board views with filters, sort and grouping ·
comments and history · roles and permissions as data · client guests with view or edit access ·
live updates.

Next: attachments (S3-compatible storage), notifications inbox, @mentions, webhooks, REST API tokens,
CSV import and export, Google sign-in.

## License

[AGPL-3.0](LICENSE). Contributions use the DCO; see [CONTRIBUTING.md](CONTRIBUTING.md).
