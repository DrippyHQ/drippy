# Changelog

All notable changes to Drippy. Each change updates this file in the same commit.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Fixed
- Moving a task to another List keeps its status again: a status with the same name, then the same
  category, so a Closed task stays Closed (it went to the List's first status). Single and bulk moves.
- The Closed-status backfill in migration 0016 names the new status "Closed (hidden)" in a set that
  already has a status called "Closed", so names stay distinct.
- The "required field" error on a status change reads "… before changing the status".
- Closed tasks no longer show in List, Board and Calendar views that are not grouped by status: the
  List page now uses the same view logic (`buildGroups`) the unit tests cover.
- A monthly repeating task due on the 29th, 30th or 31st goes back to that day after a shorter month
  (31 Jan, 28 Feb, 31 Mar) instead of staying on the 28th from then on; the same for yearly tasks on
  29 February.
- Finishing a repeating task twice at the same moment (a double click, or two people) creates one next
  task, not two.
- Menus (workspace switcher, Space options, assignee and label pickers) now close on a click outside
  them or on Escape, not only when the mouse leaves, so they work with touch and the keyboard.
- Board columns share the width, so four status columns fit on a laptop screen instead of the last
  one being cut off.
- The "Download workspace export" button no longer stretches across its card.

### Changed
- The List bulk bar sends one request for the whole selection (`POST /tasks/bulk`,
  `/tasks/bulk-delete`) instead of one per task. Single and bulk updates share one `updateTask()`.
- Subtask trees, parent chains and "waits on" loop checks are each one recursive query, and moving a
  task tree or renumbering task IDs is one `UPDATE`, instead of a query per level or per row.
- API tests: test sign-ups no longer turn names with spaces into invalid emails, and the isolation
  test uses the dependency and search routes that exist (it was skipped before).
- The web app follows the new design system: warm paper and ink with one teal accent, Bricolage
  Grotesque titles and Inter text, a light sidebar with icons, the "Fill-up drop" logo and favicon,
  status pills with a drop that fills as work moves from To do to Done, and a dashed ring on client
  guests' avatars. See [Design system](docs/design.md).

### Added
- My Work opens at the workspace home. See assignments across Lists, pin today's focus, save
  favorites, revisit the last 15 tasks and start or stop the workspace timer.
- Quick capture opens with C or the sidebar button. Choose a List, assignees, priority and due
  date and fill any required fields without leaving the current page.
- Tasks now support shared checklists, duplication and personal in-app reminders with one-hour snooze.
  Duplicating copies the task details and resets checklist progress. Subtasks, comments, attachments,
  time logs, dependencies and repeat schedules stay on the original.
- Single and bulk task deletion move task trees to Trash. Undo for ten seconds or restore from Trash
  later. Running timers stop on deletion. Migration 0018 adds the new storage.
- Quick actions menu (Ctrl K or Cmd K): new task, switch view, Assigned to me, show or hide closed
  tasks, import, go to the Inbox, a Space overview or a List, and open a task by ID or name.
- List view: a ▸ subtask tree with Expand all, row checkboxes with a bar to change many tasks at once
  (status, assign to me, due date, delete), a Time column (logged / estimate), a `*` on required field
  columns, and a "New task" button in the page header.
- A "Show closed · N" toggle in the view toolbar, and empty states that say why nothing shows.
- Space tags (the new Tags Drip, on by default): a `tags` table per Space and `tasks.tag_ids`, tag chips
  in List view, a tag picker in the task panel that can add new tags, a Tags section in Space
  settings, and a Tag filter. Migration `0017_space_tags`.
- Subtasks at any depth. Drag a row right in List view to nest it under the row above, or left to move
  it out; the task panel has "Move to top level". `PATCH /tasks/:id` takes `parentTaskId`. Moving,
  repeating, CSV export and import all carry the whole tree.
- An MCP server at `/api/mcp`, so Claude and other AI assistants can search, read, create and update
  tasks, assign people, comment and log time, as the person who connected them. Sign-in is OAuth with
  a consent page that picks the workspace; each connection is an API token you can revoke. Settings →
  AI assistants shows how to connect. See [AI assistants](docs/assistants.md).
- [Editions](docs/editions.md): the always-free list, and what Drippy Cloud adds.
- `integrations/n8n`: the `n8n-nodes-drippy` package, with a Drippy node (tasks, comments, Lists,
  search) and a Drippy Trigger that checks webhook signatures. `integrations/make`: a Make custom app with
  task and comment modules and a Watch Events trigger. See [integrations](integrations/README.md).
- Space overview: click a Space's name for open, overdue, due-this-week and done counts, and bars for
  tasks by status, open tasks per person and by priority. Advanced reporting stays out of core.
- Delete your account under Your account (type your email, plus password and two-factor code), and
  `drippy admin user:delete` for data-deletion requests. Workspaces only you were in go too; the last
  owner of a shared workspace has to hand it over first. Leave a workspace from the workspace menu.
- Profile photos: upload one under Your account (PNG, JPEG, WebP or GIF, up to 2 MB). It shows on
  task rows, cards, comments and the People page, only to people who share a workspace with you.
- Follow a task: followers hear about its comments and status changes. The creator, assignees,
  people mentioned and commenters follow automatically; a Follow button in the task panel switches it.
- Email choices per kind of notification (assigned, mentions, comments, status changes) and a daily
  digest: one email at 8 AM in your own time zone instead of one per event. Set under Your account.
- Inbox tabs: All, Unread, Mentions and Assigned to me (`?kind=` on the notifications API).
- An "Assigned to me" chip on List, Board and Calendar, and "Me" as an assignee filter value. Saved in
  a view, it shows each person their own tasks.
- Time tracking: start and stop a timer on a task, or add time by hand ("1h 30m", with a day and note).
  The task panel shows each entry and the total, List and Board rows show ◷ with the time logged, and
  a running timer stays visible in the sidebar and phone top bar. Members only; client guests don't
  see time. Webhook events `task.time_logged` and `task.time_removed`. No rates or billing.
- Phone layout: a top bar with a menu button opens the sidebar as a drawer; Board columns snap one at a
  time as you swipe; the Calendar becomes an agenda of the month's days with tasks; the task panel, page
  headers and tables fit a narrow screen.
- Task dependencies: mark a task as waiting on others (any List). The task panel shows "Waiting on" and
  "Blocking", rows show ⧗ with the number of unfinished blockers, and finishing a blocked task asks first.
  Loops are refused. Webhook events `task.dependency_added` and `task.dependency_removed`.
- Repeating tasks: every N days, weeks (on chosen weekdays), months or years. Finishing one creates the
  next, with its subtasks, due on the next date; a ↻ marks them in List and Board views.
- Dark theme, switched from the foot of the sidebar and remembered in the browser; it follows the
  system setting until you choose.
- Sign in with Google (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`): links to the account with the same
  email or creates one without a password; two-factor still applies. Accounts made this way can set a
  password under Your account.
- View-only guest shares: guests can now be given "Can view", "Can view and comment" or "Can edit
  tasks" per Space, Folder or List. Existing shares keep commenting.
- Email over SMTP (`SMTP_URL`, `MAIL_FROM`). Without a mail server, emails and their links are written to
  the API log.
- Email verification: new accounts get a confirmation link. With `REQUIRE_EMAIL_VERIFICATION` (on by default
  when SMTP is set up), creating a workspace waits for it. Existing accounts count as verified.
- Password reset by email, and changing the password from the new **Your account** page.
- Two-factor sign-in for every account: an authenticator app (TOTP) plus ten one-time recovery codes. Secrets
  are encrypted with `DRIPPY_SECRET_KEY`.
- Security notice emails when a password or two-factor setting changes.
- Invites are emailed.
- Inbox: notifications when you are assigned, @mentioned, or a task you own or are assigned gets a
  comment or a new status. Assignments and mentions are also emailed (switch off under Your account).
  Live unread count in the sidebar.
- @mentions in comments, with a picker after typing `@`.
- Search across task titles, descriptions and List names, from the sidebar. Guests only find what is
  shared with them.
- Attachments on tasks: upload by button or drag and drop, image thumbnails, up to `MAX_UPLOAD_MB` (25 MB by
  default). Stored in the new `files` volume, or an S3-compatible bucket (`S3_*`). Files of deleted
  attachments, tasks, Lists and workspaces are removed by the worker.
- Personal API tokens (`Authorization: Bearer drp_…`), each limited to one workspace, from the new
  Integrations page.
- Webhooks: signed (`Drippy-Signature`) JSON events for every change, chosen per webhook, with retries
  for about a day, a delivery log and a ping button. New `integrations.manage` permission for owners
  and admins. `WEBHOOK_ALLOW_PRIVATE` controls private-network targets.
- Calendar view: tasks on a month grid by due date; drag a task to another day or from the "No due
  date" tray, and add a task on a day.
- CSV export of a List (tasks, subtasks, statuses, assignees, custom fields), safe to open in a
  spreadsheet.
- Import into a List from Drippy or any CSV, Asana CSV, ClickUp CSV and Trello JSON, with a preview
  of what will be created and what could not be matched (statuses by name, people by email or name,
  custom fields by column name, Trello checklists and Asana/ClickUp parents as subtasks). Up to 5,000
  tasks per file. New webhook event `list.imported`.
- Workspace data export for owners (Integrations page): the `workspace:export` format without
  credentials, tokens, invites or webhook secrets.
- Admin commands `user:reset-link`, `user:verify-email` and `user:2fa-reset`.
- CI on GitHub Actions: type check, tests against Postgres 18, and the web build.
- Documentation in `docs/`: self-hosting, development, architecture, data model, permissions and
  guests, API reference.
- `drippy admin` operator commands (`health`, `workspace:list|get|create|status|plan|export|import|delete`)
  run from the container, with no HTTP route. See `docs/admin-commands.md`.
- Workspace `status` (`active`, `read_only`, `suspended`) and plan limits on members and guests.

### Changed
- Roles are the four built-in ones (Owner, Admin, Member, Client guest), with permissions fixed in code.
  Creating, editing and deleting roles is removed, and so is the `roles.manage` permission; the Roles
  page now shows what each role can do. Custom roles are a Drippy Cloud feature. A migration resets the
  built-in rows to their standard permissions.
- The repository moved to [DrippyHQ/drippy](https://github.com/DrippyHQ/drippy).
- Guests can no longer list a workspace's roles or a Space's Drips (`404`).

## [0.1.0] - 2026-12-09

First version.

### Added
- Workspace › Space › Folder (nestable) › List › Task, with one level of subtasks.
- Tasks in several Lists (behind the "Tasks in several Lists" Drip).
- Statuses per Space with optional per-List override; tasks remap when a status set changes.
- Custom fields: text, number, date, dropdown, labels, person, checkbox, URL.
- Drips (per-Space feature toggles): priority, due dates, subtasks, custom fields, tasks in several
  Lists, client guests.
- List and Board views with saved filters, sort and grouping; drag and drop.
- Comments and per-task history.
- Roles and permissions stored as data; four built-in roles.
- Client guests with view or edit access to shared Spaces, Folders or Lists.
- Invite links.
- Live updates over WebSocket via Postgres LISTEN/NOTIFY.
- Background worker on a Postgres job queue (pg-boss).
- Tenant isolation through a workspace-scoped data layer and composite foreign keys, with tests.
- One container image (api, worker, migrate roles) and a Docker Compose file.
