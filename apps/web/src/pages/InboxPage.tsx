import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { post, type Notification } from '../lib/api.ts';
import { keys, useNotifications, useWsId, type InboxTab } from '../lib/queries.ts';

const WHAT: Record<Notification['kind'], string> = {
  assigned: 'assigned you to',
  mentioned: 'mentioned you on',
  commented: 'commented on',
  status_changed: 'changed the status of',
};

const TABS: [InboxTab, string][] = [
  ['all', 'All'],
  ['unread', 'Unread'],
  ['mentioned', 'Mentions'],
  ['assigned', 'Assigned to me'],
];

/** Your notifications in this workspace, newest first. */
export function InboxPage() {
  const ws = useWsId();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [tab, setTab] = useState<InboxTab>('all');
  const inbox = useNotifications(ws, tab);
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
      <div className="tabs" role="tablist">
        {TABS.map(([key, label]) => (
          <button key={key} role="tab" aria-selected={tab === key} className={`chip-btn${tab === key ? ' on' : ''}`} onClick={() => setTab(key)}>
            {label}
            {key === 'unread' && !!inbox.data?.unread && <> · {inbox.data.unread}</>}
          </button>
        ))}
      </div>
      {inbox.isLoading && <p className="muted">Loading…</p>}
      {!inbox.isLoading && items.length === 0 && <p className="muted">{tab === 'all' ? 'Nothing here yet.' : "You're all caught up."}</p>}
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
