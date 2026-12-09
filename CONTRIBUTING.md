# Contributing to Drippy

Thanks for helping. Drippy is AGPL-3.0 and will stay that way.

## Sign your commits (DCO)

We use the [Developer Certificate of Origin](https://developercertificate.org/), not a CLA.
Add a `Signed-off-by` line to every commit to confirm you have the right to submit it:

```bash
git commit -s
```

## Ground rules

- **Keep it simple.** Add a dependency, service or abstraction only when something needs it today.
- **Every tenant query goes through `scoped()`** (`apps/api/src/data/scoped.ts`). Route code never imports the raw database. New tables carry `workspace_id`, join `TENANT_TABLES`, and link to other tenant tables with composite `(workspace_id, id)` foreign keys. The isolation tests check all of this.
- **Customisation is data.** Statuses, fields, views, roles and Drips are rows, not code.
- **Original work only.** Don't copy another product's name, branding, screens, copy or assets. If you work or worked at a competitor, don't bring its code or documents.

## Keep the docs current

Docs live in [`docs/`](docs/README.md) and change in the same pull request as the code. If your
change adds or alters a route, table, permission, Drip, setting, environment variable or command,
update the matching doc and add a line under `[Unreleased]` in [CHANGELOG.md](CHANGELOG.md).
A pull request without its doc update isn't finished.

## Running the tests

```bash
docker compose up -d db
pnpm test
```
