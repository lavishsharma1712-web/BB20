import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatDate } from '../api.js';
import { useAuth, useSettings } from '../store.jsx';
import {
  Countdown,
  EmptyState,
  ErrorNote,
  Notice,
  PageHead,
  SampleBadge,
  SectionHead,
  SkeletonCards,
  Spinner,
  StatusBadge,
} from '../ui.jsx';

function Hero({ data }) {
  const { settings } = useSettings();
  const { user } = useAuth();
  const top = data?.leaderboard?.[0];
  const stats = data?.stats;

  return (
    <section className="hero">
      <div className="hero-grid">
        <div>
          <div className="eyebrow">Unofficial fan arena · Season 20</div>
          <h1>
            {settings.heroTitle?.split('—')[0]}
            <br />
            <em>{settings.heroTitle?.split('—')[1]?.trim() || 'Fan Arena'}</em>
          </h1>
          <p className="lede">{settings.heroSubtitle}</p>
          <div className="hero-actions">
            <Link to="/vote" className="btn btn-gold">
              Vote now
            </Link>
            {user ? (
              <Link to="/leaderboard" className="btn btn-ghost">
                Live leaderboard
              </Link>
            ) : (
              <Link to="/register" className="btn btn-ghost">
                Join the community
              </Link>
            )}
          </div>
          <div className="hero-stats">
            <div className="hero-stat">
              <b>{stats?.members ?? '—'}</b>
              <span>Members</span>
            </div>
            <div className="hero-stat">
              <b>{stats?.votes ?? '—'}</b>
              <span>Verified votes</span>
            </div>
            <div className="hero-stat">
              <b>{stats?.contestants ?? '—'}</b>
              <span>Contestants</span>
            </div>
          </div>
        </div>

        <aside className="hero-panel">
          <div className="row between">
            <h3>Top of the house</h3>
            <span className="live-dot" aria-hidden="true" />
          </div>
          {top ? (
            <>
              <div className="row mt-2" style={{ gap: '0.7rem' }}>
                <div
                  className="poster"
                  style={{ width: 54, height: 54, borderRadius: 14, aspectRatio: 'auto', flexShrink: 0 }}
                >
                  {top.imageUrl ? <img src={top.imageUrl} alt="" /> : <span className="initials" style={{ fontSize: '1rem' }}>{top.name?.slice(0, 2).toUpperCase()}</span>}
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700 }}>{top.name}</div>
                  <div className="dim">{top.votes} votes · {top.popularity}%</div>
                </div>
              </div>
              <div className="progress mt-2">
                <i style={{ width: `${Math.max(4, top.popularity)}%` }} />
              </div>
            </>
          ) : (
            <p className="dim mt-2">No votes recorded yet. Be the first to vote.</p>
          )}
          <div className="mt-3">
            {(data?.leaderboard || []).slice(1, 5).map((row) => (
              <div className="hero-rank" key={row.id}>
                <span className="n">{row.rank}</span>
                <span className="name">{row.name}</span>
                <span className="votes">{row.votes}</span>
              </div>
            ))}
          </div>
          <Link to="/leaderboard" className="btn btn-ghost btn-sm btn-block mt-2">
            Full leaderboard
          </Link>
        </aside>
      </div>
    </section>
  );
}

