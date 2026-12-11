import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatDate } from '../api.js';
import { Badge, EmptyState, ErrorNote, PageHead, SectionHead, Spinner } from '../ui.jsx';
import { useAuth } from '../store.jsx';

const PROVIDER_LABEL = { youtube: 'YouTube', dailymotion: 'Dailymotion', vimeo: 'Vimeo' };

function withAutoplay(embedUrl, autoplay) {
  if (!embedUrl) return '';
  if (!autoplay) return embedUrl;
  return `${embedUrl}${embedUrl.includes('?') ? '&' : '?'}autoplay=1&mute=1&playsinline=1`;
}

function Player({ video, autoplay = false }) {
  return (
    <div className="video-frame">
      <iframe
        key={video.id}
        src={withAutoplay(video.embedUrl, autoplay)}
        title={video.title}
        loading="lazy"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
      />
    </div>
  );
}

export default function Videos() {
  const { isAdmin } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [category, setCategory] = useState('all');
  const [selectedId, setSelectedId] = useState(null);

  useEffect(() => {
    let alive = true;
    api
      .get('/videos')
      .then((res) => {
        if (!alive) return;
        setData(res);
        setSelectedId(res.liveVideoId || res.videos?.[0]?.id || null);
      })
      .catch((err) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, []);

  const videos = data?.videos || [];
  const categories = data?.categories || [];

  const filtered = useMemo(
    () => (category === 'all' ? videos : videos.filter((v) => v.category === category)),
    [videos, category]
  );

  const selected = videos.find((v) => v.id === selectedId) || filtered[0] || null;

  return (
    <>
      <PageHead eyebrow="Videos / 24x7" title="24x7 video room">
        Live feed aur highlight clips — owner ke add kiye embed links se seedha yahin chalte hain. Playback provider
        (YouTube, Dailymotion, Vimeo) ke apne player me hota hai.
      </PageHead>

      {error ? <ErrorNote>{error}</ErrorNote> : null}
      {!data && !error ? <Spinner label="Loading the 24x7 room…" /> : null}

      {data && !videos.length ? (
        <EmptyState
          title="24x7 room abhi khaali hai"
          action={
            isAdmin ? (
              <Link to="/admin" className="btn btn-gold">
                Admin dashboard me video add karo
              </Link>
            ) : (
              <Link to="/news" className="btn btn-ghost">
                News dekho
              </Link>
            )
          }
        >
          {isAdmin
            ? 'Admin → Videos tab me YouTube/Dailymotion/Vimeo link paste karo, video yahan turant dikhegi.'
            : 'Jab owner video embed add karega, wo yahan 24x7 chalegi.'}
        </EmptyState>
      ) : null}

      {selected ? (
        <div className="card card-pad mt-2">
          <div className="row between" style={{ marginBottom: '0.9rem', flexWrap: 'wrap', gap: '0.6rem' }}>
            <div className="row" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
              {selected.isLive ? <Badge tone="red">Live now</Badge> : null}
              <Badge tone="gold">{PROVIDER_LABEL[selected.provider] || selected.provider}</Badge>
              <Badge>{selected.category}</Badge>
            </div>
            <a className="btn btn-ghost btn-sm" href={selected.watchUrl} target="_blank" rel="noreferrer noopener">
              Open in {PROVIDER_LABEL[selected.provider] || 'provider'}
            </a>
          </div>

          <Player video={selected} autoplay={selected.isLive} />

          <h2 className="mt-2" style={{ fontSize: '1.35rem' }}>
            {selected.title}
          </h2>
          {selected.description ? <p className="muted mt-1">{selected.description}</p> : null}
          <p className="dim mt-1">Added {formatDate(selected.addedAt)}</p>
        </div>
      ) : null}

      {videos.length ? (
        <>
          <div className="chip-row mt-3">
            <button
              type="button"
              className={`chip ${category === 'all' ? 'active' : ''}`}
              onClick={() => setCategory('all')}
            >
              All ({videos.length})
            </button>
            {categories.map((c) => (
              <button
                key={c}
                type="button"
                className={`chip ${category === c ? 'active' : ''}`}
                onClick={() => setCategory(c)}
              >
                {c}
              </button>
            ))}
          </div>

          <SectionHead title="More from the room" subtitle="Card par click karke player me chalao." />

          <div className="grid cols-3">
            {filtered.map((video) => (
              <button
                key={video.id}
                type="button"
                className={`card video-card ${selected && video.id === selected.id ? 'active' : ''}`}
                onClick={() => {
                  setSelectedId(video.id);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                aria-label={`Play ${video.title}`}
              >
                <span className="video-thumb">
                  {video.thumbnailUrl ? (
                    <img src={video.thumbnailUrl} alt="" loading="lazy" />
                  ) : (
                    <span className="video-thumb-fallback" aria-hidden="true">
                      ▶
                    </span>
                  )}
                  <span className="video-play" aria-hidden="true">
                    ▶
                  </span>
                  {video.isLive ? <span className="video-live">Live</span> : null}
                </span>
                <span className="video-meta">
                  <b>{video.title}</b>
                  <span className="dim">
                    {PROVIDER_LABEL[video.provider] || video.provider} · {video.category}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </>
      ) : null}
    </>
  );
}
