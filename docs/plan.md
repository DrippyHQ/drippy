# Drippy plan: public core, private fork for paid and cloud code

Status: **proposal, waiting for Rishabh's review.** No code moves until it is approved.
Written 9 December 2026. Rishabh chose this model the same day, over an `ee/` folder in the public repo.
It replaces the "separate private drippy-cloud repo runs the cloud" part of the
[Drippy Cloud & Console plan](https://claude.ai/artifact/3Hj3VKqapBRPapfMDyRHNg) and updates the
[founding plan](https://claude.ai/artifact/YSE9GFK23NijDPKTXRDuHF).

## In one paragraph

Drippy has two repos. The **public core** (`DrippyHQ/drippy`) stays AGPL-3.0 and has no paid code in
it. A **private fork** of it (recommended: `DrippyHQ/drippy-cloud`) adds everything that is paid or
runs the hosting business: Custom Drips, custom roles, SSO, the admin audit log, Razorpay billing, staff
tools and multi-tenant cloud management, plus the licence server when self-hosters want to pay. Drippy
Cloud runs the private fork. This is what Cal.com does since April 2026. It gives the cleanest
separation, and the cost is keeping the fork merged with the core.

## What Cal.com does

| Topic | Cal.com | What Drippy takes |
| --- | --- | --- |
| Code layout | Until April 2026: one public repo with `ee` folders. Since then: commercial code in a private repo, public code re-released as **Cal.diy** under MIT with enterprise features removed. [Source](https://cal.com/pt-BR/blog/cal-diy-open-source-to-closed-source) | Start directly with the private-fork model, so nothing has to be split later |
| Cost of two codebases | Parallel CI (53 vs 62 workflows) and back-porting security fixes both ways | Keep the fork's changes to core files tiny (see "Keeping the fork in sync") |
| Payments | Stripe, per seat, for Cal.com plans and enterprise licences | Razorpay (decided), flat per workspace, cards and UPI Autopay |
| Marketing site | Separate from the app | Separate site (see "Marketing site") |
| Integrations | An "App Store": each integration a package with a manifest | Same idea, in the public core |

## The two repos

```
DrippyHQ/drippy            public, AGPL-3.0, main is the default branch
  apps/api                 Fastify API and worker
  apps/web                 React app
  packages/shared          schemas, permissions, Drips, field types
  packages/integrations/   one package per integration

DrippyHQ/drippy-cloud      private, a git fork of drippy (upstream = DrippyHQ/drippy)
  everything above, kept identical to upstream, plus:
  apps/console, apps/agent the Console and agent (already built in phase 2)
  ee/                      Drippy Commercial License, never published
    billing/               Razorpay subscriptions, Billing page, GST invoices, grace period
    cloud/                 plans and limits, staff (superadmin) with 2FA, staff audit log,
                           workspace suspend/delete, signup rules
    access/                custom roles beyond the built-in ones
    drips/                 Custom Drips (config-only on shared cloud)
    audit/                 audit log for workspace admins
    sso/                   SAML and OIDC sign-in (later)
    mcp/                   the MCP server for Claude and other assistants
    license/               licence keys for paid self-hosting (later)
  ee/register.ts           the one file that wires ee/ into the core's start-up
  license-server/          sells and checks self-host keys (only when needed)
```

Rules:

- **Paid code lives under `ee/` wherever it can.** Where it has to reach into the core (routes,
  settings pages, permission checks, sign-in, limits), the fork edits core files directly. Each such
  edit is kept small and marked with a `// drippy-cloud:` comment so it is easy to find at merge time.
- **The core works on its own.** It never refers to `ee/` and has no hooks for it, so the public build
  is complete and fully tested.
- **One image per edition.** The public repo builds the community image. The private repo builds the
  Drippy Cloud image (and, later, the enterprise image for paying self-hosters).

## What lives where

Rule: **what a single team needs to get its work done goes in drippy. Selling, operating at scale and
enterprise control go in drippy-cloud.**

| drippy (public, AGPL) | drippy-cloud (private fork) |
| --- | --- |
| Workspaces, Spaces, lists and the rest of the hierarchy | Custom Drips |
| Tasks, subtasks, views (list, board, calendar) | Custom access control (custom roles) |
| Custom fields and statuses | SSO (SAML, OIDC) |
| Comments, mentions, attachments, notifications, search | Audit logs (admin and staff) |
| Built-in roles and client guests | Cloud signup and multi-tenant management |
| Built-in Drips | Razorpay billing, plans and limits, GST invoices, grace period |
| REST API, webhooks, live updates | Staff superadmin with 2FA |
| n8n and Make, other integrations | MCP server |
| Importers (ClickUp, Asana, Trello) and export | Drippy Console and agent (fleet upgrades, backups, installer) |
| Sign-up, password reset, email verification, 2FA for every user | Advanced reporting |
| Docker Compose self-hosting and `drippy admin` commands | |
| Docs | Licence server and the enterprise image |

Items that need a call (the rule doesn't settle them):

- **2FA for every user** goes in drippy. It is basic account security, so locking it behind a plan
  would hurt self-hosters. Only the staff-only 2FA policy stays in the fork.
- **The Console and agent** move to drippy-cloud, which drops the earlier idea of a public self-host
  Console. A single self-hosted instance still upgrades with Compose and backs up with
  `drippy admin workspace:export` and its own database dumps. That is enough for one team, but the docs
  must say so clearly.
- **Agency features** (client portal, billable time, approvals) are what agencies pay for, but by the
  rule they are "a single team getting work done". Recommended: the client portal goes in drippy (it
  builds on guests), billable time and approvals go in drippy-cloud as paid features. This is Rishabh's
  call.
- **Advanced reporting** is not in the list Rishabh saw. Recommended: drippy-cloud, with simple
  counts and charts in drippy.

## Hooks live in the fork, not the core

Rishabh decided (9 December 2026) that the hooks and plugin slots the paid code needs live in the
private fork, not in the public core. The core stays free of anything that exists only to serve the
paid edition.

**The cost:** the fork patches core files (the route list, the settings menu, the permission check,
the sign-in flow, the migration runner), so a weekly upstream merge will conflict whenever the core
changes one of those files. Expect a few conflicts most weeks, more during big core refactors.

To keep that manageable:

- Patch each core file in one small, clearly marked block (`// drippy-cloud: start` …
  `// drippy-cloud: end`), and call into `ee/` from there rather than writing logic inline.
- Keep the patched files few. CI in the fork lists every core file that differs from upstream, so the
  list stays visible.
- If one file keeps conflicting, revisit the decision for that one spot: a single generic hook in the
  core can be cheaper than resolving the same conflict every week.

## Keeping the fork in sync

- **Upstream first.** Fixes and features that are not paid go to the public repo first and reach the
  fork by merge. Never fix a core bug only in the fork.
- **Merge cadence.** Merge upstream `main` into the fork's `main` **every week**, and **the same day**
  for a security fix. A bot (a scheduled GitHub Action) opens the merge PR; CI must pass before it is
  merged. Small, frequent merges stay easy; monthly ones do not.
- **CI in the fork runs both test suites**: the core tests, then the `ee/` tests. A merge PR is only
  merged when both pass.
- **Track drift.** CI lists the core files the fork has changed against upstream, with the number of
  marked blocks in each. Review the list monthly and shrink it where possible.
- **Releases.** The core tags a version; the fork tags the same version plus a suffix
  (`1.4.0` → `1.4.0-cloud.1`) after merging it, so it is always clear which core a cloud build contains.
- **Migrations.** Core and `ee/` migrations live in separate folders with separate history tables, so
  they never collide.

## The repo: why drippy-cloud, and the one catch

drippy-cloud is the natural home: it is already private and already holds the billing, staff and
audit code. **The catch:** drippy-cloud was created with SHA-256 git object ids, and the core repo uses
SHA-1. Git cannot merge histories between the two formats, so the current drippy-cloud cannot become a
fork of the core as it is.

Recommended fix:

1. Rename the current repo to `drippy-cloud-legacy` and archive it after the move.
2. Create a new private `DrippyHQ/drippy-cloud` as a copy of the core (SHA-1), with the core added as
   the `upstream` remote.
3. Move the phase-2 code into its `ee/` folder (table below), wiring it into the core with small
   marked patches instead of the Console's own server.

## What happens to the phase-2 code in drippy-cloud

| Built in drippy-cloud (phase 2) | Goes to |
| --- | --- |
| Razorpay subscriptions, webhooks, Billing page, GST invoices, grace period (`cloud/billing.ts`, `cloud/razorpay.ts`, `routes/billing.ts`, Billing and Invoice pages, migration 0003) | Fork `ee/billing`, billing workspaces directly instead of through cells |
| Staff with 2FA, staff audit log, admin page (`cloud/staff.ts`, `routes/admin.ts`, `totp.ts`, `crypto.ts`) | Fork `ee/cloud` and `ee/audit`. The TOTP code also goes to the core, because 2FA for every user is basic security and stays free |
| Plans and limits (`cloud/plans.ts`) | Fork `ee/cloud`, patched into the core's limit checks. Prices are still placeholders (Team ₹2,999, Business ₹7,999) |
| Cells and cloud workspaces (`cloud/workspaces.ts`, migration 0002) | Dropped for now. Drippy Cloud is one multi-tenant deployment of the app, where signup creates a workspace directly. Cells come back only if one database is outgrown |
| Console API, web UI, agent, protocol, installer, S3 backups | Stay in drippy-cloud as the Console, for running Drippy Cloud and, later, for enterprise customers with several instances. No public self-host Console |
| Console accounts, sessions, set-password links | Stay with the Console in drippy-cloud |

## Licences and contributions

- Core: AGPL-3.0 (unchanged).
- Fork `ee/`: a "Drippy Commercial License" written by a lawyer. Never published as source.
- **A CLA is required, not optional.** Drippy Cloud runs the AGPL core combined with private code and
  serves it over the network. AGPL section 13 would require offering that combined source to cloud
  users, unless Drippy holds the rights to license the core differently. That is only true if every
  outside contributor signs a CLA that grants Drippy those rights. So: CLA Assistant with an
  Apache-style individual and corporate CLA, in place **before the first outside contribution**. Keep
  the DCO sign-off as well. Get the lawyer to confirm this setup.

## Always free (published on day one, never moved)

Everything a team needs to run its work stays in the public core, free and unlimited when self-hosted:

- Workspaces, Spaces, lists, tasks, subtasks, statuses, custom fields, views (list, board, calendar),
  comments, mentions, attachments, notifications, search, the REST API and live updates.
- Built-in roles, client guest access and 2FA.
- Drips that ship with Drippy, and the integrations (except the MCP server).
- Import and export of your own data, and the `drippy admin` operator commands.
- Self-hosting with no user, workspace or task limits.

**Paid (private fork):** Custom Drips, custom roles, SSO, the admin audit log, advanced reporting, the
MCP server, and
everything that runs a hosting business.

The line is published in `docs/editions.md` and on the pricing page. Features may move from paid to
free, never the other way.

## Paid self-hosting (later)

Only when a self-hoster asks to pay:

- The fork builds an **enterprise image**, pulled from a private registry with a customer token.
- It needs a licence key. The licence server in the fork sells keys (Razorpay) and checks them:
  `POST /v1/licenses/check`. Keys are signed (Ed25519) so they verify offline; the server checks in
  once a day and keeps working for 14 days if the licence server is unreachable. No workspace data is
  sent, only the key, the version and a seat count.
- **Settings → License** shows plan, seats, renewal date and last check. An expired key shows a banner
  for 14 days, then paid features switch off. **Data is never locked or deleted.**

## Drippy Cloud

- Runs the fork's image on AWS Mumbai (ap-south-1): app containers, Postgres (RDS), S3 for files and
  backups.
- Signup creates a workspace on Free; upgrading uses `ee/billing` with Razorpay. Pricing stays flat per
  workspace. Prices are still to be set.
- Grace rules stay: 14 days to read-only, then 30 days before a person decides on deletion.

## Marketing site

Separate from the app, as Cal.com does: `drippy.app` (or the final domain) for the landing page,
pricing, the always-free list, docs links, changelog and blog. A static site (Astro, or a hosted
builder) on Cloudflare Pages or Vercel, in its own repo `DrippyHQ/website`. `app.drippy.app` is Drippy
Cloud.

## Integrations as an app store

Integrations live in the public core at `packages/integrations/<name>`, with a manifest (name, icon,
settings, permissions asked for). Workspace admins switch them on from an Integrations page, like
Drips. First ones: n8n and Make, then Slack and Google Calendar. The MCP server is a paid feature in
drippy-cloud (Rishabh, 9 December 2026).

## Community

- **Bounties** for well-scoped public issues (Algora or GitHub Sponsors), with clear acceptance tests.
- Good-first-issue labels, a short CONTRIBUTING, and the CLA bot.

## Roadmap

| Step | What | Why |
| --- | --- | --- |
| 1 | Approve this plan; set up the CLA; lawyer drafts the commercial licence and checks the AGPL setup | Needed before outside contributions or cloud launch |
| 2 | Trademark check for "Drippy" in India (classes 9 and 42) and the main export markets; then file | Before marketing spend |
| 3 | Recreate drippy-cloud as a SHA-1 fork; move billing, plans, staff and audit into its `ee/`; set up the weekly upstream merge | The cloud runs from the fork |
| 4 | Pilot agencies (3 to 5) on Drippy Cloud, free during the pilot | Real usage decides the paid line and prices |
| 5 | Trust basics: email verification, password reset, 2FA for everyone, a public status page, DPDP Act 2023 notices and a data processing agreement, data deletion on request | Agencies will ask before paying |
| 6 | Importers from ClickUp, Asana and Trello | The fastest way for an agency to switch |
| 7 | Agency features: client portal, billable time tracking, approvals on tasks and files | What the first audience pays for |
| 8 | Marketing site, always-free page, pricing | Ready for launch |
| 9 | Public launch: open the repo, launch post, Product Hunt and communities, bounties | Growth |
| 10 | Enterprise image and licence server, when self-hosters ask to pay | Not before it is needed |
| Later | SSO; Dedicated plans; partner accounts | Phase 3 of the old plan |

## Open decisions for Rishabh

1. **Recreate drippy-cloud as a SHA-1 fork** (recommended), or start a new private repo under another
   name and leave drippy-cloud as it is.
2. **CLA**: CLA Assistant with Apache-style individual and corporate CLAs (recommended).
3. **The always-free list above**: anything to add or move to paid before it is published.
4. **The split in "What lives where"**: agency features and advanced reporting, and confirming the
   Console stays private.
5. **Cells**: drop them for now and run Drippy Cloud as one multi-tenant deployment (recommended).
6. **Prices** for Drippy Cloud plans and, later, self-host keys.
7. **Marketing site tool and domain.**
