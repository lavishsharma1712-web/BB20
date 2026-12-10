import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, formatDate } from '../api.js';
import { useAuth, useToast } from '../store.jsx';
import { EmptyState, ErrorNote, Notice, PageHead, Spinner, StatusBadge } from '../ui.jsx';

function PollBody({ poll, onVoted }) {
  const { user } = useAuth();
  const { push } = useToast();
  const navigate = useNavigate();
  const [choice, setChoice] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const showResults = !poll.isOpen || poll.hasVoted;

  const toggle = (id) => {
    if (!poll.allowMultiple) {
      setChoice([id]);
      return;
    }
    setChoice((list) => {
      if (list.includes(id)) return list.filter((x) => x !== id);
      if (list.length >= poll.maxChoices) return [...list.slice(1), id];
      return [...list, id];
    });
  };

  const submit = async () => {
    setError('');
    if (!choice.length) {
      setError('Select an option first.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.post(`/polls/${poll.id}/vote`, { optionIds: choice });
      push(res.message || 'Vote recorded.', 'success');
      onVoted(res.poll);
    } catch (err) {
      setError(err.message);
      if (err.payload?.alreadyVoted) onVoted({ ...poll, hasVoted: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      {error ? <ErrorNote>{error}</ErrorNote> : null}

      <div className="stack mt-2">
        {poll.options.map((o) => {
          const selected = choice.includes(o.id);
          return (
            <div key={o.id}>
              {showResults ? (
                <div className={`option ${poll.myVotes?.includes(o.id) ? 'mine' : ''}`}>
                  <div className="row between">
                    <span style={{ fontWeight: 600 }}>
                      {o.label}
                      {poll.myVotes?.includes(o.id) ? <span className="dim"> · your vote</span> : null}
                    </span>
                    <span style={{ color: 'var(--gold)', fontWeight: 700 }}>{o.percentage}%</span>
                  </div>
                  <div className="progress mt-1">
                    <i style={{ width: `${Math.max(2, o.percentage)}%` }} />
                  </div>
                  <div className="dim mt-1">{o.votes} votes</div>
                </div>
              ) : (
                <button
                  type="button"
                  className={`option option-btn ${selected ? 'selected' : ''}`}
                  onClick={() => toggle(o.id)}
                  aria-pressed={selected}
                >
                  <span className="option-mark" aria-hidden="true">
                    {selected ? '✓' : ''}
                  </span>
                  <span style={{ fontWeight: 600 }}>{o.label}</span>
                </button>
              )}
            </div>
          );
        })}
      </div>

      {!showResults ? (
        <div className="mt-2">
          {user ? (
            <button type="button" className="btn btn-gold btn-block" onClick={submit} disabled={busy}>
              {busy ? 'Recording…' : 'Submit verified vote'}
            </button>
          ) : (
            <div className="card card-pad-sm">
              <p className="muted">Log in to vote. Votes are validated on the server and limited to one ballot per account.</p>
              <button type="button" className="btn btn-gold btn-sm mt-1" onClick={() => navigate('/login?next=/polls')}>
                Log in to vote
              </button>
            </div>
          )}
          <p className="dim mt-1" style={{ fontSize: '0.78rem' }}>
            {poll.allowMultiple ? `You may choose up to ${poll.maxChoices} options. ` : ''}
            {poll.duplicateRule === 'once_per_user_per_day'
              ? 'This poll allows one ballot per account per day.'
              : 'This poll allows one ballot per account.'}
          </p>
        </div>
      ) : (
        <p className="dim mt-2">
          {poll.hasVoted ? 'Your ballot is recorded. ' : ''}
          {poll.isOpen ? 'Live results update as votes arrive.' : 'This poll is closed — results are final.'}
        </p>
      )}
    </div>
  );
}

export default function Polls() {
  const [polls, setPolls] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    api
      .get('/polls')
      .then((res) => alive && setPolls(res.polls))
      .catch((err) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, []);

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!polls) return <Spinner label="Loading polls…" />;

  const active = polls.filter((p) => p.isOpen);
  const closed = polls.filter((p) => !p.isOpen);

  return (
    <>
      <PageHead eyebrow="Have your say" title="Polls &amp; voting">
        Every vote below is a real database record from a signed-in account. Totals and percentages are calculated from
        stored ballots only.
      </PageHead>

      <Notice>
        These are community fan polls. They are not official Bigg Boss voting, and results do not influence the
        television show.
      </Notice>

      <h2 className="mt-3" style={{ fontSize: '1.3rem' }}>
        Open now
      </h2>
      {active.length ? (
        <div className="grid cols-2 mt-2">
          {active.map((poll) => (
            <article className="card" key={poll.id}>
              <div className="row between">
                <StatusBadge status="active" />
                <span className="dim">
                  {poll.totalVotes} votes · {poll.participantCount} voters
                </span>
              </div>
              <h3 className="card-title mt-1">{poll.title}</h3>
              <p className="muted" style={{ fontSize: '0.88rem' }}>
                {poll.description}
              </p>
              {poll.endsAt ? <div className="dim">Closes {formatDate(poll.endsAt, true)}</div> : null}
              <div className="stack mt-2">
                {[...poll.options]
                  .sort((a, b) => b.votes - a.votes)
                  .slice(0, 3)
                  .map((o) => (
                    <div key={o.id}>
                      <div className="row between" style={{ fontSize: '0.84rem' }}>
                        <span>{o.label}</span>
                        <span style={{ color: 'var(--gold)' }}>{o.percentage}%</span>
                      </div>
                      <div className="progress mt-1">
                        <i style={{ width: `${Math.max(2, o.percentage)}%` }} />
                      </div>
                    </div>
                  ))}
              </div>
              <Link to={`/polls/${poll.id}`} className="btn btn-gold btn-sm btn-block mt-2">
                {poll.hasVoted ? 'See results' : 'Vote in this poll'}
              </Link>
            </article>
          ))}
        </div>
      ) : (
        <EmptyState title="No open polls">An admin can publish a new poll from the dashboard.</EmptyState>
      )}

      <h2 className="mt-3" style={{ fontSize: '1.3rem' }}>
        Closed polls
      </h2>
      {closed.length ? (
        <div className="grid cols-2 mt-2">
          {closed.map((poll) => (
            <Link to={`/polls/${poll.id}`} key={poll.id} className="card lift">
              <div className="row between">
                <StatusBadge status="closed" />
                <span className="dim">{poll.totalVotes} votes</span>
              </div>
              <h3 className="card-title mt-1" style={{ fontSize: '1.05rem' }}>
                {poll.title}
              </h3>
              <div className="dim">{poll.endsAt ? `Closed ${formatDate(poll.endsAt)}` : 'Closed'}</div>
            </Link>
          ))}
        </div>
      ) : (
        <p className="dim mt-1">No closed polls yet.</p>
      )}
    </>
  );
}

export function PollDetail() {
  const { id } = useParams();
  const [poll, setPoll] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setPoll(null);
    api
      .get(`/polls/${encodeURIComponent(id)}`)
      .then((res) => alive && setPoll(res.poll))
      .catch((err) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, [id]);

  const sorted = useMemo(() => (poll ? [...poll.options].sort((a, b) => b.votes - a.votes) : []), [poll]);

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!poll) return <Spinner label="Loading poll…" />;

  return (
    <>
      <Link to="/polls" className="dim">
        ← All polls
      </Link>
      <div className="card mt-2" style={{ padding: '1.6rem' }}>
        <div className="row between">
          <StatusBadge status={poll.isOpen ? 'active' : 'closed'} />
          <span className="dim">
            {poll.totalVotes} votes · {poll.participantCount} voters
          </span>
        </div>
        <h1 className="mt-1" style={{ fontSize: 'clamp(1.5rem, 4vw, 2.1rem)' }}>
          {poll.title}
        </h1>
        <p className="muted">{poll.description}</p>
        <div className="row dim" style={{ gap: 12, flexWrap: 'wrap' }}>
          {poll.startsAt ? <span>Opens {formatDate(poll.startsAt, true)}</span> : null}
          {poll.endsAt ? <span>Closes {formatDate(poll.endsAt, true)}</span> : null}
        </div>
        <PollBody poll={poll} onVoted={setPoll} />
      </div>

      <div className="card mt-2">
        <h3 className="card-title">Live standings</h3>
        {sorted.length ? (
          <div className="stack mt-1">
            {sorted.map((o, index) => (
              <div key={o.id} className="rank-row">
                <span className="rank-num">{index + 1}</span>
                <span style={{ flex: 1, minWidth: 0 }}>{o.label}</span>
                <span className="dim">{o.votes}</span>
                <span style={{ color: 'var(--gold)', fontWeight: 700, width: 60, textAlign: 'right' }}>
                  {o.percentage}%
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="dim mt-1">No options in this poll.</p>
        )}
      </div>
    </>
  );
}
