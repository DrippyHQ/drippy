/** Sent over the WebSocket when something in a workspace changes. */
export interface ChangeEvent {
  workspaceId: string;
  /** What changed: 'task', 'comment', 'structure', 'settings', 'members'. */
  topic: 'task' | 'comment' | 'notification' | 'structure' | 'settings' | 'members' | 'views';
  ids?: string[];
  actorId?: string;
}
