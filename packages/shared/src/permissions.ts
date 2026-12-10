/**
 * Permissions are plain strings. Every workspace has the four built-in roles
 * below; their permissions are fixed here, in code. Roles are still rows in
 * the database (members point at them), so a role row can carry its own list
 * of these strings, but the public core has no way to create or edit one.
 */
export const PERMISSIONS = {
  'workspace.manage': 'Rename the workspace and change its settings',
  'members.manage': 'Invite, remove and change the role of members and guests',
  'structure.manage': 'Create, rename, move and archive Spaces, Folders and Lists',
  'settings.manage': 'Edit statuses, custom fields and Drips',
  'integrations.manage': 'Set up webhooks for other apps',
  'views.manage': 'Create and edit shared views',
  'tasks.create': 'Create tasks',
  'tasks.edit': 'Edit tasks',
  'tasks.delete': 'Delete tasks',
  'comments.create': 'Write comments',
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export type RoleKind = 'member' | 'guest';

export interface SystemRole {
  key: string;
  name: string;
  kind: RoleKind;
  permissions: Permission[];
}

/** Seeded into every new workspace. Their permissions always come from here. */
export const SYSTEM_ROLES: SystemRole[] = [
  { key: 'owner', name: 'Owner', kind: 'member', permissions: ALL_PERMISSIONS },
  {
    key: 'admin',
    name: 'Admin',
    kind: 'member',
    permissions: ALL_PERMISSIONS.filter((p) => p !== 'workspace.manage'),
  },
  {
    key: 'member',
    name: 'Member',
    kind: 'member',
    permissions: ['views.manage', 'tasks.create', 'tasks.edit', 'tasks.delete', 'comments.create'],
  },
  {
    // Guests (usually clients) only ever see what has been shared with them.
    key: 'guest',
    name: 'Client guest',
    kind: 'guest',
    permissions: ['comments.create'],
  },
];

/**
 * What a role may do. Built-in roles always use the permissions above, so an
 * upgrade that changes them reaches every workspace. Any other role row uses
 * its stored list.
 */
export function rolePermissions(role: { systemKey: string | null; permissions: string[] }): string[] {
  const builtIn = role.systemKey ? SYSTEM_ROLES.find((r) => r.key === role.systemKey) : undefined;
  return builtIn ? [...builtIn.permissions] : role.permissions.filter((p) => p in PERMISSIONS);
}
