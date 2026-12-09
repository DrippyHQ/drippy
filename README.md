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
Before you put it on a server, read [Self-hosting](docs/self-hosting.md).

## Documentation

- [Self-hosting](docs/self-hosting.md): install, settings, upgrades, backups
- [Development](docs/development.md): run it locally, tests, migrations
- [Architecture](docs/architecture.md): how the pieces fit, and tenant isolation
- [Data model](docs/data-model.md): every table, and how settings are inherited
- [Permissions and guests](docs/permissions.md): roles, permissions, client guests
- [API reference](docs/api.md): every route and live updates
- [Changelog](CHANGELOG.md)

## Develop

Node 24, pnpm 12 and Docker.

```bash
pnpm install
```

```bash
docker compose up -d db
```

```bash
pnpm dev
```

The web app runs on <http://localhost:5173>. More in [Development](docs/development.md).

## How it fits together

```
apps/api         Fastify API, worker and migrations: one image, three roles (api | worker | migrate)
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

## v1 scope

Workspace › Space › Folder › List › Task with subtasks · tasks in several Lists ·
statuses and 8 custom field types · List and Board views with filters, sort and grouping ·
comments and history · roles and permissions as data · client guests with view or edit access ·
live updates.

Next: attachments (S3-compatible storage), notifications inbox, @mentions, webhooks, REST API tokens,
CSV import and export, Google sign-in.

## License

[AGPL-3.0](LICENSE). Contributions use the DCO; see [CONTRIBUTING.md](CONTRIBUTING.md).
