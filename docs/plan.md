# Drippy plan: one open repo with an `ee/` folder

Status: **proposal, waiting for Rishabh's review.** No code moves until it is approved.
Written 9 December 2026. It replaces the "separate private drippy-cloud repo runs the cloud" part of the
[Drippy Cloud & Console plan](https://claude.ai/artifact/3Hj3VKqapBRPapfMDyRHNg) and updates the
[founding plan](https://claude.ai/artifact/YSE9GFK23NijDPKTXRDuHF).

## In one paragraph

Drippy becomes one public monorepo, like Cal.com was from 2021 to 2026. Almost everything is open source
under AGPL-3.0. Features sold to businesses live in an `ee/` folder under a commercial licence: the code
is public, but using it in production needs a paid plan on Drippy Cloud or a licence key when
self-hosting. Drippy Cloud runs this same codebase with `ee/` turned on. The private `drippy-cloud` repo
shrinks to a **licence server** that sells and checks self-hosting keys. The marketing site is a separate
project.

## What Cal.com did, and what happened to it

| Topic | Cal.com | What Drippy takes |
| --- | --- | --- |
| Code layout | One public monorepo: AGPL core, enterprise code in `ee` folders under the "Cal.com Commercial License" | Same: AGPL core, `ee/` under the Drippy Commercial License |
| Self-host unlock | `CALCOM_LICENSE_KEY` in `.env`, bought per deployment from their console; production keys and separate development keys | Same shape: `DRIPPY_LICENSE_KEY`, one per deployment, free development keys |
| Payments | Stripe for their own plans (per seat, yearly discount) and for the licence | Razorpay (decided), per workspace, cards and UPI Autopay |
| Marketing site | Not part of the app; cal.com marketing pages are a separate project | Separate site (see "Marketing site") |
| Integrations | An "App Store" inside the repo: each integration is a package with a manifest | Same idea for Drippy integrations (see "Integrations") |
| 2026 | **Cal.com ended this model.** In April 2026 it moved its commercial code to a private repo and re-released the public code as **Cal.diy** under MIT, with Teams, Organizations, Workflows, Routing Forms, SSO/SAML, Insights and admin features removed. Running two codebases needed parallel CI (53 vs 62 workflows) and back-porting security fixes both ways. [Source](https://cal.com/pt-BR/blog/cal-diy-open-source-to-closed-source) | Keep the `ee/` boundary so clean that the choice can be revisited without a painful split. Publish the "always free" list (below) so self-hosters know what will never be taken away |

Lesson: the open-core model works for growth but has real upkeep. Cal.com kept it for five years. Drippy
should go in knowing that, and keep `ee/` small.

## The repo

```
drippy/                         public, main is the default branch
  apps/api                      AGPL: Fastify API and worker
  apps/web                      AGPL: React app
  packages/shared               AGPL: schemas, permissions, Drips, field types
  ee/                           Drippy Commercial License
    LICENSE
    billing/                    Razorpay subscriptions, Billing page, GST invoices, grace period
    cloud/                      multi-tenant management: plans and limits, staff (superadmin) with 2FA,
                                audit log viewer, workspace suspend/delete, signup rules
    sso/                        SAML and OIDC sign-in (later)
    access/                     custom access control: custom roles beyond the built-in ones
    drips/                      Custom Drips (config-only on shared cloud)
    audit/                      audit log for workspace admins
    license/                    checks DRIPPY_LICENSE_KEY; the only place that decides "is ee on"
  docs/
  LICENSE                       AGPL-3.0, says that ee/ is under its own licence
```

Rules:

- **The core never imports from `ee/`.** `ee/` plugs in through a small set of hooks (routes, settings
  pages, permission checks, billing events). A build with `ee/` deleted must still pass its tests. CI
  checks both.
- **One switch.** `ee/license` answers "which ee features are on?". Cloud turns all of them on by setting
  `DRIPPY_CLOUD=true` with its own key; self-hosters get what their key allows. Without a key, ee code is
  present but inactive, and the app runs as the full community edition.
- **Same image everywhere.** One Docker image; features differ by key, not by build.

## Always free (published on day one, never moved)

Everything a team needs to run its work stays AGPL, free and unlimited when self-hosted:

- Workspaces, Spaces, lists, tasks, subtasks, statuses, custom fields, views (list, board, calendar),
  comments, mentions, attachments, notifications, search, the REST API and live updates.
- Built-in roles and client guest access.
- Drips that ship with Drippy.
- Import and export of your own data, and the `drippy admin` operator commands.
- Self-hosting with no user, workspace or task limits.

**Paid (ee):** Custom Drips, custom access control (custom roles), SSO, audit log for admins, advanced
reporting, and everything that runs a hosting business (billing, staff tools, multi-tenant management).

The line is published in `docs/editions.md` and on the pricing page. Features may move from paid to free,
never the other way.

## Licences and contributions

- Core: AGPL-3.0 (unchanged).
- `ee/`: a short "Drippy Commercial License": read, modify and test freely; production use needs a Drippy
  Cloud plan or a valid licence key. Have a lawyer write it; Cal.com's and similar licences are a model,
  not something to copy.
- **Contributions need a CLA, not only the DCO.** Drippy ships ee code combined with the AGPL core. To
  offer that combination under commercial terms, Drippy must hold enough rights in every contributor's
  core code. The DCO only confirms a contributor may submit under the project's licence; a CLA (for
  example via CLA Assistant) grants Drippy the right to also license it commercially. Switch before the
  first outside contribution. Keep the DCO sign-off too; it is cheap.
- Only the Drippy team writes `ee/` code at first.

## What happens to drippy-cloud

| Built in drippy-cloud (phase 2) | Goes to |
| --- | --- |
| Razorpay subscriptions, webhooks, Billing page, GST invoices, grace period (`cloud/billing.ts`, `routes/billing.ts`, Billing and Invoice pages) | `drippy/ee/billing`, billing workspaces directly instead of through cells |
| Staff with 2FA, audit log, staff admin page (`cloud/staff.ts`, `routes/admin.ts`, `totp.ts`, `crypto.ts`) | `drippy/ee/cloud` (staff) and `ee/audit`. Core gets 2FA for everyone (it is basic security, so free) |
| Plans and limits (`cloud/plans.ts`) | `drippy/ee/cloud`; limits already exist in core (`workspace:plan`) |
| Cells and cloud workspaces (`cloud/workspaces.ts`) | Not needed at first: Drippy Cloud is one multi-tenant deployment of the app, where signup creates a workspace directly. Cells come back only if one deployment outgrows a single database |
| Console API, web UI, agent, protocol, self-host installer, S3 backups | Kept as the **self-host Console** for people who run several instances or want browser upgrades and backups. Moves to a public AGPL repo (`DrippyHQ/drippy-console`) or into `drippy/apps/console`. Not needed for a single self-hosted instance, which uses Docker Compose and the docs |
| Accounts, sessions, set-password links | Stay in the Console |

drippy-cloud then holds only the **licence server**:

- Customers sign in, buy a self-host plan (Razorpay), and get keys per deployment. Development keys are
  free.
- `POST /v1/licenses/check` answers which features a key unlocks and until when.
- Keys are signed (Ed25519), so a Drippy server can verify a key offline. It checks in once a day to pick
  up renewals and revocations, and keeps working for 14 days if the licence server is unreachable. No
  workspace data is ever sent, only the key, the version and a seat count.

Build the licence server only when the first self-hoster wants to pay. Until then, Drippy Cloud is the
only way to get ee features.

## Licence-key UX for self-hosters

1. Admin opens **Settings → License** (or reads `docs/editions.md`).
2. Clicks **Get a key**, which opens the licence server; pays; copies the key.
3. Pastes it into Settings → License, or sets `DRIPPY_LICENSE_KEY`. Features turn on without a restart.
4. Settings → License shows plan, seats, renewal date, and the last successful check.
5. Expired key: a banner for 14 days, then ee features switch off. **Data is never locked or deleted**;
   core features keep working.

## Drippy Cloud

- Runs the public code with `ee/` on, on AWS Mumbai (ap-south-1): app containers, Postgres (RDS),
  S3 for files and backups.
- Signup creates a workspace on Free; upgrading uses `ee/billing` with Razorpay. Pricing stays flat per
  workspace (founding plan). Prices are still to be set.
- The grace rules stay: 14 days to read-only, then 30 days before a person decides on deletion.

## Marketing site

Separate from the app, as Cal.com does: `drippy.app` (or the final domain) for the landing page, pricing,
the always-free list, docs links, changelog and blog. A static site (Astro, or a hosted builder) on
Cloudflare Pages or Vercel. `app.drippy.app` is Drippy Cloud. Keep it in its own repo,
`DrippyHQ/website`, so marketing changes never touch app releases.

## Integrations as an app store

Integrations live in `packages/integrations/<name>` with a manifest (name, icon, settings, permissions
asked for). Workspace admins switch them on from an Integrations page, like Drips. First ones: the MCP
server, n8n and Make (already in the founding plan), then Slack and Google Calendar. Community
integrations are AGPL and welcome; paid ones, if any, go in `ee/`.

## Community

- **Bounties** for well-scoped issues (Algora or GitHub Sponsors), labelled `bounty`, with clear
  acceptance tests. A cheap way to get contributors once the repo is public.
- Good-first-issue labels, a short CONTRIBUTING, and the CLA bot.

## Roadmap

| Step | What | Why |
| --- | --- | --- |
| 1 | Approve this plan; pick the CLA; lawyer drafts the ee licence | Needed before outside contributions or ee code |
| 2 | Trademark check for "Drippy" in India (class 9 and 42) and the main export markets; then file | Before marketing spend |
| 3 | Pilot agencies (3 to 5) on Drippy Cloud, free during the pilot | Real usage decides the paid line and prices |
| 4 | Move billing, plans, staff and audit from drippy-cloud into `drippy/ee`; add `ee/license` (cloud key only) | The cloud runs from the public repo |
| 5 | Trust basics: email verification, password reset, 2FA for everyone, a public status page, DPDP Act 2023 notices and a data processing agreement, data deletion on request | Agencies will ask before paying |
| 6 | Importers from ClickUp, Asana and Trello (via their exports or APIs) | The fastest way for an agency to switch |
| 7 | Agency features: client portal (guests see their projects), billable time tracking, approvals on tasks and files | What the first audience pays for |
| 8 | Marketing site, always-free page, pricing | Ready for launch |
| 9 | Public launch: open the repo, launch post, Product Hunt and communities, bounties | Growth |
| 10 | Licence server in drippy-cloud, when self-hosters ask to pay | Not before it is needed |
| Later | Self-host Console as its own repo; SSO; Dedicated plans; partner accounts | Phase 3 of the old plan |

## Open decisions for Rishabh

1. **Go with `ee/` at all**, knowing Cal.com itself left this model in 2026? The alternative is to keep
   the paid cloud code private (the current drippy-cloud setup), which is simpler to run.
2. **CLA instead of DCO-only** for all contributions (recommended), and which CLA (Apache-style
   individual and corporate CLA via CLA Assistant is the common choice).
3. **The always-free list above**: anything to add or move to paid before it is published.
4. **Self-host Console**: keep it as a separate public repo (recommended), fold it into the drippy
   monorepo, or park it.
5. **Cells**: drop them for now and run Drippy Cloud as one multi-tenant deployment (recommended).
6. **Prices** for Drippy Cloud plans and for self-host keys.
7. **Marketing site tool and domain.**
