# API reference

The web app uses this API, and so can you. All routes are under `/api` and take and return JSON.
Request bodies are validated with the schemas in
[`packages/shared/src/schemas.ts`](../packages/shared/src/schemas.ts); that file is the exact
contract for every body below.

> v1 authenticates with the session cookie only. Personal API tokens and OAuth for integrations
> are planned; until then the API is meant for the web app and for scripts that sign in first.

## Conventions

- **Auth**: `POST /api/auth/login` sets an HTTP-only `drippy_session` cookie (30 days). Send it with
  every request.
- **Workspace routes** start with `/api/w/:ws`, where `:ws` is the workspace id.
- **Errors** look like `{ "error": "message", "code": "not_found" }`.

| Status | Meaning |
| --- | --- |
| `400` | Body or parameters failed validation, or the change breaks a rule (message says which) |
| `401` | Not signed in |
| `403` | Signed in and can see the thing, but lacks the permission |
| `404` | Does not exist, **or you are not allowed to know it exists** (other workspaces, unshared Lists) |
| `409` | Email already registered |
| `429` | Too many sign-in attempts (10 per minute) |

- **Positions**: to place a task, send `afterId` (the task it goes after) and/or `beforeId` (the task
  it goes before). Omit both to add at the end.
- Permissions named below are explained in [Permissions and guests](permissions.md).

## Auth and account

| Method | Path | Body | Notes |
| --- | --- | --- | --- |
| POST | `/auth/signup` | `{ email, password (8+), name }` | Creates the user and signs in |
| POST | `/auth/login` | `{ email, password }` | Rate-limited |
| POST | `/auth/logout` | — | |
| GET | `/me` | — | `{ user, workspaces: [{ id, name, roleName, roleKind }] }` |

## Workspaces

| Method | Path | Body | Permission |
| --- | --- | --- | --- |
| POST | `/workspaces` | `{ name }` | Any signed-in user; they become owner. Seeds roles, a "Clients" Space and a "Getting started" List |
| GET | `/w/:ws` | — | Member or guest. Returns `{ workspace, me: { memberId, roleId, roleName, isGuest, permissions, editableListIds } }`; `editableListIds` is `null` for members |
| PATCH | `/w/:ws` | `{ name }` | `workspace.manage` |

## Structure

| Method | Path | Body | Permission |
| --- | --- | --- | --- |
| GET | `/w/:ws/tree` | — | Any. `{ spaces, folders, lists }`, filtered for guests |
| POST | `/w/:ws/spaces` | `{ name, color? }` | `structure.manage` |
| PATCH | `/w/:ws/spaces/:id` | `{ name?, color?, archived? }` | `structure.manage` |
| DELETE | `/w/:ws/spaces/:id` | — | `structure.manage`. Deletes everything inside |
| POST | `/w/:ws/folders` | `{ name, spaceId, parentFolderId? }` | `structure.manage` |
| PATCH | `/w/:ws/folders/:id` | `{ name?, archived? }` | `structure.manage` |
| DELETE | `/w/:ws/folders/:id` | — | `structure.manage`. Deletes sub-folders and Lists |
| POST | `/w/:ws/lists` | `{ name, spaceId, folderId? }` | `structure.manage`. Creates a List view and a Board view |
| PATCH | `/w/:ws/lists/:id` | `{ name?, archived? }` | `structure.manage` |
| DELETE | `/w/:ws/lists/:id` | — | `structure.manage` |

## Statuses, fields and Drips

| Method | Path | Body | Permission |
| --- | --- | --- | --- |
| GET | `/w/:ws/lists/:id/meta` | — | Can see the List. `{ list, space, statuses, statusesInherited, fields, drips }`: everything that applies to the List |
| GET | `/w/:ws/statuses?scopeType=space\|list&scopeId=` | — | Members, or guests for a visible List. Only statuses defined directly on that scope |
| PUT | `/w/:ws/statuses` | `{ scopeType, scopeId, statuses: [{ id?, name, color, category }] }` | `settings.manage`. Replaces the ordered set; include `id` to keep a status, omit it to add one. Exactly one status must be `closed`, and not the first |
| DELETE | `/w/:ws/lists/:id/statuses` | — | `settings.manage`. The List goes back to its Space's statuses |
| GET | `/w/:ws/fields?scopeType=&scopeId=` | — | Members only |
| POST | `/w/:ws/fields` | `{ scopeType, scopeId, name, type, config?, required? }` | `settings.manage` |
| PATCH | `/w/:ws/fields/:id` | `{ name?, config?, required? }` | `settings.manage` |
| DELETE | `/w/:ws/fields/:id` | — | `settings.manage` |
| GET | `/w/:ws/spaces/:id/drips` | — | Members only. `{ drips: { priority: true, … }, settings: { dependencies: { reschedule } } }` |
| PUT | `/w/:ws/spaces/:id/drips` | `{ drips: [{ key, enabled, config? }] }` | `settings.manage`. Only the keys sent change; a Drip's settings survive switching it unless `config` is sent. `config` is only for Drips with settings (`dependencies`: `{ reschedule }`), else `400`. Turning on `task_ids` needs a prefix first (`400`) |
| PUT | `/w/:ws/spaces/:id/task-ids` | `{ prefix, startAt? }` | `settings.manage`. Sets the Space's [task ID](data-model.md#task-ids) prefix and turns task IDs on. `409` if another Space uses the prefix. `startAt` is the next number; once IDs are in use it can only go up |