function VoteLineCard({ voteLine }) {
  const top = (voteLine.contestants || []).slice(0, 4);
  return (
    <article className="card lift">
      <div className="row between">
        <span className={`badge ${voteLine.open ? 'badge-green' : 'badge-red'}`}>
          {voteLine.open ? 'Voting lines open' : 'Voting lines closed'}
        </span>
        <span className="dim">{voteLine.totalVotes} votes</span>
      </div>
      <h3 className="card-title mt-1">One line, {voteLine.votesPerUser} votes per account</h3>
      <p className="muted" style={{ fontSize: '0.88rem' }}>
        Spread your {voteLine.votesPerUser} votes across your favourites. Every vote is validated and stored on the
        server, so totals and rankings are always real.
      </p>
      {top.length ? (
        <div className="stack mt-2">
          {top.map((c) => (
            <div key={c.id}>
              <div className="row between" style={{ fontSize: '0.82rem' }}>
                <span className="muted">
                  #{c.rank} · {c.name}
                </span>
                <span style={{ color: 'var(--gold)', fontWeight: 700 }}>{c.percentage}%</span>
              </div>
              <div className="progress mt-1">
                <i style={{ width: `${Math.max(3, c.percentage)}%` }} />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="dim mt-2">No contestants on the voting line yet.</p>
      )}
      <Link to="/vote" className="btn btn-gold btn-sm btn-block mt-3">
        {voteLine.open ? 'Open the voting line' : 'View final results'}
      </Link>
    </article>
  );
}

export default function Home() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    api
      .get('/home')
      .then((res) => alive && setData(res))
      .catch((err) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, []);

  if (error) {
    return (
      <div className="mt-3">
        <ErrorNote>{error}</ErrorNote>
      </div>
    );
  }

  if (!data) return <Spinner label="Preparing the arena…" />;

  return (
    <>
      <Hero data={data} />

      {data.settings?.sampleNotice ? (
        <div className="mt-3">
          <Notice>
            <b>Sample data:</b> {data.settings.sampleNotice}
          </Notice>
        </div>
      ) : null}

      <section className="section">
        <SectionHead
          title="Featured contestants"
          subtitle="Ranked by real community votes recorded in this app."
          action={
            <Link to="/contestants" className="btn btn-ghost btn-sm">
              All contestants
            </Link>
          }
        />
        {data.featuredContestants?.length ? (
          <div className="grid cols-3">
            {data.featuredContestants.map((c) => (
              <Link to={`/contestants/${c.slug}`} key={c.id} className="card lift contestant-card">
                <div className="poster">
                  {c.imageUrl ? <img src={c.imageUrl} alt={c.name} /> : <span className="initials">{c.name.slice(0, 2).toUpperCase()}</span>}
                  {c.rank ? <span className="rank-chip">#{c.rank}</span> : null}
                  <span className="status-chip">
                    <StatusBadge status={c.status} />
                  </span>
                </div>
                <div>
                  <div className="row between">
                    <h3 style={{ fontSize: '1.05rem' }}>{c.name}</h3>
                    <span style={{ color: 'var(--gold)', fontWeight: 700, fontSize: '0.85rem' }}>{c.votes}</span>
                  </div>
                  <div className="dim">{c.profession || 'Contestant'}</div>
                </div>
                <div className="progress">
                  <i style={{ width: `${Math.max(3, c.popularity || 0)}%` }} />
                </div>
              </Link>
            ))}
          </div>
        ) : (
          <EmptyState title="No contestants yet">An admin can add contestants from the dashboard.</EmptyState>
        )}
      </section>

      <section className="section">
        <SectionHead
          title="Voting line"
          subtitle={`One open voting line · ${data.voteLine?.votesPerUser ?? 99} votes per account.`}
          action={
            <Link to="/vote" className="btn btn-ghost btn-sm">
              Open voting line
            </Link>
          }
        />
        {data.voteLine ? (
          <div className="grid cols-2">
            <VoteLineCard voteLine={data.voteLine} />
            <div className="card">
              <h3 className="card-title">Your ballot</h3>
              {user ? (
                <>
                  <div className="stat-row mt-2">
                    <div className="stat">
                      <b>{data.voteLine.remaining}</b>
                      <span>Votes left</span>
                    </div>
                    <div className="stat">
                      <b>{data.voteLine.used}</b>
                      <span>Votes used</span>
                    </div>
                    <div className="stat">
                      <b>{data.voteLine.ballots}</b>
                      <span>Voters</span>
                    </div>
                  </div>
                  <Link to="/vote" className="btn btn-gold btn-sm btn-block mt-2">
                    Use my votes
                  </Link>
                </>
              ) : (
                <>
                  <p className="muted mt-1">
                    Log in to use your {data.voteLine.votesPerUser} votes on the open voting line.
                  </p>
                  <Link to="/login?next=%2Fvote" className="btn btn-gold btn-sm btn-block mt-2">
                    Log in to vote
                  </Link>
                </>
              )}
            </div>
          </div>
        ) : (
          <EmptyState title="Voting line is not ready yet">
            The site owner can open it from the admin dashboard.
          </EmptyState>
        )}
      </section>

      <section className="section">
        <div className="grid cols-2">
          <div className="card">
            <Countdown target={data.settings?.countdownTarget} label={data.settings?.countdownLabel} />
            <p className="dim mt-2">
              Countdown target is configured by the site owner. It is a community event timer, not an official broadcast
              schedule.
            </p>
          </div>
          <div className="card">
            <div className="row between">
              <h3 className="card-title">Latest announcements</h3>
              <Link to="/news" className="dim">
                All news →
              </Link>
            </div>
            {data.announcements?.length ? (
              <div className="stack mt-1">
                {data.announcements.map((a) => (
                  <div key={a.id} className="mini-row">
                    <div style={{ minWidth: 0 }}>
                      <div className="row" style={{ gap: 6 }}>
                        <span style={{ fontWeight: 600 }}>{a.title}</span>
                        <SampleBadge show={a.isSample} />
                      </div>
                      <div className="dim">
                        {a.category} · {formatDate(a.publishedAt)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="dim mt-2">No announcements published yet.</p>
            )}
          </div>
        </div>
      </section>

      <section className="section">
        <SectionHead
          title="Upcoming tasks & events"
          subtitle="Announced by the community team."
          action={
            <Link to="/tasks" className="btn btn-ghost btn-sm">
              Task board
            </Link>
          }
        />
        {data.tasks?.length ? (
          <div className="grid cols-3">
            {data.tasks.map((t) => (
              <article className="card lift" key={t.id}>
                <div className="row between">
                  <StatusBadge status={t.status} />
                  <SampleBadge show={t.isSample} />
                </div>
                <h3 className="card-title mt-1" style={{ fontSize: '1rem' }}>
                  {t.title}
                </h3>
                <p className="dim">{t.description}</p>
                <div className="dim mt-1">
                  {t.startsAt ? formatDate(t.startsAt) : 'Date to be announced'}
                </div>
              </article>
            ))}
          </div>
        ) : (
          <EmptyState title="No tasks scheduled">Task announcements will show up here.</EmptyState>
        )}
      </section>

      <section className="section">
        <div className="card" style={{ textAlign: 'center', padding: '2.6rem 1.4rem' }}>
          <div className="eyebrow">Join the house</div>
          <h2 className="mt-1" style={{ fontSize: 'clamp(1.6rem, 4vw, 2.4rem)' }}>
            Make your voice count
          </h2>
          <p className="muted mt-1" style={{ maxWidth: '52ch', marginInline: 'auto' }}>
            Create a free account to use your votes on the open voting line, track your voting history and get notified
            about new tasks and announcements.
          </p>
          <div className="row" style={{ justifyContent: 'center', marginTop: '1.4rem' }}>
            <Link to="/register" className="btn btn-gold">
              Join the BB20 community
            </Link>
            <Link to="/vote" className="btn btn-ghost">
              Open voting line
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
