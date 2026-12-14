# Permissions and guests

Every workspace has four built-in roles: Owner, Admin, Member and Client guest. What each may do is
fixed in code ([`packages/shared/src/permissions.ts`](../packages/shared/src/permissions.ts)), so an
upgrade that changes a role reaches every workspace. Roles are still rows in the database (each
member points at one), but the public core has no way to create, edit or delete a role. Custom roles
and finer access control are part of Drippy Cloud's paid plans; see the plan's "What lives where".

## Permissions

Defined in [`packages/shared/src/permissions.ts`](../packages/shared/src/permissions.ts).

| Permission | Allows |
| --- | --- |
| `workspace.manage` | Rename the workspace and change its settings |
| `members.manage` | Invite, remove and change the role of members and guests; set guest shares; delete anyone's comment |
| `structure.manage` | Create, rename, archive and delete Spaces, Folders and Lists |
| `settings.manage` | Edit statuses, custom fields, tags and Drips |
| `integrations.manage` | Add, change and delete webhooks |
| `views.manage` | Create, edit and delete saved views |
| `tasks.create` | Create tasks |
| `tasks.edit` | Edit tasks; add new tags while tagging (guests can tag with existing tags only) |
| `tasks.delete` | Delete tasks |
| `comments.create` | Write comments |

## Built-in roles

Seeded into every new workspace. **Roles** in the sidebar shows this table to anyone with
`members.manage`.

| Role | Kind | Permissions |
| --- | --- | --- |
| Owner | member | All. Cannot be edited |
| Admin | member | All except `workspace.manage` |
| Member | member | `views.manage`, `tasks.create`, `tasks.edit`, `tasks.delete`, `comments.create` |
| Client guest | guest | `comments.create` |

Safety rules:

- Only an owner can make someone an owner, or change or remove an owner.
- A workspace always keeps at least one owner.
- A role row that is not built in (the core never creates one) uses the permissions stored on it.
- Anyone can leave a workspace (remove their own membership), except the last owner.
- Deleting an account (Your account, or `drippy admin user:delete`) is refused while the person is the last owner of a workspace that others use. Workspaces nobody else is in are deleted with the account; tasks, comments and history in shared ones stay, without the name.

## Members and guests

A role's `kind` decides how much of the workspace someone sees.

**Members** see every Space, Folder and List. Their permissions decide what they can change.

**Guests** (usually clients) see only what has been shared with them in `guest_shares`:

- Sharing a **List** shares that List.
- Sharing a **Folder** shares every List in it and in its sub-folders.
- Sharing a **Space** shares every List in it.
- Each share is **view** (read only, `canComment: false`), **comment** (read and comment, the
  default) or **edit** (`canEdit: true`: also create and edit tasks; always includes commenting).
  When several shares reach the same List, the most generous one applies.
- Guests never delete tasks, never see settings, invites or other Lists, and see members' names
  but not their email addresses.
- The sidebar shows guests their shared Lists plus the Spaces and Folders above them, nothing else.
- Anything hidden from a guest returns `404`, as if it did not exist.

Guests are only notified about tasks they can see, and search only returns what is shared with
them.

Guests cannot create API tokens or see webhooks. Every member can create personal API tokens; a
token has exactly its owner's permissions.

Guests are free on every plan.

## Invites

Someone with `members.manage` creates an invite for an email address and a role (and, for a
guest role, the shares to grant). The API returns a link once; only its hash is stored. The person
opens the link, signs up or signs in **with that email**, and accepts. Links expire after 14 days
and work once. Drippy emails the link when the server has email set up; the person who sent the
invite also sees it once, to pass on by hand.

## AI assistants

An assistant connected over MCP acts as the person who connected it, through an API token for one
workspace, and calls the same routes the app does, so it has exactly that person's permissions.
Guests cannot connect assistants, as they cannot have API tokens. See [AI assistants](assistants.md).

## Where it is enforced

`loadAccess()` in [`apps/api/src/data/access.ts`](../apps/api/src/data/access.ts) builds the
caller's access for each request: role, permission set, and for guests the visible and editable
List ids. Routes call `a.require(permission)`, `a.requireList(id, 'read' | 'edit')` or
`a.loadList(id, mode)`. The rules are covered by `apps/api/test/permissions.test.ts`.
