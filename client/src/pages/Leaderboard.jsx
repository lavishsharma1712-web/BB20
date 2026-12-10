import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { EmptyState, ErrorNote, PageHead, Spinner } from '../ui.jsx';

export default function Leaderboard() {
  const [data, setData] = useState(null);
  const [polls, setPolls] = useState([]);
  const [pollId, setPollId] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/polls').then((res) => setPolls(res.polls || [])).catch(() => {});
  }, []);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const params = new URLSearchParams();
    if (pollId) params.set('pollId', pollId);
    if (status) params.set('status', status);
    api
      .get(`/leaderboard${params.toString() ? `?${params}` : ''}`)
      .then((res) => alive && setData(res))
      .catch((err) => alive && setError(err.message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [pollId, status]);

  if (error) return <ErrorNote>{error}</ErrorNote>;

  const rows = data?.leaderboard || [];

  return (
    <>
      <PageHead eyebrow="Live standings" title="Leaderboard">
        Rankings are computed from votes stored in the database. No votes, totals or positions are generated.
      </PageHead>

      <div className="toolbar">
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <select value={pollId} onChange={(e) => setPollId(e.target.value)} aria-label="Filter by poll" style={{ maxWidth: 280 }}>
            <option value="">All polls (overall popularity)</option>
            {polls.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status" style={{ maxWidth: 190 }}>
            <option value="">Any status</option>
            <option value="active">Active only</option>
            <option value="eliminated">Eliminated</option>
            <option value="winner">Winner</option>
          </select>
        </div>
        <span className="dim">{data ? `${data.totalVotes} verified votes counted` : ''}</span>
      </div>

      {loading && !rows.length ? <Spinner label="Counting ballots…" /> : null}

      {rows.length ? (
        <div className="card mt-2" style={{ padding: '0.6rem' }}>
          <div className="lb-row lb-head">
            <span>#</span>
            <span>Contestant</span>
            <span>Votes</span>
            <span>Share</span>
            <span>Trend</span>
          </div>
          {rows.map((row) => (
            <div className="lb-row" key={row.id}>
              <span className="lb-rank">{row.rank}</span>
              <Link to={`/contestants/${row.slug}`} className="lb-name">
                <span className="poster-sm">
                  {row.imageUrl ? <img src={row.imageUrl} alt="" /> : <span>{row.name.slice(0, 2).toUpperCase()}</span>}
                </span>
                <span style={{ minWidth: 0 }}>
                  <b>{row.name}</b>
                  <span className="dim" style={{ display: 'block', fontSize: '0.76rem' }}>
                    {row.status}
                  </span>
                </span>
              </Link>
              <span>{row.votes}</span>
              <span>
                <span className="row" style={{ gap: 8 }}>
                  <span className="progress" style={{ width: 72 }}>
                    <i style={{ width: `${Math.max(3, row.popularity)}%` }} />
                  </span>
                  <b style={{ color: 'var(--gold)', fontSize: '0.84rem' }}>{row.popularity}%</b>
                </span>
              </span>
              <span className="dim">
                {row.change === null || row.change === undefined
                  ? '—'
                  : row.change > 0
                    ? `▲ ${row.change}`
                    : row.change < 0
                      ? `▼ ${Math.abs(row.change)}`
                      : '–'}
              </span>
            </div>
          ))}
        </div>
      ) : (
        !loading && <EmptyState title="No votes yet">Rankings appear after the first verified vote is recorded.</EmptyState>
      )}

      <p className="dim mt-2" style={{ fontSize: '0.8rem' }}>
        Trend compares the current position with the last recorded snapshot. Snapshots are stored whenever an admin
        records one, so early on many rows will show “—”.
      </p>
    </>
  );
}
