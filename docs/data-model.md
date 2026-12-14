# Data model

All tables are defined in [`apps/api/src/db/schema.ts`](../apps/api/src/db/schema.ts). Ids are
UUIDv7. Every table except the three global ones carries `workspace_id`, and every link between
tenant tables is a composite foreign key on `(workspace_id, id)`.

## Global tables

| Table | Purpose |
| --- | --- |
| `users` | One row per person: email (unique, lower-case), name, Argon2 password hash |
| `sessions` | Signed-in sessions. `id` is the SHA-256 of the cookie token; the token is never stored |
| `workspaces` | The tenant. One row per workspace |

## Access

| Table | Purpose |
| --- | --- |
| `roles` | Named permission sets. `kind` is `member` or `guest`. `system_key` marks the four seeded roles |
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
            └── Subtask   tasks.parent_task_id (one level)
```

Spaces, Folders and Lists have `position` (fractional key) and `archived`. Deleting a Space or
Folder deletes everything inside it. Spaces also hold `task_prefix` and `next_task_number` for
[task IDs](#task-ids).

## Settings (metadata)

| Table | Attached to | Purpose |
| --- | --- | --- |
| `statuses` | Space or List (`scope_type`, `scope_id`) | Ordered workflow states, each with a colour and a category: `todo`, `active`, `done` or `closed` |
| `field_defs` | Space or List | Custom fields: `type`, `config` (options for dropdown and labels) and `required` |
| `drips` | Space | Feature toggles: one row per (Space, key) that differs from the default, including time tracking |
| `views` | List | Saved views: `type` (`list` or `board`) and `config` (filters, sort, group-by, show subtasks, show closed) |

**Inheritance: the nearest scope wins.** A List with its own (non-archived) statuses uses them;
otherwise it uses its Space's. Custom fields add up: a List shows its Space's fields plus its own.

When a status set changes, tasks whose status no longer applies move to the closest match: same
name, then same category, then the first status. Removed statuses are archived, not deleted, so
history still resolves.

Every status set has exactly one `closed` status, and it cannot be first. Closed means finished
and hidden: views leave closed tasks (and everything under them) out unless "Show closed" is on.
`done` tasks stay visible.

New Spaces get five statuses: To do, In progress, With client, Done, Closed. New Lists get a List view
and a Board view grouped by status.

## Work

| Table | Purpose |
| --- | --- |
| `tasks` | Title, description, `status_id`, `priority` (`urgent`, `high`, `normal`, `low` or null), `due_date`, `time_estimate` (whole minutes), `task_key` (current task ID, like `MKT-42`), `assignee_ids` (uuid array), `custom_values` (JSONB keyed by field id), `position` |
| `task_lists` | Shows a task in extra Lists without copying it (needs the "Tasks in several Lists" Drip). The task's home List stays `tasks.list_id` |
| `task_keys` | Every task ID a task has had: (workspace, key) → task. Old IDs keep resolving |
| `task_links` | Links between tasks: `blocks` (from blocks to) or `relates` (stored once, smaller id first). See [Dependencies](#dependencies) |
| `comments` | Plain-text comments. Only the author can edit; the author or anyone with `members.manage` can delete |
| `notifications` | Per-user inbox entries created when a member is mentioned in a comment; cascade with the task or comment |
| `time_entries` | Manual work logs and timers, with user, duration, description and start/end timestamps. A partial unique index allows one active timer per workspace user |
| `activity` | Append-only log of every change: actor, object, action, change. Shown as task history |

Indexes cover workspace + List + position, task parents, assignees (GIN) and custom values (GIN).

## Dependencies

`task_links` with `kind = 'blocks'` means `from_task_id` blocks `to_task_id`: the second task waits on
the first. Links can join tasks in any List or Space of the workspace, and are deleted with either
task. Loops are refused (`409`), directly or through other tasks.

With the Space's Dependencies Drip on (the Drip of the waiting task's Space):

- **Hard block.** A request that moves a task to a `done` or `closed` status is refused (`409`) while
  any task blocking it is open (not `done` or `closed`). The message names the open tasks the caller
  can see, and counts the rest as tasks they can't see. Other status changes and edits are allowed.
- **Rescheduling** (Drip setting `reschedule`, off by default). When a task's due date moves from one
  date to another by N days, every unfinished task waiting on it, directly or through others, that
  has a due date moves by N days too, with a `rescheduled` history entry. Clearing or first setting
  a due date moves nothing.

Drip settings are stored in `drips.config` and checked against `DRIP_SETTINGS` in
`packages/shared/src/drips.ts`.

## Task IDs

A Space with the Task IDs Drip on and a `task_prefix` (2 to 10 letters or digits, starting with a
letter, upper case, unique in the workspace) numbers its tasks: `MKT-1`, `MKT-2`, … Subtasks get
their own numbers. `next_task_number` is the number the next task gets; one row update hands out
numbers, so concurrent creates never share one, and numbers are never reused.

- Setting a prefix the first time numbers every existing task in the Space, oldest first, from
  the chosen start (default 1), and turns the Drip on.
- A new prefix renames every ID in the Space (`MKT-7` becomes `SAL-7`).
- A task moved to another Space gets that Space's next number, or no ID if it has none.
  Subtasks move with it.
- Turning the Drip off keeps IDs but stops numbering; turning it back on numbers the tasks
  created meanwhile, oldest first.
- Every ID a task has had stays in `task_keys`, so old links keep working, until another task
  takes the same ID (for example after another Space takes over the old prefix). Deleting a task
  removes its IDs; deleting a Space frees its prefix.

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

### Required fields

A field with `required = true` must have a value when a task is created, and whenever a request
changes a task's status (the value may come in the same request). Empty text, an empty list and an
unticked checkbox do not count as a value (`isFilled` in `fields.ts`). Other edits, including
clearing the value, are allowed; tasks created before the field became required are only stopped
when their status changes. A move that does not name a status is not a status change. Nothing is
enforced while the Space's Custom fields Drip is off.

## Migrations

Generated by drizzle-kit into `apps/api/drizzle/`. See [Development](development.md#database-changes).