Drip keys: `priority`, `due_dates`, `subtasks`, `dependencies`, `time_estimates`, `time_tracking`, `custom_fields`, `multi_list`, `task_ids`, `client_guests`
(see [`packages/shared/src/drips.ts`](../packages/shared/src/drips.ts)). The API enforces
`subtasks`, `dependencies`, `multi_list`, `task_ids` and `time_tracking`; the others switch the UI.

## Tasks

| Method | Path | Body | Permission |
| --- | --- | --- | --- |
| GET | `/w/:ws/lists/:id/tasks` | — | Can see the List. All tasks and subtasks whose home is this List, plus tasks linked into it (`linked: true`), each with `commentCount` and `blockedBy` (how many open tasks it waits on) |
| GET | `/w/:ws/tasks/key/:key` | — | Finds a task by a current or old task ID (`mkt-42` works). `404` unless the caller can see the task. `{ task }` |
| GET | `/w/:ws/tasks/:id` | — | Can see the task's home List or a List it is linked to. `{ task, subtasks, comments, activity, alsoInListIds }` |
| POST | `/w/:ws/tasks` | `{ listId, title, parentTaskId?, description?, statusId?, priority?, dueDate?, timeEstimate?, assigneeIds?, customValues?, afterId?, beforeId? }` | `tasks.create`, or a guest with edit access to the List |
| PATCH | `/w/:ws/tasks/:id` | Any of the create fields, plus `listId` to move it | `tasks.edit`, or a guest with edit access |
| DELETE | `/w/:ws/tasks/:id` | — | `tasks.delete` (never guests). Deletes its subtasks |
| POST | `/w/:ws/tasks/:id/lists` | `{ listId }` | Edit access to both Lists, and `multi_list` on for the target Space |
| DELETE | `/w/:ws/tasks/:id/lists/:listId` | — | Edit access to that List |

Rules:

- `statusId` must belong to the List's statuses. Omitted on create, the first status that is not
  `closed` is used.
- `timeEstimate` is whole minutes (0 to 9,999 hours), or `null`. Parents do not store their
  subtasks' total; clients add it up (`subtaskEstimateTotals` in `packages/shared`).
