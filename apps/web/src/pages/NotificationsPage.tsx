import { useNavigate } from 'react-router';
import { patch, post } from '../lib/api.ts';
import { useNotifications, useWsId } from '../lib/queries.ts';

export function NotificationsPage() {
  const ws = useWsId();
  const navigate = useNavigate();
  const query = useNotifications(ws);
  const items = query.data?.notifications ?? [];
  return (
    <div className="inbox-page">
      <header className="page-head inbox-head">
        <div><div className="crumbs muted small">Workspace</div><h1>Inbox</h1></div>
        {!!query.data?.unreadCount && <button className="btn" onClick={() => post(`/w/${ws}/notifications/read-all`).then(() => query.refetch())}>Mark all read</button>}
      </header>
      {query.isLoading ? <p className="muted">Loading…</p> : items.length === 0 ? <div className="empty"><h2>You're all caught up</h2><p className="muted">Mentions will show up here.</p></div> : (
        <div className="inbox-list">
          {items.map((n) => (
            <button className={`inbox-item ${n.readAt ? '' : 'unread'}`} key={n.id} onClick={async () => {
              if (!n.readAt) await patch(`/w/${ws}/notifications/${n.id}/read`, {});
              navigate(`/w/${ws}/l/${n.task.listId}?task=${n.task.id}`);
            }}>
              <span className="inbox-dot" />
              <span className="inbox-copy"><span><b>{n.actor?.name ?? 'Someone'}</b> mentioned you in <b>{n.task.title}</b></span><span className="muted">{n.comment.body}</span><span className="muted small">{new Date(n.createdAt).toLocaleString()}</span></span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
