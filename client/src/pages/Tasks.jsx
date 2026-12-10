import { useEffect, useState } from 'react';
import { api, formatDate } from '../api.js';
import { EmptyState, ErrorNote, PageHead, SampleBadge, Spinner, StatusBadge, Tabs } from '../ui.jsx';

const TABS = [
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'active', label: 'Current' },
  { id: 'completed', label: 'Completed' },
  { id: 'all', label: 'All' },
];

export default function Tasks() {
  const [tasks, setTasks] = useState(null);
  const [tab, setTab] = useState('all');
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    api
      .get('/tasks')
      .then((res) => alive && setTasks(res.tasks))
      .catch((err) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, []);

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!tasks) return <Spinner label="Loading tasks…" />;

  const visible = tab === 'all' ? tasks : tasks.filter((t) => t.status === tab);

  return (
    <>
      <PageHead eyebrow="Inside the house" title="Tasks &amp; challenges">
        Community task announcements created by the site team. Sample entries are labelled until real information is
        provided.
      </PageHead>
      <Tabs tabs={TABS} value={tab} onChange={setTab} />

      {visible.length ? (
        <div className="grid cols-2 mt-2">
          {visible.map((t) => (
            <article className="card lift" key={t.id}>
              <div className="row between">
                <StatusBadge status={t.status} />
                <SampleBadge show={t.isSample} />
              </div>
              <h3 className="card-title mt-1">{t.title}</h3>
              <p className="muted" style={{ fontSize: '0.9rem' }}>
                {t.description}
              </p>
              <div className="row dim" style={{ gap: 14, flexWrap: 'wrap', fontSize: '0.8rem' }}>
                {t.startsAt ? <span>Starts {formatDate(t.startsAt, true)}</span> : <span>Start date TBA</span>}
                {t.endsAt ? <span>Ends {formatDate(t.endsAt, true)}</span> : null}
              </div>
            </article>
          ))}
        </div>
      ) : (
        <EmptyState title="Nothing scheduled here">An admin can publish tasks from the dashboard.</EmptyState>
      )}
    </>
  );
}
