import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth, useToast } from '../store.jsx';
import { Avatar, EmptyState, ErrorNote, Notice, PageHead, Spinner, StatusBadge } from '../ui.jsx';

const PACKS = [1, 5, 10];

function Quota({ voteLine }) {
  const usedPct = voteLine.votesPerUser
    ? Math.min(100, Math.round((voteLine.used / voteLine.votesPerUser) * 100))
    : 0;
  return (
    <div className="card">
      <div className="row between" style={{ gap: '1rem', flexWrap: 'wrap' }}>
        <div>
          <div className="eyebrow">Your ballot</div>
          <h2 style={{ fontSize: 'clamp(1.5rem, 4vw, 2.1rem)', marginTop: 4 }}>
            {voteLine.remaining}{' '}
            <span className="dim" style={{ fontSize: '0.85rem', fontWeight: 500 }}>
              of {voteLine.votesPerUser} votes left
            </span>
          </h2>
        </div>
        <span className={`badge ${voteLine.open ? 'badge-green' : 'badge-red'}`}>
          {voteLine.open ? 'Voting lines open' : 'Voting lines closed'}
        </span>
      </div>
      <div className="progress mt-2">
        <i style={{ width: `${usedPct}%` }} />
      </div>
      <div className="row between mt-1 dim" style={{ fontSize: '0.8rem' }}>
        <span>{voteLine.used} used</span>
        <span>
          {voteLine.totalVotes} votes on the line · {voteLine.ballots} voters
        </span>
      </div>
    </div>
  );
}

function ContestantVoteRow({ c, remaining, open, busy, onVote }) {
  const out = !open || remaining === 0;
  return (
    <article className="card">
      <div className="row between" style={{ gap: 10, alignItems: 'flex-start' }}>
        <Link to={`/contestants/${c.slug}`} className="row" style={{ gap: 10, minWidth: 0 }}>
          <Avatar name={c.name} src={c.imageUrl} />
          <span style={{ minWidth: 0 }}>
            <b style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.name}</b>
            <span className="dim" style={{ fontSize: '0.78rem' }}>
              #{c.rank ?? '—'} · {c.profession || 'Contestant'}
            </span>
          </span>
        </Link>
        <StatusBadge status={c.status} />
      </div>

      <div className="stat-row mt-2">
        <div className="stat">
          <b>{c.votes}</b>
          <span>Votes</span>
        </div>
        <div className="stat">
          <b>{c.percentage}%</b>
          <span>Share</span>
        </div>
        <div className="stat">
          <b>{c.myVotes}</b>
          <span>Yours</span>
        </div>
      </div>

      <div className="progress mt-2">
        <i style={{ width: `${Math.max(2, c.percentage)}%` }} />
      </div>

      <div className="row mt-2" style={{ gap: 8, flexWrap: 'wrap' }}>
        {PACKS.map((n) => (
          <button
            key={n}
            type="button"
            className={`btn btn-sm ${n === 1 ? 'btn-gold' : 'btn-ghost'}`}
            disabled={out || busy || n > remaining}
            onClick={() => onVote(c.id, n)}
          >
            +{n} vote{n === 1 ? '' : 's'}
          </button>
        ))}
        {remaining > 10 ? (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={out || busy}
            onClick={() => onVote(c.id, remaining)}
          >
            Use all {remaining}
          </button>
        ) : null}
      </div>
    </article>
  );
}

export default function Vote() {
  const { user } = useAuth();
  const { push } = useToast();
  const [voteLine, setVoteLine] = useState(null);
  const [error, setError] = useState('');
  const [flash, setFlash] = useState('');
  const [busyId, setBusyId] = useState('');

  const load = useCallback(async () => {
    try {
      const data = await api.get('/vote-line');
      setVoteLine(data.voteLine);
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const vote = async (contestantId, count) => {
    setBusyId(contestantId);
    setFlash('');
    try {
      const res = await api.post('/vote-line', { contestantId, count });
      setVoteLine(res.voteLine);
      setError('');
      setFlash(res.message || 'Votes recorded.');
      push?.(res.message || 'Votes recorded.', 'success');
    } catch (err) {
      setError(err.message);
      push?.(err.message, 'error');
    } finally {
      setBusyId('');
    }
  };

  if (error && !voteLine) return <ErrorNote>{error}</ErrorNote>;
  if (!voteLine) return <Spinner label="Opening the voting line…" />;

  const active = voteLine.contestants.filter((c) => c.status === 'active');
  const others = voteLine.contestants.filter((c) => c.status !== 'active');

  return (
    <>
      <PageHead eyebrow="Voting line" title="Vote for your favourite">
        One open voting line. Every account gets {voteLine.votesPerUser} votes in total and can spread them across
        contestants. All totals are real, server-validated votes.
      </PageHead>

      {user ? (
        <Quota voteLine={voteLine} />
      ) : (
        <div className="card">
          <h3 className="card-title">Log in to vote</h3>
          <p className="muted mt-1">
            Every account gets {voteLine.votesPerUser} votes on the voting line. Log in to use yours, or create a free
            account in a few seconds.
          </p>
          <div className="row mt-2" style={{ gap: 10, flexWrap: 'wrap' }}>
            <Link to="/login?next=%2Fvote" className="btn btn-gold">
              Log in
            </Link>
            <Link to="/register" className="btn btn-ghost">
              Create account
            </Link>
          </div>
        </div>
      )}

      <ErrorNote>{voteLine ? error : ''}</ErrorNote>
      {flash ? <div className="alert alert-success mt-2">{flash}</div> : null}

      {!voteLine.open ? (
        <div className="mt-2">
          <Notice>
            Voting lines are closed right now. Totals below are final for this round; the site owner can open the line
            again from the admin dashboard.
          </Notice>
        </div>
      ) : null}

      <div className="section-head mt-3">
        <div>
          <h2 style={{ fontSize: '1.35rem' }}>On the voting line</h2>
          <p className="dim">Only contestants added by the site owner appear here.</p>
        </div>
        <Link to="/leaderboard" className="btn btn-ghost btn-sm">
          Full leaderboard
        </Link>
      </div>

      {active.length ? (
        <div className="grid cols-3">
          {active.map((c) => (
            <ContestantVoteRow
              key={c.id}
              c={c}
              remaining={user ? voteLine.remaining : 0}
              open={voteLine.open && Boolean(user)}
              busy={busyId === c.id}
              onVote={vote}
            />
          ))}
        </div>
      ) : (
        <EmptyState title="No contestants on the line yet">
          The site owner has not added any active contestants. Check back soon.
        </EmptyState>
      )}

      {others.length ? (
        <>
          <div className="section-head mt-3">
            <div>
              <h2 style={{ fontSize: '1.2rem' }}>No longer active</h2>
              <p className="dim">Eliminated and winning contestants keep their recorded votes.</p>
            </div>
          </div>
          <div className="grid cols-3">
            {others.map((c) => (
              <ContestantVoteRow
                key={c.id}
                c={c}
                remaining={0}
                open={false}
                busy={false}
                onVote={vote}
              />
            ))}
          </div>
        </>
      ) : null}
    </>
  );
}
