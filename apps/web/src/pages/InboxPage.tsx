import { useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { post, type Notification } from '../lib/api.ts';
import { keys, useNotifications, useWsId } from '../lib/queries.ts';

const WHAT: Record<Notification['kind'], string> = {
  assigned: 'assigned you to',
  mentioned: 'mentioned you on',
  commented: 'commented on',
  status_changed: 'changed the status of',
};

/** Your notifications in this workspace, newest first. */
export function InboxPage() {
  const ws = useWsId();
  const nav = useNavigate();
  const qc = useQueryClient();
  const inbox = useNotifications(ws);
  const refresh = () => qc.invalidateQueries({ queryKey: keys.notifications(ws) });

  async function open(n: Notification) {
    if (!n.readAt) await post(`/w/${ws}/notifications/read`, { ids: [n.id] }).then(refresh);
    nav(`/w/${ws}/l/${n.listId}?task=${n.taskId}`);
  }

  const items = inbox.data?.notifications ?? [];
  return (
    <div className="settings">
      <div className="row gap">
        <h1 className="grow">Inbox</h1>
        {!!inbox.data?.unread && (
          <button className="btn small" onClick={() => post(`/w/${ws}/notifications/read`, {}).then(refresh)}>
            Mark all read
          </button>
        )}
      </div>
      <p className="muted">When someone assigns you, mentions you, or comments on or moves your tasks.</p>
      {inbox.isLoading && <p className="muted">Loading…</p>}
      {!inbox.isLoading && items.length === 0 && <p className="muted">Nothing here yet.</p>}
      <ul className="inbox">
        {items.map((n) => (
          <li key={n.id}>
            <button className={`inbox-item${n.readAt ? '' : ' unread'}`} onClick={() => open(n)}>
              <span className="grow">
                <b>{n.actorName ?? 'Someone'}</b> {WHAT[n.kind]} <b>{n.taskTitle}</b>
                {n.kind === 'status_changed' && n.data.statusName && <> → {n.data.statusName}</>}
              </span>
              <span className="muted small">{new Date(n.createdAt).toLocaleString()}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