- `assigneeIds` must be members of the workspace.
- `customValues` is merged into the task's values; `null` removes one. Each value is validated
  against its field (see [Data model](data-model.md#custom-field-types)).
- Moving a task to a `done` or `closed` status is refused (`409`) while a task blocking it is open
  (see [Dependencies](data-model.md#dependencies)). A due date change answers with `rescheduled`:
  the ids of waiting tasks whose due dates moved with it.
- Creating a task, or changing its status, is refused (`400`, naming the fields) while a
  [required field](data-model.md#required-fields) has no value.
- A subtask must be in its parent's List, and subtasks cannot have subtasks.
- Moving a task to another List (`listId`) moves its subtasks too, and remaps statuses that do not
  exist in the new List: same name, then same category (a closed task stays closed).

## Dependencies

| Method | Path | Body | Permission |
| --- | --- | --- | --- |
| GET | `/w/:ws/tasks/:id/links` | — | Can see the task. `{ links: [{ id, kind, task }] }`, where `kind` is `blocked_by`, `blocking` or `related` from this task's side, and `task` is `null` if the caller can't see the other task |
| POST | `/w/:ws/tasks/:id/links` | `{ taskId, kind }` | Edit access to this task, and can see the other one. Sending an existing link returns it. `409` for a loop; `400` if the Dependencies Drip is off |
| DELETE | `/w/:ws/task-links/:id` | — | Edit access to either task |
| GET | `/w/:ws/tasks/search?q=&limit=` | — | Tasks the caller can see whose title or task ID contains `q` (a full task ID, current or old, comes first). `limit` 1 to 50, default 20 |

See [Dependencies](data-model.md#dependencies) for the hard block and rescheduling.

## Time tracking

| Method | Path | Body | Permission |
| --- | --- | --- | --- |
| GET | `/w/:ws/tasks/:id/time` | — | Can see the task. Returns up to 200 entries and total logged seconds |
| POST | `/w/:ws/tasks/:id/time-entries` | `{ durationSeconds, description? }` | `tasks.edit` or guest edit access; the Space's Time tracking Drip must be on |
| POST | `/w/:ws/tasks/:id/timer/start` | `{ description? }` | Same as manual time; a member can run one timer per workspace |
| POST | `/w/:ws/tasks/:id/timer/stop` | — | Stops the caller's running timer for this task. Stopping remains available if tracking is later disabled |
| DELETE | `/w/:ws/time-entries/:id` | — | The entry's author, or `members.manage`, with task edit access |

Manual durations are sent in seconds. Timer entries use `startedAt` and `endedAt`; a partial unique index
prevents a user from running two timers in the same workspace.

## Comments

| Method | Path | Body | Permission |
| --- | --- | --- | --- |
| POST | `/w/:ws/tasks/:id/comments` | `{ body, mentionIds?: [userId, ...] }` | `comments.create` and can see the task. Mentioned people must be workspace members and their `@name` must appear in the body; each gets an inbox notification |
| PATCH | `/w/:ws/comments/:id` | `{ body }` | The author only |
| DELETE | `/w/:ws/comments/:id` | — | The author, or `members.manage` |

## Notifications

| Method | Path | Body | Notes |
| --- | --- | --- | --- |
| GET | `/w/:ws/notifications` | — | The caller's latest 100 mention notifications and unread count; hidden tasks are omitted |
| PATCH | `/w/:ws/notifications/:id/read` | `{}` | Marks one of the caller's notifications read |
| POST | `/w/:ws/notifications/read-all` | `{}` | Marks all of the caller's notifications read |

## Views

| Method | Path | Body | Permission |
| --- | --- | --- | --- |
| GET | `/w/:ws/lists/:id/views` | — | Can see the List |
| POST | `/w/:ws/views` | `{ listId, name, type: 'list'\|'board', config? }` | `views.manage` |
| PATCH | `/w/:ws/views/:id` | `{ name?, config? }` | `views.manage` |
| DELETE | `/w/:ws/views/:id` | — | `views.manage`. A List keeps at least one view |

`config` is `{ filters: [{ field, op, value? }], sort: { field, dir } | null, groupBy, showSubtasks, showClosed }`.
Fields are `title`, `status`, `priority`, `assignee`, `due` or `cf:<fieldId>`; ops are `is`,
`is_not`, `contains`, `empty`, `not_empty`, `before`, `after`. The web app applies views in the
browser; the API stores them.

## People, roles and invites

| Method | Path | Body | Permission |
| --- | --- | --- | --- |
| GET | `/w/:ws/members` | — | Any. Guests get `email: null` |
| PATCH | `/w/:ws/members/:id` | `{ roleId }` | `members.manage` (owner rules apply) |
| DELETE | `/w/:ws/members/:id` | — | `members.manage`, or yourself to leave |
| GET | `/w/:ws/members/:id/shares` | — | `members.manage` |
| PUT | `/w/:ws/members/:id/shares` | `{ shares: [{ scopeType, scopeId, canEdit }] }` | `members.manage`. Guests only; replaces all shares |
| GET | `/w/:ws/roles` | — | Members only |
| POST | `/w/:ws/roles` | `{ name, kind, permissions }` | `roles.manage` |
| PATCH | `/w/:ws/roles/:id` | `{ name?, permissions? }` | `roles.manage`. Not the owner role |
| DELETE | `/w/:ws/roles/:id` | — | `roles.manage`. Custom roles nobody has |
| GET | `/w/:ws/invites` | — | `members.manage`. Pending, unexpired invites |
| POST | `/w/:ws/invites` | `{ email, roleId, shares? }` | `members.manage`. Returns `{ invite, link }`; the link is shown only once |
| DELETE | `/w/:ws/invites/:id` | — | `members.manage` |
| GET | `/invites/:token` | — | Public. `{ invite: { email, workspaceName, roleName } }` |
| POST | `/invites/:token/accept` | — | Signed in with the invited email. Returns `{ workspaceId }` |

## Live updates

Open a WebSocket to `/api/w/:ws/live` (the session cookie authenticates it; close code `4401`
means not allowed). The server sends one JSON message per change:

```json
{ "workspaceId": "…", "topic": "task", "ids": ["…"], "actorId": "…" }
```

Topics: `task`, `comment`, `notification`, `structure`, `settings`, `members`, `views`. Time entry changes publish the `task` topic. Guests receive
`{ "topic": "…" }` only. Refetch what you show for that topic; the payload never contains data.

## Health

`GET /api/health` returns `{ "ok": true }` without auth. Docker Compose uses it.
