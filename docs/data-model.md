# Data model

All tables are defined in [`apps/api/src/db/schema.ts`](../apps/api/src/db/schema.ts). Ids are
UUIDv7. Every table except the four global ones carries `workspace_id`, and every link between
tenant tables is a composite foreign key on `(workspace_id, id)`.

## Global tables

| Table | Purpose |
| --- | --- |
| `users` | One row per person: email (unique, lower-case), name, Argon2 password hash, `email_verified_at`, and two-factor: `totp_secret` (sealed with `DRIPPY_SECRET_KEY`), `totp_enabled_at`, `recovery_codes` (SHA-256 of each unused code), `notify_by_email` (master switch), `email_prefs` (JSON: which notification kinds email, and `digest`), `time_zone` and `digest_sent_at` for the daily digest, `avatar_key` (profile photo in file storage, under `avatars/<user id>/`) |
| `sessions` | Signed-in sessions. `id` is the SHA-256 of the cookie token; the token is never stored |
| `auth_tokens` | Single-use tokens: `verify_email` (48 hours), `reset_password` (1 hour) and `login_2fa` (the 10-minute gap between password and code; dies after 5 wrong codes). `id` is the SHA-256 of the token |
| `workspaces` | The tenant. One row per workspace |

## Access

| Table | Purpose |
| --- | --- |
| `roles` | The roles members point at. `kind` is `member` or `guest`. `system_key` marks the four built-in roles, whose permissions come from code; `permissions` applies only to a row without a `system_key` |
| `members` | Links a user to a workspace with one role. Unique per (workspace, user) |
| `guest_shares` | What a guest member can see: a Space, Folder or List, and whether they can edit |
| `invites` | Pending invites: email, role, guest shares to grant, SHA-256 of the link token, expiry (14 days) |

## Hierarchy

```
Workspace
└── Space            spaces
    ├── Folder       folders (parent_folder_id lets folders nest)
    │   └── List     lists.folder_id
    └── List         lists.folder_id is null
        └── Task     tasks.list_id
            └── Subtask   tasks.parent_task_id (any depth; a subtask lives in its parent's List)
```

Spaces, Folders and Lists have `position` (fractional key) and `archived`. Deleting a Space or
Folder deletes everything inside it.

## Settings (metadata)

| Table | Attached to | Purpose |
| --- | --- | --- |
| `statuses` | Space or List (`scope_type`, `scope_id`) | Ordered workflow states, each with a colour and a category: `todo`, `active` or `done` |
| `field_defs` | Space or List | Custom fields: `type` and `config` (options for dropdown and labels) |
| `tags` | Space | Tags shared by every List in the Space: `name` (unique per Space, ignoring case), `color`, `position` |
| `drips` | Space | Feature toggles: one row per (Space, key) that differs from the default |
| `views` | List | Saved views: `type` (`list`, `board` or `calendar`) and `config` (filters, sort, group-by, show subtasks) |

**Inheritance: the nearest scope wins.** A List with its own (non-archived) statuses uses them;
otherwise it uses its Space's. Custom fields add up: a List shows its Space's fields plus its own.

When a status set changes, tasks whose status no longer applies move to the closest match: same
name, then same category, then the first status. Removed statuses are archived, not deleted, so
history still resolves.

New Spaces get four statuses: To do, In progress, With client, Done. New Lists get a List view
and a Board view grouped by status.

## Work

| Table | Purpose |
| --- | --- |
| `personal_tasks` | Per-user task favorites, recent opens, daily focus and reminders. Excluded from shared downloads |
| `tasks` | Shared checklist, `trash_root` and `trashed_at` for recoverable task trees. Title, description, `status_id`, `priority` (`urgent`, `high`, `normal`, `low` or null), `due_date`, `assignee_ids` (uuid array), `custom_values` (JSONB keyed by field id), `tag_ids` (uuid array of the Space's tags), `recurrence` (JSONB repeat rule or null), `position` |
| `task_followers` | Who follows a task (`following = true`), and who unfollowed on purpose (`false`, so being assigned again doesn't re-follow) |
| `task_dependencies` | `task_id` waits on `depends_on_id` (any task in the workspace, any List). No self-links; loops are refused by the API |
| `time_entries` | Time a person spent on a task: `spent_on` (day), `seconds`, optional `note`. A running timer has `started_at` and `seconds` null; a partial unique index allows one per person per workspace |
| `task_lists` | Shows a task in extra Lists without copying it (needs the "Tasks in several Lists" Drip). The task's home List stays `tasks.list_id` |
| `comments` | Plain-text comments. Only the author can edit; the author or anyone with `members.manage` can delete |
| `activity` | Append-only log of every change: actor, object, action, change. Shown as task history |

Indexes cover workspace + List + position, task parents, assignees (GIN), tags (GIN) and custom values (GIN).

A deleted tag is taken off every task (`array_remove`). A task that moves to a List in another
Space keeps only the tags that Space has (none, since tags belong to one Space).

## Custom field types

| Type | Stored value |
| --- | --- |
| `text` | string (max 5,000 chars) |
| `number` | number |
| `date` | ISO date or date-time |
| `dropdown` | one option id |
| `labels` | array of option ids |
| `person` | array of user ids |
| `checkbox` | boolean |
| `url` | http or https URL |

Values are validated against the field on every write (`validateFieldValue` in
`packages/shared/src/fields.ts`). Sending `null` removes a value. Deleting a field keeps its
values on tasks but stops showing them.

## Migrations

Generated by drizzle-kit into `apps/api/drizzle/`. See [Development](development.md#database-changes).

## Notifications

| Table | Purpose |
| --- | --- |
| `notifications` | One person's inbox: `user_id` (recipient), `actor_id`, `task_id`, `kind` (`assigned`, `mentioned`, `commented`, `status_changed`), `data` (e.g. `commentId`, `statusName`), `read_at`. Deleted with the task, and when the person leaves the workspace |

## Files

| Table | Purpose |
| --- | --- |
| `attachments` | A file on a task: `name`, `content_type`, `size`, `uploaded_by`, and `storage_key` (`<workspace id>/<attachment id>` in the folder or bucket) |
| `storage_garbage` | Global. Storage keys of deleted attachments. A statement trigger on `attachments` fills it however the rows go (directly or by cascade from a task, List, Space or workspace); the worker deletes the files and then the rows |

Workspace exports (`drippy admin workspace:export`) carry the `attachments` rows but not the files:
copy the workspace's folder (`<storage>/<workspace id>/`) alongside the export.

## Integrations

| Table | Purpose |
| --- | --- |
| `api_tokens` | Personal API tokens: owner, name, `prefix` (first characters, for telling them apart), SHA-256 of the token, `last_used_at`, optional `expires_at`. One workspace each |
| `webhooks` | `url`, `events` (empty for all), sealed signing `secret`, `active`, `failures` (failed deliveries in a row; switches off at 20) |
| `oauth_clients` | Global. AI assistants that registered for OAuth sign-in (RFC 7591): `name`, `redirect_uris`, `used_at`. Unused ones are removed after a week |
| `oauth_codes` | Global. One-time sign-in codes (SHA-256 as `id`) for a user and workspace: `client_id`, `redirect_uri`, PKCE `code_challenge`, `expires_at` (5 minutes) |
| `webhook_deliveries` | One event on its way to one webhook: `event`, `payload`, `state` (`pending`, `delivered`, `failed`), `attempts`, `next_attempt_at`, `last_status`, `last_error`. Kept 30 days |
