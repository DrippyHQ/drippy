# API reference

The web app uses this API, and so can you. All routes are under `/api` and take and return JSON.
Request bodies are validated with the schemas in
[`packages/shared/src/schemas.ts`](../packages/shared/src/schemas.ts); that file is the exact
contract for every body below.

Scripts and other apps use a **personal API token** (see [API tokens](#api-tokens)):

```bash
curl -H "Authorization: Bearer drp_…" https://drippy.example.com/api/w/<workspace id>/tree
```

## Conventions

- **Auth**: either an API token in `Authorization: Bearer drp_…`, or the HTTP-only `drippy_session`
  cookie (30 days) that `POST /api/auth/login` sets, as the web app does. A token acts as the person who
  made it, with their current role, **in one workspace only**: it works on `/api/w/<that workspace>/…`
  and `GET /api/me`, and nowhere else (`403`, `code: token_not_allowed`).
- **Workspace routes** start with `/api/w/:ws`, where `:ws` is the workspace id.
- **Errors** look like `{ "error": "message", "code": "not_found" }`.

| Status | Meaning |
| --- | --- |
| `400` | Body or parameters failed validation, or the change breaks a rule (message says which) |
| `401` | Not signed in |
| `403` | Signed in and can see the thing, but lacks the permission |
| `404` | Does not exist, **or you are not allowed to know it exists** (other workspaces, unshared Lists) |
| `409` | Email already registered, or two-factor already on |
| `423` | The workspace is read-only or suspended by the operator |
| `429` | Too many attempts (10 per minute) on sign-in, reset, verification and two-factor routes |

- **Positions**: to place a task, send `afterId` (the task it goes after) and/or `beforeId` (the task
  it goes before). Omit both to add at the end.
- Permissions named below are explained in [Permissions and guests](permissions.md).

## Auth and account

| Method | Path | Body | Notes |
| --- | --- | --- | --- |
| POST | `/auth/signup` | `{ email, password (8+), name }` | Creates the user, signs in and emails a confirmation link |
| POST | `/auth/login` | `{ email, password }` | Signs in and returns `{ user }`. With two-factor on, returns `{ twoFactorRequired: true, challenge }` and no session |
| POST | `/auth/login/2fa` | `{ challenge, code }` | Second step: a 6-digit app code or a recovery code. The challenge lasts 10 minutes and dies after 5 wrong codes (`401`, `code: challenge_expired`) |
| GET | `/auth/providers` | — | `{ google }`: whether "Continue with Google" is set up |
| GET | `/auth/google?next=/path` | — | Browser navigation, not fetch: redirects to Google. Back at `/auth/google/callback`, it signs in (linking or creating the account) and redirects to `next` (same-site paths only), or to `/login?challenge=…&next=…` when two-factor is on, or to `/login?error=google…` on failure |
| POST | `/auth/logout` | — | |
| POST | `/auth/verify-email` | `{ token }` | Confirms the email address from the emailed link (`/verify-email/<token>`, 48 hours, single use) |
| POST | `/auth/verify-email/resend` | — | Signed in. Sends a new link |
| POST | `/auth/password/forgot` | `{ email }` | Emails a reset link (`/reset-password/<token>`, 1 hour) if the account exists. Always `{ ok: true }` |
| POST | `/auth/password/reset` | `{ token, password }` | Sets the password, confirms the email, signs the account out everywhere. Two-factor stays on |
| GET | `/me` | — | `{ user: { id, email, name, emailVerified, avatarUrl }, notifyByEmail, emailPrefs: { assigned, mentioned, commented, status_changed, digest }, timeZone, twoFactor: { enabled, recoveryCodesLeft }, hasPassword, googleLinked, requireEmailVerification, workspaces: [{ id, name, roleName, roleKind }] }` |
| PATCH | `/me` | `{ name?, notifyByEmail?, emailPrefs?, timeZone? }` | `notifyByEmail` is the master switch for notification emails; the Inbox still gets everything. `emailPrefs` changes only the keys given: one per notification kind (defaults: assigned and mentioned on, the rest off) and `digest`, which sends one email a day at 8 AM in `timeZone` (an IANA name) instead of one per event |
| POST | `/me/avatar` | multipart, field `file` | Your profile photo: PNG, JPEG, WebP or GIF up to 2 MB (`413` past that). Returns `{ avatarUrl }` |
| DELETE | `/me/avatar` | — | Back to initials |
| GET | `/avatars/:userId` | — | The photo. Only your own, or someone who shares a workspace with you (`404` otherwise). `avatarUrl` in `/me` and the members list carries a version, so it caches |
| GET | `/me/deletion` | — | What deleting the account would do: `{ blocking, alone }`, each a list of `{ id, name }` workspaces. `blocking`: you are their last owner and others use them. `alone`: nobody else is in them, so they go too |
| DELETE | `/me` | `{ confirmEmail, password?, code? }` | Deletes the account for good. `password` when the account has one, `code` when two-factor is on. `409 last_owner` while `blocking` isn't empty. Tasks and comments stay, without the name; the person is unassigned everywhere. Returns `{ ok, deletedWorkspaces }` and signs out |
| POST | `/me/password` | `{ currentPassword, newPassword }` | Signs out every other session. Accounts without a password (made with Google) leave out `currentPassword` to set their first one |
| POST | `/me/2fa/setup` | — | `{ secret, otpauthUri }` for the authenticator app. Nothing changes until `enable` |
| POST | `/me/2fa/enable` | `{ code }` | Turns two-factor on; returns `{ recoveryCodes }` (ten, shown once). Signs out every other session |
| POST | `/me/2fa/recovery-codes` | `{ code }` | Ten new recovery codes replace the old ones |
| POST | `/me/2fa/disable` | `{ password, code }` | `password` is left out by accounts without one |

When the server requires email verification (`requireEmailVerification` in `/me`), creating a
workspace fails with `403`, `code: email_unverified` until the address is confirmed. Accepting an
invite does not need it: the invite link itself was sent to that address.

Every route that checks a password, token or code is limited to 10 requests a minute per address.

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
| PUT | `/w/:ws/statuses` | `{ scopeType, scopeId, statuses: [{ id?, name, color, category }] }` | `settings.manage`. Replaces the ordered set; include `id` to keep a status, omit it to add one |
| DELETE | `/w/:ws/lists/:id/statuses` | — | `settings.manage`. The List goes back to its Space's statuses |
| GET | `/w/:ws/fields?scopeType=&scopeId=` | — | Members only |
| POST | `/w/:ws/fields` | `{ scopeType, scopeId, name, type, config? }` | `settings.manage` |
| PATCH | `/w/:ws/fields/:id` | `{ name?, config? }` | `settings.manage` |
| DELETE | `/w/:ws/fields/:id` | — | `settings.manage` |
| GET | `/w/:ws/spaces/:id/tags` | — | Members. `{ tags: [{ id, spaceId, name, color, position }] }` (List meta also has `tags`, for guests too) |
| POST | `/w/:ws/spaces/:id/tags` | `{ name, color }` | `tasks.edit` (never guests), so people can add a tag while tagging. 409 when the Space has the name already |
| PATCH | `/w/:ws/tags/:id` | `{ name?, color? }` | `settings.manage` |
| DELETE | `/w/:ws/tags/:id` | — | `settings.manage`. Takes the tag off every task |
| GET | `/w/:ws/spaces/:id/overview?today=YYYY-MM-DD` | — | Members (guests `404`). Counts for the Space overview: `{ space, today, totals: { total, open, done, overdue, dueThisWeek, noDueDate, unassigned }, byStatus: [{ name, color, category, count }], byPriority: [{ priority, count }], byAssignee: [{ userId, name, open, overdue }] }`. Top-level tasks in Lists that aren't archived. `today` (the caller's date) defaults to the server's UTC date |
| GET | `/w/:ws/spaces/:id/drips` | — | Members only. `{ drips: { priority: true, … } }` |
| PUT | `/w/:ws/spaces/:id/drips` | `{ drips: [{ key, enabled }] }` | `settings.manage`. Only the keys sent change |

Drip keys: `priority`, `due_dates`, `subtasks`, `tags`, `dependencies`, `time_estimates`, `time_tracking`, `custom_fields`, `multi_list`, `task_ids`, `client_guests`
(see [`packages/shared/src/drips.ts`](../packages/shared/src/drips.ts)). The API enforces
`subtasks` and `multi_list`; the others switch the UI.

## Tasks

| Method | Path | Body | Permission |
| --- | --- | --- | --- |
| GET | `/w/:ws/my-work` | — | Open assignments, favorites, daily focus, reminders and recent tasks in visible, active home Lists and Spaces |
| PATCH | `/w/:ws/tasks/:id/personal` | `{ favorite?, opened?: true, focusDate?, remindAt? }` | Task reader, caller's settings only. Use a calendar date for focus and a UTC ISO timestamp for reminders. Null clears either |
| GET | `/w/:ws/trash` | — | Members with `tasks.delete`. Returns deleted roots with `trashedAt` |
| POST | `/w/:ws/trash/:id/restore` | — | Members with `tasks.delete`. Restores a root and its tree. A missing or moved parent leaves the restored root at top level |
| GET | `/w/:ws/lists/:id/tasks` | — | Can see the List. All tasks and subtasks whose home is this List, plus tasks linked into it (`linked: true`), each with `commentCount`, `openBlockers` (unfinished tasks it waits on) and `timeSeconds` (time logged; always 0 for guests) |
| GET | `/w/:ws/tasks/:id` | — | Can see the task's home List or a List it is linked to. `{ task, subtasks, comments, activity, alsoInListIds, attachments, blockedBy, blocking }` (`blockedBy`/`blocking`: `[{ id, title, listId, statusId, dueDate, done }]`, only tasks the caller can see) |
| POST | `/w/:ws/tasks` | `{ listId, title, parentTaskId?, description?, checklist?, statusId?, priority?, dueDate?, timeEstimate?, assigneeIds?, customValues?, tagIds?, recurrence?, afterId?, beforeId? }` | `tasks.create`, or a guest with edit access to the List |
| PATCH | `/w/:ws/tasks/:id` | Any of the create fields, plus `listId` to move it and `parentTaskId` (a task, or `null` for top level) to nest or un-nest it | `tasks.edit`, or a guest with edit access. Returns `{ task }`, plus `nextTask` when finishing a repeating task created the next one |
| DELETE | `/w/:ws/tasks/:id` | — | `tasks.delete` (never guests). Moves the task and its subtasks to Trash and stops their timers |
| POST | `/w/:ws/tasks/bulk` | `{ ids (1–500), set?, addAssigneeIds?, removeAssigneeIds?, addTagIds?, removeTagIds? }` | Per task, as PATCH. `set` takes the PATCH fields except `afterId`, `beforeId` and `parentTaskId`. Returns `{ results: [{ id, ok: true, task, nextTask? } \| { id, ok: false, status, error }] }`, in the order given; refused tasks don't stop the others |
| POST | `/w/:ws/tasks/bulk-delete` | `{ ids (1–500) }` | Per task, as DELETE. Returns per-task `results` and `roots` containing the IDs to restore |
| POST | `/w/:ws/tasks/:id/lists` | `{ listId }` | Edit access to both Lists, and `multi_list` on for the target Space |
| DELETE | `/w/:ws/tasks/:id/lists/:listId` | — | Edit access to that List |
| POST | `/w/:ws/tasks/:id/dependencies` | `{ dependsOnId }` | Edit access to the task, and the other task visible. The task now waits on `dependsOnId`. Refuses itself and loops (`400`). Returns `{ blockedBy, blocking }` |
| DELETE | `/w/:ws/tasks/:id/dependencies/:dependsOnId` | — | Edit access to the task. Returns `{ blockedBy, blocking }` |
| GET | `/w/:ws/tasks/:id/followers` | — | Anyone who can see the task. `{ followers: [{ userId, name }], following }` |
| PUT | `/w/:ws/tasks/:id/follow` | `{ following }` | Anyone who can see the task, client guests included. Followers get the task's comment and status-change notifications. The creator, assignees, people mentioned and commenters follow automatically; an unfollow sticks even if they are assigned again |

The optional `checklist` replaces all items with an array of up to 200 `{ text, done }` objects.
Each item allows 1–500 characters. Repeating tasks start each occurrence with all items unchecked.

Trash retains related files and history until restore or deletion of their containing List, Space
or workspace. There is no scheduled purge. Reminders appear inside Drippy when the workspace is open.

## Time tracking

Members log time on any task they can see; client guests never see or log time (`403`). Each person
has at most one running timer per workspace. Responses for a task are
`{ entries: [{ id, taskId, userId, spentOn, seconds, startedAt, note, running }], totalSeconds }`;
a running timer has `seconds: null` and counts up to now in `totalSeconds`.

| Method | Path | Body | Permission |
| --- | --- | --- | --- |
| GET | `/w/:ws/tasks/:id/time` | — | Member who can see the task |
| POST | `/w/:ws/tasks/:id/time` | `{ minutes, spentOn?, note? }` | Member. Logs time by hand: 1 minute to 24 hours, `spentOn` defaults to today |
| POST | `/w/:ws/tasks/:id/timer` | — | Member. Starts a timer on the task, stopping your other timer first. `{ timer }` |
| GET | `/w/:ws/timer` | — | Your running timer with its task (`{ timer: { …, task: { id, title, listId } } }`), or `{ timer: null }` |
| DELETE | `/w/:ws/timer` | — | Stops your running timer and logs it. `{ stopped }` (null when none was running) |
| PATCH | `/w/:ws/time/:id` | `{ minutes?, spentOn?, note? }` | Your own entry, or anyone's with `members.manage` |
| DELETE | `/w/:ws/time/:id` | — | Your own entry, or anyone's with `members.manage` |

Logging or stopping records `task.time_logged`; deleting records `task.time_removed`. There are no
rates, billable flags or invoices in core.

Rules:

- `statusId` must belong to the List's statuses. Omitted on create, the first status is used.
- `assigneeIds` must be members of the workspace.
- `customValues` is merged into the task's values; `null` removes one. Each value is validated
  against its field (see [Data model](data-model.md#custom-field-types)).
- A subtask must be in its parent's List. Subtasks nest to any depth. `parentTaskId` on PATCH nests a
  task under another (placed by `afterId`/`beforeId` among its new siblings, or last) or, with `null`,
  makes it top level again. Refused: a task under itself or one of its own subtasks, a repeating task,
  and a task that also shows in other Lists.
- `tagIds` must be tags of the List's Space, with the Tags Drip on; it replaces the task's tags.
- `recurrence` is `{ freq: 'daily' | 'weekly' | 'monthly' | 'yearly', interval?: 1–365, weekdays?: [0–6], monthDay?: 1–31 }`
  (weekdays for weekly, 0 = Sunday; `monthDay` for monthly and yearly, set from the due date the first
  time the task repeats, so a task due on the 31st returns to the 31st after a shorter month), or `null` to stop repeating. Top-level tasks only. When a
  repeating task moves into a done status, a copy is created in the List's first open status, with
  open copies of its whole subtask tree, due on the next occurrence after its due date (or after today with no
  due date), skipping dates already past. The rule moves to the copy, so the finished task no longer
  repeats; its history gets a `recurred` entry and webhooks get `task.recurred`.
- Moving a task to another List (`listId`) moves its subtasks at every depth too, remaps statuses that
  do not exist in the new List (same name, then same category, then the first status), and drops tags the new Space does not have. A subtask moves on its
  own only together with `parentTaskId: null`.

## Files

| Method | Path | Body | Permission |
| --- | --- | --- | --- |
| POST | `/w/:ws/tasks/:id/attachments` | `multipart/form-data` with one `file` field | Edit access to the task (`tasks.edit`, or a guest with edit access). At most `MAX_UPLOAD_MB` (`413`, `code: too_large`). Returns `{ attachment: { id, taskId, uploadedBy, name, contentType, size, createdAt } }` |
| GET | `/w/:ws/attachments/:id` | — | Can see the task. The file. Images, PDFs and plain text open in the browser; everything else (SVG and HTML included) downloads. `?download=1` always downloads |
| DELETE | `/w/:ws/attachments/:id` | — | The uploader, or a member with `tasks.edit`. Guests only remove their own |

`GET /w/:ws/tasks/:id` lists the task's `attachments`.

## Import and export

| Method | Path | Body | Permission |
| --- | --- | --- | --- |
| GET | `/w/:ws/lists/:id/export.csv` | — | Can see the List (guests too). CSV with a byte order mark: `ID, Parent ID, Title, Description, Status, Priority, Due Date, Assignees, Assignee Emails, Created At`, then one column per custom field. Parents come first, each followed by its subtasks at every depth. Cells starting with `= + - @` are prefixed with `'` so spreadsheets don't run them |
| POST | `/w/:ws/lists/:id/import` | `{ format: 'csv' \| 'asana' \| 'clickup' \| 'trello', content, dryRun? }` (up to 15 MB of text) | Members with `tasks.create` who can see the List; not guests. Returns `{ created, summary }`, or with `dryRun: true` `{ dryRun, summary, sample }` and nothing is written |
| GET | `/w/:ws/export` | — | `workspace.manage` (owners). The workspace as JSON in the `workspace:export` format, without password hashes, API tokens, webhook deliveries, invites or webhook secrets |

How an import reads the file:

- **Columns** (CSV, Asana, ClickUp): title from `Title`, `Name` or `Task Name`; description from
  `Description`, `Notes` or `Task Content`; status from `Status` or `Section/Column`; `Priority`
  (`urgent/high/normal/low` or `1`–`4`); `Due Date` (ISO dates, Unix seconds or milliseconds);
  assignees from `Assignee Emails`, `Assignee Email`, `Assignees` or `Assignee`; parent from
  `Parent ID` or Asana's `Parent task` (a title). Any column named like one of the List's custom
  fields fills that field (dropdown and label options by their label).
- **Trello** JSON board exports: cards become tasks (archived cards are skipped), the Trello list's
  name is the status, checklist items become subtasks, and members are matched by full name.
- **Statuses** match by name, ignoring case. Unknown names go to the List's first open status, or its
  first done status when the source marked the task finished. **People** match by email or name;
  anyone else is left unassigned. Both are listed in `summary.unmatchedStatuses` and
  `summary.unmatchedPeople`.
- Subtasks keep their depth (a `Parent ID` loop is broken by keeping the task top level). When the
  Subtasks Drip is off they come in as ordinary tasks
  (`summary.subtasksFlattened`).
- At most 5,000 tasks per import, written in one transaction, with one `list.imported` activity entry
  and webhook event.

## Comments

| Method | Path | Body | Permission |
| --- | --- | --- | --- |
| POST | `/w/:ws/tasks/:id/comments` | `{ body }` | `comments.create` and can see the task |
| PATCH | `/w/:ws/comments/:id` | `{ body }` | The author only |
| DELETE | `/w/:ws/comments/:id` | — | The author, or `members.manage` |

## Views

| Method | Path | Body | Permission |
| --- | --- | --- | --- |
| GET | `/w/:ws/lists/:id/views` | — | Can see the List |
| POST | `/w/:ws/views` | `{ listId, name, type: 'list'\|'board'\|'calendar', config? }` | `views.manage` |
| PATCH | `/w/:ws/views/:id` | `{ name?, config? }` | `views.manage` |
| DELETE | `/w/:ws/views/:id` | — | `views.manage`. A List keeps at least one view |

`config` is `{ filters: [{ field, op, value? }], sort: { field, dir } | null, groupBy, showSubtasks }`.
Fields are `title`, `status`, `priority`, `assignee`, `due` or `cf:<fieldId>`; ops are `is`,
`is_not`, `contains`, `empty`, `not_empty`, `before`, `after`. The web app applies views in the
browser; the API stores them. A `calendar` view places tasks on a month grid by `dueDate` (filters
apply; grouping and sort do not), with undated tasks in a side tray.

## People, roles and invites

| Method | Path | Body | Permission |
| --- | --- | --- | --- |
| GET | `/w/:ws/members` | — | Any. Each has `avatarUrl` (or `null`). Guests get `email: null` |
| PATCH | `/w/:ws/members/:id` | `{ roleId }` | `members.manage` (owner rules apply) |
| DELETE | `/w/:ws/members/:id` | — | `members.manage`, or yourself to leave |
| GET | `/w/:ws/members/:id/shares` | — | `members.manage` |
| PUT | `/w/:ws/members/:id/shares` | `{ shares: [{ scopeType, scopeId, canEdit?, canComment? }] }` (`canComment` defaults to `true`; `false` makes a view share read-only) | `members.manage`. Guests only; replaces all shares |
| GET | `/w/:ws/roles` | — | Members only. The four built-in roles, each with the permissions it has. Roles cannot be created or edited |
| GET | `/w/:ws/invites` | — | `members.manage`. Pending, unexpired invites |
| POST | `/w/:ws/invites` | `{ email, roleId, shares? }` | `members.manage`. Emails the invite and returns `{ invite, link, emailed }`; the link is shown only once. `emailed: false` means the server has no mail set up, so pass the link on yourself |
| DELETE | `/w/:ws/invites/:id` | — | `members.manage` |
| GET | `/invites/:token` | — | Public. `{ invite: { email, workspaceName, roleName } }` |
| POST | `/invites/:token/accept` | — | Signed in with the invited email. Returns `{ workspaceId }` |

## Inbox and search

| Method | Path | Body | Permission |
| --- | --- | --- | --- |
| GET | `/w/:ws/notifications?unread=true&kind=mentioned&before=<iso time>&limit=50` | — | Any. The caller's own notifications, newest first, optionally only unread ones or one `kind` (`assigned`, `mentioned`, `commented`, `status_changed`): `{ notifications: [{ id, kind, data, readAt, createdAt, taskId, taskTitle, listId, actorId, actorName }], unread }` |
| POST | `/w/:ws/notifications/read` | `{ ids? }` | Any. Marks those (or, without `ids`, all) read. Returns `{ unread }` |
| GET | `/w/:ws/search?q=` | — | Any. `{ tasks: [{ id, title, listId, listName, parentTaskId, statusName, statusColor }], lists: [{ id, name, spaceId, spaceName }] }`: up to 30 tasks whose title or description contains every word, title matches first, and 10 Lists by name. Only what the caller can see; archived Lists are left out |

Notification kinds:

| Kind | Who gets it | Email |
| --- | --- | --- |
| `mentioned` | People mentioned in a comment or task description, written `@[Name](user-id)` | Yes |
| `assigned` | People newly added as assignees | Yes |
| `commented` | The task's assignees and creator, on a new comment | No |
| `status_changed` | The task's assignees and creator; `data.statusName` is the new status | No |

The person who made the change is never notified, nor is anyone outside the workspace, nor a guest
who cannot see the task. Each person gets at most one notification per change, the first kind in
the table above that applies. Emails go only to people with `notifyByEmail` on.

## API tokens

| Method | Path | Body | Permission |
| --- | --- | --- | --- |
| GET | `/w/:ws/api-tokens` | — | Members. Your own tokens: `{ apiTokens: [{ id, name, prefix, lastUsedAt, expiresAt, createdAt }] }` |
| POST | `/w/:ws/api-tokens` | `{ name, expiresInDays? }` | Members, signed in (not with a token). Returns `{ token, apiToken }`; the token is shown only once |
| DELETE | `/w/:ws/api-tokens/:id` | — | Your own tokens |

Guests cannot have tokens. A token stops working when it is revoked, expires, or its owner leaves the
workspace. Only its SHA-256 is stored.

## AI assistants (MCP)

`POST /api/mcp` is an [MCP](https://modelcontextprotocol.io) server (Streamable HTTP, stateless).
Its tools call the routes in this document with the caller's API token. Sign-in is OAuth 2.1 with
PKCE; the access token is an API token. Full details: [AI assistants](assistants.md).

| Method | Path | Body | Notes |
| --- | --- | --- | --- |
| POST | `/mcp` | JSON-RPC | `Authorization: Bearer drp_…` only (no session cookie). Without one: `401` with `WWW-Authenticate: Bearer resource_metadata="…"` |
| POST | `/oauth/register` | RFC 7591 `{ redirect_uris, client_name? }` | Public clients; `https` or loopback `http` redirect URIs. `201` |
| GET | `/oauth/authorize?client_id&redirect_uri&response_type=code&code_challenge&code_challenge_method=S256&state&resource` | — | Signed in. For the consent page: `{ client: { name }, redirectHost, localApp, workspaces: [{ id, name, allowed, reason }] }` |
| POST | `/oauth/authorize` | the same parameters plus `workspace_id` | Signed in, a member (not a guest). `{ redirectTo }` with `code`, `state`, `iss` |
| POST | `/oauth/deny` | the same parameters | `{ redirectTo }` with `error=access_denied` |
| POST | `/oauth/token` | form: `grant_type=authorization_code`, `code`, `redirect_uri`, `client_id`, `code_verifier` | `{ access_token, token_type: "Bearer", scope: "mcp" }`; OAuth errors as `{ error, error_description }` |
| GET | `/w/:ws/assistants` | — | Signed in. `{ mcpUrl, guest }` for Settings → AI assistants |

Outside `/api`: `GET /.well-known/oauth-protected-resource/api/mcp` (RFC 9728) and
`GET /.well-known/oauth-authorization-server` (RFC 8414). The consent page is `<APP_URL>/oauth/authorize`.

## Webhooks

| Method | Path | Body | Permission |
| --- | --- | --- | --- |
| GET | `/w/:ws/webhooks` | — | `integrations.manage` |
| POST | `/w/:ws/webhooks` | `{ url, events? }` | `integrations.manage`, signed in. Returns `{ webhook, secret }`; the secret is shown only once |
| PATCH | `/w/:ws/webhooks/:id` | `{ url?, events?, active? }` | `integrations.manage`, signed in. `active: true` also clears the failure count |
| POST | `/w/:ws/webhooks/:id/secret` | — | `integrations.manage`, signed in. A new secret; the old one stops working |
| DELETE | `/w/:ws/webhooks/:id` | — | `integrations.manage` |
| POST | `/w/:ws/webhooks/:id/ping` | — | `integrations.manage`. Sends a `ping` event to this webhook |
| GET | `/w/:ws/webhooks/:id/deliveries` | — | `integrations.manage`. The last 50: `{ id, event, state: pending\|delivered\|failed, attempts, lastStatus, lastError, createdAt }` |

**Events** are named `<object>.<action>`, the same as the task history: `task.created`, `task.updated`,
`task.moved`, `task.deleted`, `task.linked`, `task.unlinked`, `task.commented`, `task.comment_edited`,
`task.comment_deleted`, `task.attached`, `task.detached`, `space.*`, `folder.*`, `list.*`, `field.*`,
`view.*` (`created`, `updated`, `deleted`), `space.drips_changed`, `list.statuses_reset`, `list.imported`,
`member.role_changed`, `member.shares_changed`, `member.removed`. The full list is `WEBHOOK_EVENTS` in
[`packages/shared/src/schemas.ts`](../packages/shared/src/schemas.ts). Leave `events` empty for all of them.

Each delivery is a `POST` with a JSON body:

```json
{
  "id": "0193…",                      // the delivery id, also in the Drippy-Delivery header
  "event": "task.created",
  "occurredAt": "2026-12-10T09:30:00.000Z",
  "workspaceId": "…",
  "actorId": "…",                    // who made the change
  "object": { "type": "task", "id": "…" },
  "change": { "title": "Write launch post" },
  "task": { "id": "…", "title": "…", "statusId": "…", … }   // task events: the task as it was then; null if deleted
}
```

Headers: `Drippy-Event`, `Drippy-Delivery`, and `Drippy-Signature: t=<unix seconds>,v1=<hex>`, where
`v1` is the HMAC-SHA256 of `"<t>.<raw body>"` with the webhook's secret. Check it, and reject a `t`
more than five minutes old:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

function verify(secret, rawBody, header) {
  const { t, v1 } = Object.fromEntries(header.split(',').map((p) => p.split('=')));
  if (Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  return timingSafeEqual(Buffer.from(expected), Buffer.from(v1));
}
```

Answer with any `2xx` within 10 seconds. Anything else is retried after 1 minute, 5 minutes,
30 minutes, 2, 6, 12 and 24 hours, then marked failed. After 20 failed deliveries in a row the webhook
switches itself off. Deliveries can arrive more than once and out of order: use `id` to drop repeats.
Redirects are not followed.

## Live updates

Open a WebSocket to `/api/w/:ws/live` (the session cookie authenticates it; close code `4401`
means not allowed). The server sends one JSON message per change:

```json
{ "workspaceId": "…", "topic": "task", "ids": ["…"], "actorId": "…" }
```

Topics: `task`, `comment`, `structure`, `settings`, `members`, `views`, `notifications`. Guests receive
`{ "topic": "…" }` only. `notifications` goes only to the people it is for, as `{ "topic": "notifications" }`. Refetch what you show for that topic; the payload never contains data.

## Health

`GET /api/health` returns `{ "ok": true }` without auth. Docker Compose uses it.
