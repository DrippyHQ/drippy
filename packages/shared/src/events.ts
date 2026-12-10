/** Sent over the WebSocket when something in a workspace changes. */
export interface ChangeEvent {
  workspaceId: string;
  /** What changed: 'task', 'comment', 'structure', 'settings', 'members'. */
  topic: 'task' | 'comment' | 'structure' | 'settings' | 'members' | 'views' | 'notifications';
  ids?: string[];
  /** For 'notifications': only these people are told. */
  userIds?: string[];
  actorId?: string;
}
