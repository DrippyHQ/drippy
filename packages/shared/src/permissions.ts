/**
 * Permissions are plain strings. Roles are rows in the database that hold a
 * list of these strings, so a workspace can define its own roles without code.
 */
export const PERMISSIONS = {
  'workspace.manage': 'Rename the workspace and change its settings',
  'members.manage': 'Invite, remove and change the role of members and guests',
  'roles.manage': 'Create and edit roles',
  'structure.manage': 'Create, rename, move and archive Spaces, Folders and Lists',
  'settings.manage': 'Edit statuses, custom fields and Drips',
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

/** Seeded into every new workspace. They can be edited, except owner. */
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
