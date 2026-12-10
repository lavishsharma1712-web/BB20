import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, timeAgo } from '../api.js';
import { useToast } from '../store.jsx';
import { EmptyState, ErrorNote, PageHead, Spinner } from '../ui.jsx';

const ICONS = {
  poll: '🗳️',
  vote: '✅',
  contestant: '⭐',
  announcement: '📣',
  task: '🎯',
  system: '⚙️',
};

export default function Notifications() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const { push } = useToast();

  const load = () =>
    api
      .get('/notifications')
      .then(setData)
      .catch((err) => setError(err.message));

  useEffect(() => {
    load();
  }, []);

  const markRead = async (id) => {
    await api.post(`/notifications/${id}/read`, {});
    load();
  };

  const markAll = async () => {
    await api.post('/notifications/read-all', {});
    push('All notifications marked as read.', 'success');
    load();
  };

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!data) return <Spinner label="Loading notifications…" />;

  return (
    <>
      <PageHead
        eyebrow="Inbox"
        title="Notifications"
        actions={
          data.unread ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={markAll}>
              Mark all read
            </button>
          ) : null
        }
      >
        New polls, voting reminders, contestant updates, announcements and tasks.
      </PageHead>

      {data.notifications.length ? (
        <div className="stack mt-2">
          {data.notifications.map((n) => (
            <div className={`card notif ${n.readAt ? '' : 'unread'}`} key={n.id}>
              <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
                <span className="notif-icon" aria-hidden="true">
                  {ICONS[n.type] || '🔔'}
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="row between">
                    <b>{n.title}</b>
                    <span className="dim" style={{ fontSize: '0.78rem' }}>
                      {timeAgo(n.createdAt)}
                    </span>
                  </div>
                  <p className="muted" style={{ fontSize: '0.88rem' }}>
                    {n.body}
                  </p>
                  <div className="row" style={{ gap: 10, marginTop: 6 }}>
                    {n.link ? (
                      <Link to={n.link} className="btn btn-ghost btn-sm">
                        Open
                      </Link>
                    ) : null}
                    {!n.readAt ? (
                      <button type="button" className="btn btn-sm" onClick={() => markRead(n.id)}>
                        Mark read
                      </button>
                    ) : (
                      <span className="dim" style={{ fontSize: '0.78rem' }}>
                        Read
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <EmptyState title="You're all caught up">New polls, announcements and tasks will show up here.</EmptyState>
      )}
    </>
  );
}
