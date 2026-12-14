# Drippy

Open-source work management for agencies. Spaces, Folders, Lists and tasks; your own statuses and
custom fields; List, Board and Calendar views; built-in roles; client guests who see only what you share;
and an MCP server so Claude and other AI assistants can work with your tasks.
Every feature is in this repository. Licensed AGPL-3.0.

## Run it

You need Docker.

```bash
docker compose up -d
```

Open <http://localhost:3000> and create an account. The first workspace is yours.

A self-hosted Drippy is one image (started as the API and again as the worker) plus Postgres, and a
volume (or an S3-compatible bucket) for attachments.
Before you put it on a server, read [Self-hosting](docs/self-hosting.md).

## Documentation

- [Self-hosting](docs/self-hosting.md): install, settings, upgrades, backups
- [Development](docs/development.md): run it locally, tests, migrations
- [Architecture](docs/architecture.md): how the pieces fit, and tenant isolation
- [Design system](docs/design.md): colours, type, themes and the components that carry them
- [Data model](docs/data-model.md): every table, and how settings are inherited
- [Permissions and guests](docs/permissions.md): roles, permissions, client guests
- [API reference](docs/api.md): every route and live updates
- [AI assistants (MCP)](docs/assistants.md): connect Claude and other assistants
- [Editions](docs/editions.md): what is always free, and what Drippy Cloud adds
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
apps/api         Fastify API, worker, migrations and admin commands: one image, four roles (api | worker | migrate | admin)
apps/web         React + Vite + TanStack Query
packages/shared  Permissions, Drips, field types and request schemas used by both
integrations/    n8n nodes and the Make app, published on their own
```

- **Postgres does everything.** Data, the job queue (pg-boss), and live updates (LISTEN/NOTIFY → WebSocket).
  No Redis or Valkey.
- **Tenant isolation, twice over.** All tenant data goes through `scoped(workspaceId)`, which adds the
  workspace filter to every query. Underneath, composite `(workspace_id, id)` foreign keys stop any row
  from pointing at another workspace's data. `apps/api/test/isolation.test.ts` tries every route
  against another workspace's ids and checks it gets nothing.
- **Metadata-driven.** Statuses (per Space, a List can override), custom fields (8 types), saved views,
  and Drips (per-Space feature toggles) are all rows in the database. Roles are four built-in ones.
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

Workspace › Space › Folder › List › Task with subtasks at any depth · Space tags · tasks in several Lists ·
statuses and 8 custom field types · List, Board and Calendar views with filters, sort and grouping ·
repeating tasks · dependencies · comments and history · four built-in roles · client guests with view or edit access ·
time tracking · bulk edits from List view · a Ctrl K quick actions menu · live updates · works on phones.

Accounts: email verification, password reset, and two-factor sign-in (authenticator app plus
recovery codes) for everyone. Invites go out by email when a mail server is set up.

Collaboration: an Inbox for assignments, @mentions, comments and status changes, with tabs; follow any
task; choose which of these also come by email, or get one daily digest; profile photos; and search
across tasks and Lists. Each Space has an overview with simple counts and charts.

Your data: leave a workspace, or delete your account (and `drippy admin user:delete` for deletion
requests).

Files: attach files to tasks, stored on a volume or in any S3-compatible bucket.

Integrations: a REST API with personal API tokens, and signed webhooks with retries, for n8n, Make,
Zapier or your own code. Ready-made [n8n nodes and a Make app](integrations/README.md) are in
`integrations/`.

Moving in and out: CSV export of any List, import from CSV, Asana, ClickUp and Trello, and a full
workspace export for owners.

Sign-in: email and password, or Google when the server sets up an OAuth client.

## License

[AGPL-3.0](LICENSE). Contributions use the DCO; see [CONTRIBUTING.md](CONTRIBUTING.md).
