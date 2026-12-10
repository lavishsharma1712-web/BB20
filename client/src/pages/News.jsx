import { useEffect, useState } from 'react';
import { api, formatDate } from '../api.js';
import { EmptyState, ErrorNote, Notice, PageHead, SampleBadge, Spinner } from '../ui.jsx';

export default function News() {
  const [news, setNews] = useState(null);
  const [categories, setCategories] = useState([]);
  const [category, setCategory] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setNews(null);
    const query = category ? `?category=${encodeURIComponent(category)}` : '';
    api
      .get(`/news${query}`)
      .then((res) => {
        if (!alive) return;
        setNews(res.news);
        if (res.categories?.length) setCategories(res.categories);
      })
      .catch((err) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, [category]);

  if (error) return <ErrorNote>{error}</ErrorNote>;

  return (
    <>
      <PageHead eyebrow="Updates" title="News &amp; announcements">
        Community updates published by the site team. Nothing here is an official broadcaster statement.
      </PageHead>
      <Notice>
        BB20 is an unofficial fan project. Sample announcements are marked and will be replaced as verified information
        becomes available.
      </Notice>

      <div className="chip-row mt-2">
        <button type="button" className={`chip ${category === '' ? 'active' : ''}`} onClick={() => setCategory('')}>
          All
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

      {!news ? (
        <Spinner label="Loading news…" />
      ) : news.length ? (
        <div className="stack-lg mt-2">
          {news.map((item) => (
            <article className="card news-card" key={item.id}>
              {item.imageUrl ? (
                <div className="news-media">
                  <img src={item.imageUrl} alt="" />
                </div>
              ) : null}
              <div>
                <div className="row" style={{ gap: 8 }}>
                  <span className="eyebrow">{item.category}</span>
                  <SampleBadge show={item.isSample} />
                </div>
                <h3 className="card-title mt-1">{item.title}</h3>
                <p className="muted" style={{ whiteSpace: 'pre-wrap' }}>
                  {item.body}
                </p>
                <div className="dim mt-1">Published {formatDate(item.publishedAt, true)}</div>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <EmptyState title="No announcements yet">Published announcements will appear here.</EmptyState>
      )}
    </>
  );
}
