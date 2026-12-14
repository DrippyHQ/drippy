# Changelog

All notable changes to Drippy. Each change updates this file in the same commit.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added
- Comment @mentions with member autocomplete and a persistent, live-updating notification inbox.
  Notifications can be marked read individually or in bulk. Migration `0007_blushing_sentinel`.
- Time tracking with task timers, manual work logs, per-task totals, and a one-active-timer-per-user
  workspace rule. The Time tracking Drip is on by default. Migration `0008_strange_dracula`.
- Documentation in `docs/`: self-hosting, development, architecture, data model, permissions and
  guests, API reference.
- `drippy admin` operator commands (`health`, `workspace:list|get|create|status|plan|export|import|delete`)
  run from the container, with no HTTP route. See `docs/admin-commands.md`.
- Workspace `status` (`active`, `read_only`, `suspended`) and plan limits on members and guests.
- A `closed` status category. Every status set has exactly one Closed status (migration
  `0002_closed_status` adds it to existing sets). Closed tasks, and their subtasks, are hidden from
  List and Board views unless the view's new "Closed" option is on.
- Required custom fields: a task needs a value for them when it is created and whenever its
  status changes. Quick-add asks for them. Migration `0003_required_fields`.
- Time estimates (the "Time estimates" Drip, on by default): type `2h 30m`, `90m` or `1.5`. Parents
  show their subtasks' total next to their own. Shown in List, Board and the task panel, and
  sortable. Migration `0004_time_estimates`.
- Task IDs (the "Task IDs" Drip, off until a Space sets a prefix): tasks get IDs like `MKT-42`,
  shown in List, Board and the task panel (click to copy a link). `/w/:ws/t/MKT-42` opens a task;
  old IDs keep working after a move or a prefix change. Migration `0005_task_ids`.
- Dependencies (the "Dependencies" Drip, on by default): link tasks as blocked by, blocking or
  related, across Lists and Spaces. A task can't be finished while a task blocking it is open, and
  shows a "Blocked" badge. Optional per-Space rescheduling moves waiting tasks' due dates with their
  blocker's. Task search by title or ID for pickers. Migration `0006_task_links`.
- Unit tests for `packages/shared` and the web app's view logic (`pnpm test` runs them).

### Changed
- The repository moved to [DrippyHQ/drippy](https://github.com/DrippyHQ/drippy).
- Guests can no longer list a workspace's roles or a Space's Drips (`404`).
- New tasks never default to the Closed status. A task moved to another List keeps a status of
  the same name, then the same category, instead of falling back to the first status.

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
