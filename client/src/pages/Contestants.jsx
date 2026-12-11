import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { EmptyState, ErrorNote, Notice, PageHead, SampleBadge, Spinner, StatusBadge } from '../ui.jsx';

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'eliminated', label: 'Eliminated' },
  { id: 'winner', label: 'Winner' },
];

export default function Contestants() {
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');

  useEffect(() => {
    let alive = true;
    setList(null);
    api
      .get('/contestants')
      .then((res) => alive && setList(res.contestants))
      .catch((err) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, []);

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!list) return <Spinner label="Loading contestants…" />;

  const visible = list.filter((c) => {
    const matchesStatus = filter === 'all' || c.status === filter;
    const q = query.trim().toLowerCase();
    const matchesQuery = !q || c.name.toLowerCase().includes(q) || (c.profession || '').toLowerCase().includes(q);
    return matchesStatus && matchesQuery;
  });

  return (
    <>
      <PageHead eyebrow="The house" title="Contestants">
        Profiles, popularity and live vote totals for the BB20 fan arena. Every number is calculated from votes stored in
        the database.
      </PageHead>

      <Notice>
        Contestant profiles below are <b>clearly marked sample placeholders</b> until the site owner publishes verified
        information. Nothing here is an official confirmation.
      </Notice>

      <div className="toolbar mt-2">
        <div className="chip-row">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              className={`chip ${filter === f.id ? 'active' : ''}`}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>
        <input
          type="search"
          placeholder="Search by name or profession"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search contestants"
          style={{ maxWidth: 280 }}
        />
      </div>

      {visible.length ? (
        <div className="grid cols-3 mt-2">
          {visible.map((c) => (
            <Link to={`/contestants/${c.slug}`} key={c.id} className="card lift contestant-card">
              <div className="poster">
                {c.imageUrl ? (
                  <img src={c.imageUrl} alt={c.name} />
                ) : (
                  <span className="initials">{c.name.slice(0, 2).toUpperCase()}</span>
                )}
                {c.rank ? <span className="rank-chip">#{c.rank}</span> : null}
                <span className="status-chip">
                  <StatusBadge status={c.status} />
                </span>
              </div>
              <div>
                <div className="row between">
                  <h3 style={{ fontSize: '1.05rem' }}>{c.name}</h3>
                  <SampleBadge show={c.isSample} />
                </div>
                <div className="dim">
                  {c.profession || 'Profession not verified'}
                  {c.age ? ` · ${c.age}` : ''}
                </div>
                {c.team ? <div className="dim">Team {c.team}</div> : null}
              </div>
              <div>
                <div className="row between" style={{ fontSize: '0.8rem' }}>
                  <span className="muted">{c.votes} votes</span>
                  <span style={{ color: 'var(--gold)', fontWeight: 700 }}>{c.popularity}%</span>
                </div>
                <div className="progress mt-1">
                  <i style={{ width: `${Math.max(3, c.popularity)}%` }} />
                </div>
              </div>
            </Link>
          ))}
        </div>
      ) : (
        <EmptyState title="No contestants match">Try another filter or search term.</EmptyState>
      )}
    </>
  );
}

export function ContestantDetail() {
  const { slug } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setData(null);
    api
      .get(`/contestants/${encodeURIComponent(slug)}`)
      .then((res) => alive && setData(res))
      .catch((err) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, [slug]);

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!data) return <Spinner label="Loading profile…" />;

  const c = data.contestant;

  return (
    <>
      <Link to="/contestants" className="dim">
        ← Back to contestants
      </Link>
      <div className="detail-hero mt-2">
        <div className="poster">
          {c.imageUrl ? <img src={c.imageUrl} alt={c.name} /> : <span className="initials">{c.name.slice(0, 2).toUpperCase()}</span>}
        </div>
        <div>
          <div className="row" style={{ gap: 8 }}>
            <StatusBadge status={c.status} />
            <SampleBadge show={c.isSample} />
          </div>
          <h1 className="mt-1">{c.name}</h1>
          <div className="muted">
            {c.profession || 'Profession not verified'}
            {c.age ? ` · Age ${c.age}` : ''}
            {c.team ? ` · Team ${c.team}` : ''}
          </div>
          <div className="stat-row mt-2">
            <div className="stat">
              <b>#{c.rank ?? '—'}</b>
              <span>Rank</span>
            </div>
            <div className="stat">
              <b>{c.votes}</b>
              <span>Verified votes</span>
            </div>
            <div className="stat">
              <b>{c.popularity}%</b>
              <span>Share</span>
            </div>
          </div>
        </div>
      </div>

      <div className="grid cols-2 mt-3">
        <div className="card">
          <h3 className="card-title">Biography</h3>
          <p className="muted mt-1">{c.bio || 'No biography has been published for this contestant yet.'}</p>
          <Notice>
            Fan-written or sample content. The site owner can replace this with verified information from the admin
            dashboard.
          </Notice>
        </div>
        <div className="card">
          <h3 className="card-title">Voting line</h3>
          <p className="muted mt-1">
            Every vote cast on the open voting line counts towards this contestant&apos;s total. Each account gets a fixed
            number of votes in total.
          </p>
          <div className="stat-row mt-2">
            <div className="stat">
              <b>{c.votes}</b>
              <span>Votes</span>
            </div>
            <div className="stat">
              <b>#{c.rank ?? '—'}</b>
              <span>Rank</span>
            </div>
          </div>
          <Link to="/vote" className="btn btn-gold btn-sm btn-block mt-2">
            Go vote
          </Link>
        </div>
      </div>
    </>
  );
}
