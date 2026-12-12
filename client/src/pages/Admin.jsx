import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, formatDate, timeAgo } from '../api.js';
import { useAuth, useToast } from '../store.jsx';
import { Badge, EmptyState, ErrorNote, Field, Notice, Spinner, StatusBadge } from '../ui.jsx';

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'users', label: 'Users' },
  { id: 'contestants', label: 'Contestants' },
  { id: 'polls', label: 'Polls' },
  { id: 'news', label: 'News' },
  { id: 'videos', label: 'Videos 24x7' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'banners', label: 'Banners' },
  { id: 'settings', label: 'Settings' },
  { id: 'audit', label: 'Audit log' },
];

const EMPTY_CONTESTANT = {
  name: '',
  imageUrl: '',
  bio: '',
  age: '',
  profession: '',
  team: '',
  status: 'active',
  isSample: true,
};

function useResource(path) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    api
      .get(path)
      .then((res) => {
        setData(res);
        setError('');
      })
      .catch((err) => setError(err.message));
  }, [path]);
  useEffect(() => {
    load();
  }, [load]);
  return { data, error, reload: load, setData };
}

/* --------------------------------- overview -------------------------------- */

function Overview() {
  const { data, error } = useResource('/admin/overview');
  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!data) return <Spinner label="Loading dashboard…" />;
  const s = data.stats;
  const cards = [
    ['Members', s.users],
    ['Contestants', s.contestants],
    ['Polls', s.polls],
    ['Votes recorded', s.votes],
    ['Votes today', s.votesToday],
    ['Active polls', s.activePolls],
    ['Announcements', s.announcements],
    ['Admins', s.admins],
  ];
  return (
    <>
      <div className="grid cols-4">
        {cards.map(([label, value]) => (
          <div className="card stat-card" key={label}>
            <span className="dim">{label}</span>
            <b>{value}</b>
          </div>
        ))}
      </div>

      {s.sampleContestants ? (
        <Notice>
          {s.sampleContestants} contestant record(s) are marked as sample data. Replace them with verified information
          before publishing them on the site.
        </Notice>
      ) : null}

      <div className="grid cols-2 mt-2">
        <div className="card">
          <h3 className="card-title">Top 5 by verified votes</h3>
          {data.leaderboard.length ? (
            data.leaderboard.map((row) => (
              <div className="hist-row" key={row.id}>
                <div>
                  <b>
                    #{row.rank} {row.name}
                  </b>
                  <div className="dim" style={{ fontSize: '0.78rem' }}>
                    {row.votes} votes · {row.popularity}%
                  </div>
                </div>
                <StatusBadge status={row.status} />
              </div>
            ))
          ) : (
            <EmptyState title="No votes yet" />
          )}
        </div>
        <div className="card">
          <h3 className="card-title">Your permissions</h3>
          <div className="chip-row">
            {(data.permissions || []).map((p) => (
              <span className="chip active" key={p}>
                {p}
              </span>
            ))}
          </div>
          <h3 className="card-title mt-2">Recent admin activity</h3>
          {data.recentAudit.slice(0, 6).map((a) => (
            <div className="hist-row" key={a.id}>
              <div>
                <b>{a.action}</b>
                <div className="dim" style={{ fontSize: '0.78rem' }}>
                  {a.actorEmail} · {a.entity}
                </div>
              </div>
              <span className="dim" style={{ fontSize: '0.75rem' }}>
                {timeAgo(a.createdAt)}
              </span>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

/* ---------------------------------- users ---------------------------------- */

function Users() {
  const { data, error, reload } = useResource('/admin/users');
  const { push } = useToast();
  const [query, setQuery] = useState('');

  const act = async (id, body, message) => {
    try {
      await api.patch(`/admin/users/${id}`, body);
      push(message, 'success');
      reload();
    } catch (err) {
      push(err.message, 'error');
    }
  };

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!data) return <Spinner label="Loading users…" />;

  const rows = data.users.filter(
    (u) =>
      !query ||
      u.email.toLowerCase().includes(query.toLowerCase()) ||
      u.username.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <>
      <div className="toolbar">
        <input placeholder="Search by email or username" value={query} onChange={(e) => setQuery(e.target.value)} style={{ maxWidth: 320 }} />
        <span className="dim">{rows.length} member(s)</span>
      </div>
      <div className="card table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Member</th>
              <th>Votes</th>
              <th>Joined</th>
              <th>Role</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((u) => (
              <tr key={u.id}>
                <td>
                  <b>{u.username}</b>
                  <div className="dim" style={{ fontSize: '0.78rem' }}>
                    {u.email}
                  </div>
                </td>
                <td>{u.votes}</td>
                <td className="dim">{formatDate(u.joinedAt)}</td>
                <td>
                  <select
                    value={u.role || ''}
                    onChange={(e) => act(u.id, { role: e.target.value || null }, `Role updated for ${u.username}.`)}
                  >
                    <option value="">member</option>
                    {data.assignableRoles.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <button
                    type="button"
                    className={`btn btn-sm ${u.isBlocked ? 'btn-gold' : 'btn-ghost'}`}
                    onClick={() =>
                      act(u.id, { isBlocked: !u.isBlocked }, u.isBlocked ? `${u.username} unblocked.` : `${u.username} blocked.`)
                    }
                  >
                    {u.isBlocked ? 'Unblock' : 'Block'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="dim mt-1" style={{ fontSize: '0.78rem' }}>
        Roles are enforced on the server for every admin request. You cannot change your own role or block yourself.
      </p>
    </>
  );
}

/* ------------------------------- contestants ------------------------------- */

function ContestantsAdmin() {
  const { data, error, reload } = useResource('/admin/contestants');
  const { push } = useToast();
  const [form, setForm] = useState(EMPTY_CONTESTANT);
  const [editing, setEditing] = useState(null);
  const [uploading, setUploading] = useState(false);

  const reset = () => {
    setForm(EMPTY_CONTESTANT);
    setEditing(null);
  };

  const submit = async (e) => {
    e.preventDefault();
    try {
      if (editing) await api.patch(`/admin/contestants/${editing}`, form);
      else await api.post('/admin/contestants', form);
      push(editing ? 'Contestant updated.' : 'Contestant added.', 'success');
      reset();
      reload();
    } catch (err) {
      push(err.message, 'error');
    }
  };

  const edit = (c) => {
    setEditing(c.id);
    setForm({
      name: c.name,
      imageUrl: c.imageUrl || '',
      bio: c.bio || '',
      age: c.age || '',
      profession: c.profession || '',
      team: c.team || '',
      status: c.status,
      isSample: c.isSample,
    });
  };

  const remove = async (c) => {
    if (!window.confirm(`Remove ${c.name}? Contestants with recorded votes cannot be deleted.`)) return;
    try {
      await api.del(`/admin/contestants/${c.id}`);
      push('Contestant removed.', 'success');
      reload();
    } catch (err) {
      push(err.message, 'error');
    }
  };

  const upload = async (file) => {
    if (!file) return;
    setUploading(true);
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      const res = await api.post('/admin/uploads', { dataUrl });
      setForm((f) => ({ ...f, imageUrl: res.url }));
      push('Image uploaded.', 'success');
    } catch (err) {
      push(err.message, 'error');
    } finally {
      setUploading(false);
    }
  };

  if (error) return <ErrorNote>{error}</ErrorNote>;

  return (
    <div className="grid cols-2">
      <div className="card">
        <h3 className="card-title">{editing ? 'Edit contestant' : 'Add contestant'}</h3>
        <form className="stack mt-1" onSubmit={submit}>
          <label className="field">
            <span>Name *</span>
            <input required maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </label>
          <label className="field">
            <span>Image URL</span>
            <input maxLength={500} value={form.imageUrl} onChange={(e) => setForm({ ...form, imageUrl: e.target.value })} />
            <input type="file" accept="image/*" onChange={(e) => upload(e.target.files?.[0])} disabled={uploading} />
            <small className="dim">{uploading ? 'Uploading…' : 'PNG/JPEG/WEBP/GIF up to 3 MB, or paste a URL.'}</small>
          </label>
          <div className="row" style={{ gap: 10 }}>
            <label className="field" style={{ flex: 1 }}>
              <span>Age</span>
              <input
                type="number"
                min="16"
                max="99"
                value={form.age}
                onChange={(e) => setForm({ ...form, age: e.target.value })}
              />
            </label>
            <label className="field" style={{ flex: 2 }}>
              <span>Profession</span>
              <input maxLength={80} value={form.profession} onChange={(e) => setForm({ ...form, profession: e.target.value })} />
            </label>
          </div>
          <div className="row" style={{ gap: 10 }}>
            <label className="field" style={{ flex: 1 }}>
              <span>Team / category</span>
              <input maxLength={40} value={form.team} onChange={(e) => setForm({ ...form, team: e.target.value })} />
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span>Status</span>
              <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                <option value="active">Active</option>
                <option value="eliminated">Eliminated</option>
                <option value="winner">Winner</option>
              </select>
            </label>
          </div>
          <label className="field">
            <span>Biography</span>
            <textarea rows={4} maxLength={2000} value={form.bio} onChange={(e) => setForm({ ...form, bio: e.target.value })} />
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={form.isSample}
              onChange={(e) => setForm({ ...form, isSample: e.target.checked })}
            />
            <span>Mark as sample / unconfirmed data</span>
          </label>
          <div className="row" style={{ gap: 8 }}>
            <button className="btn btn-gold" type="submit">
              {editing ? 'Save changes' : 'Add contestant'}
            </button>
            {editing ? (
              <button className="btn btn-ghost" type="button" onClick={reset}>
                Cancel
              </button>
            ) : null}
          </div>
        </form>
      </div>

      <div className="card">
        <h3 className="card-title">Directory ({data?.contestants.length || 0})</h3>
        {!data ? (
          <Spinner />
        ) : data.contestants.length ? (
          data.contestants.map((c) => (
            <div className="hist-row" key={c.id}>
              <div style={{ minWidth: 0 }}>
                <b>{c.name}</b>
                <div className="dim" style={{ fontSize: '0.78rem' }}>
                  {c.status} · {c.votes} votes {c.isSample ? '· sample' : ''}
                </div>
              </div>
              <div className="row" style={{ gap: 6 }}>
                <button type="button" className="btn btn-sm" onClick={() => edit(c)}>
                  Edit
                </button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => remove(c)}>
                  Delete
                </button>
              </div>
            </div>
          ))
        ) : (
          <EmptyState title="No contestants yet" />
        )}
      </div>
    </div>
  );
}

/* ---------------------------------- polls ---------------------------------- */

function PollsAdmin() {
  const { data, error, reload } = useResource('/admin/polls');
  const contestants = useResource('/admin/contestants');
  const { push } = useToast();
  const [form, setForm] = useState({
    title: '',
    description: '',
    status: 'draft',
    allowMultiple: false,
    duplicateRule: 'once_per_user',
    endsAt: '',
    isFeatured: false,
    options: ['', ''],
  });

  const setOption = (index, value) =>
    setForm((f) => ({ ...f, options: f.options.map((o, i) => (i === index ? value : o)) }));

  const submit = async (e) => {
    e.preventDefault();
    const options = form.options
      .map((label, i) => {
        const match = (contestants.data?.contestants || []).find((c) => c.name === label.trim());
        return label.trim() ? { label: label.trim(), contestantId: match?.id || null, sortOrder: i } : null;
      })
      .filter(Boolean);
    try {
      await api.post('/admin/polls', {
        title: form.title,
        description: form.description,
        status: form.status,
        allowMultiple: form.allowMultiple,
        maxChoices: form.allowMultiple ? Math.min(3, options.length) : 1,
        duplicateRule: form.duplicateRule,
        endsAt: form.endsAt || null,
        isFeatured: form.isFeatured,
        options,
      });
      push('Poll created.', 'success');
      setForm({ ...form, title: '', description: '', options: ['', ''] });
      reload();
    } catch (err) {
      push(err.message, 'error');
    }
  };

  const setStatus = async (poll, status) => {
    try {
      await api.post(`/admin/polls/${poll.id}/status`, { status });
      push(`Poll ${status}.`, 'success');
      reload();
    } catch (err) {
      push(err.message, 'error');
    }
  };

  const remove = async (poll) => {
    if (!window.confirm(`Delete “${poll.title}”? Polls with votes cannot be deleted.`)) return;
    try {
      await api.del(`/admin/polls/${poll.id}`);
      push('Poll deleted.', 'success');
      reload();
    } catch (err) {
      push(err.message, 'error');
    }
  };

  if (error) return <ErrorNote>{error}</ErrorNote>;

  return (
    <div className="grid cols-2">
      <div className="card">
        <h3 className="card-title">Create poll</h3>
        <form className="stack mt-1" onSubmit={submit}>
          <label className="field">
            <span>Title *</span>
            <input required maxLength={160} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </label>
          <label className="field">
            <span>Description</span>
            <textarea rows={2} maxLength={1000} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </label>
          <div className="row" style={{ gap: 10 }}>
            <label className="field" style={{ flex: 1 }}>
              <span>Status</span>
              <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                <option value="draft">Draft</option>
                <option value="active">Active (open voting)</option>
                <option value="closed">Closed</option>
              </select>
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span>Duplicate rule</span>
              <select value={form.duplicateRule} onChange={(e) => setForm({ ...form, duplicateRule: e.target.value })}>
                <option value="once_per_user">One vote per member</option>
                <option value="once_per_user_per_day">One vote per member per day</option>
              </select>
            </label>
          </div>
          <label className="field">
            <span>Closes at (optional)</span>
            <input type="datetime-local" value={form.endsAt} onChange={(e) => setForm({ ...form, endsAt: e.target.value })} />
          </label>
          <div>
            <span className="field-label">Options (match a contestant name to link votes to rankings)</span>
            {form.options.map((option, i) => (
              <div className="row" key={i} style={{ gap: 6, marginBottom: 6 }}>
                <input
                  list="contestant-names"
                  placeholder={`Option ${i + 1}`}
                  value={option}
                  onChange={(e) => setOption(i, e.target.value)}
                />
                {form.options.length > 2 ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => setForm((f) => ({ ...f, options: f.options.filter((_, idx) => idx !== i) }))}
                  >
                    ✕
                  </button>
                ) : null}
              </div>
            ))}
            <datalist id="contestant-names">
              {(contestants.data?.contestants || []).map((c) => (
                <option key={c.id} value={c.name} />
              ))}
            </datalist>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => setForm((f) => ({ ...f, options: [...f.options, ''] }))}
            >
              + Add option
            </button>
          </div>
          <label className="check">
            <input
              type="checkbox"
              checked={form.allowMultiple}
              onChange={(e) => setForm({ ...form, allowMultiple: e.target.checked })}
            />
            <span>Allow multiple choices</span>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={form.isFeatured}
              onChange={(e) => setForm({ ...form, isFeatured: e.target.checked })}
            />
            <span>Feature on homepage</span>
          </label>
          <button className="btn btn-gold" type="submit">
            Create poll
          </button>
        </form>
      </div>

      <div className="card">
        <h3 className="card-title">Polls ({data?.polls.length || 0})</h3>
        {!data ? (
          <Spinner />
        ) : data.polls.length ? (
          data.polls.map((p) => (
            <div className="card" key={p.id} style={{ background: 'var(--surface)', marginBottom: 10 }}>
              <div className="row between">
                <b>{p.title}</b>
                <StatusBadge status={p.status} />
              </div>
              <div className="dim" style={{ fontSize: '0.78rem' }}>
                {p.options?.length || 0} options · {p.totalVotes ?? 0} votes ·{' '}
                {p.duplicateRule === 'once_per_user_per_day' ? 'daily vote' : 'one vote'}
              </div>
              <div className="row mt-1" style={{ gap: 6, flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-sm" onClick={() => setStatus(p, 'active')}>
                  Publish
                </button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setStatus(p, 'closed')}>
                  Close
                </button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setStatus(p, 'draft')}>
                  Draft
                </button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => remove(p)}>
                  Delete
                </button>
              </div>
            </div>
          ))
        ) : (
          <EmptyState title="No polls yet" />
        )}
      </div>
    </div>
  );
}

/* ------------------------------- news & tasks ------------------------------ */

function NewsAdmin() {
  const { data, error, reload } = useResource('/admin/news');
  const { push } = useToast();
  const [form, setForm] = useState({ title: '', body: '', category: 'Update', imageUrl: '', isPublished: true, isSample: true });

  const submit = async (e) => {
    e.preventDefault();
    try {
      await api.post('/admin/news', form);
      push('Announcement published.', 'success');
      setForm({ ...form, title: '', body: '', imageUrl: '' });
      reload();
    } catch (err) {
      push(err.message, 'error');
    }
  };

  const remove = async (item) => {
    if (!window.confirm(`Delete “${item.title}”?`)) return;
    try {
      await api.del(`/admin/news/${item.id}`);
      push('Announcement deleted.', 'success');
      reload();
    } catch (err) {
      push(err.message, 'error');
    }
  };

  if (error) return <ErrorNote>{error}</ErrorNote>;

  return (
    <div className="grid cols-2">
      <div className="card">
        <h3 className="card-title">New announcement</h3>
        <form className="stack mt-1" onSubmit={submit}>
          <label className="field">
            <span>Title *</span>
            <input required maxLength={160} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </label>
          <label className="field">
            <span>Body</span>
            <textarea rows={5} maxLength={4000} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
          </label>
          <div className="row" style={{ gap: 10 }}>
            <label className="field" style={{ flex: 1 }}>
              <span>Category</span>
              <input maxLength={40} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} />
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span>Image URL</span>
              <input maxLength={500} value={form.imageUrl} onChange={(e) => setForm({ ...form, imageUrl: e.target.value })} />
            </label>
          </div>
          <label className="check">
            <input type="checkbox" checked={form.isPublished} onChange={(e) => setForm({ ...form, isPublished: e.target.checked })} />
            <span>Publish immediately (notifies all members)</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={form.isSample} onChange={(e) => setForm({ ...form, isSample: e.target.checked })} />
            <span>Mark as sample / unconfirmed</span>
          </label>
          <button className="btn btn-gold" type="submit">
            Publish
          </button>
        </form>
      </div>
      <div className="card">
        <h3 className="card-title">Published ({data?.news.length || 0})</h3>
        {!data ? (
          <Spinner />
        ) : data.news.length ? (
          data.news.map((n) => (
            <div className="hist-row" key={n.id}>
              <div style={{ minWidth: 0 }}>
                <b>{n.title}</b>
                <div className="dim" style={{ fontSize: '0.78rem' }}>
                  {n.category} · {n.isPublished ? 'published' : 'draft'} · {formatDate(n.publishedAt)}
                </div>
              </div>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => remove(n)}>
                Delete
              </button>
            </div>
          ))
        ) : (
          <EmptyState title="No announcements yet" />
        )}
      </div>
    </div>
  );
}

function TasksAdmin() {
  const { data, error, reload } = useResource('/admin/tasks');
  const { push } = useToast();
  const [form, setForm] = useState({ title: '', description: '', status: 'upcoming', startsAt: '', endsAt: '', isSample: true });

  const submit = async (e) => {
    e.preventDefault();
    try {
      await api.post('/admin/tasks', form);
      push('Task published.', 'success');
      setForm({ ...form, title: '', description: '' });
      reload();
    } catch (err) {
      push(err.message, 'error');
    }
  };

  const remove = async (t) => {
    if (!window.confirm(`Delete “${t.title}”?`)) return;
    try {
      await api.del(`/admin/tasks/${t.id}`);
      push('Task deleted.', 'success');
      reload();
    } catch (err) {
      push(err.message, 'error');
    }
  };

  if (error) return <ErrorNote>{error}</ErrorNote>;

  return (
    <div className="grid cols-2">
      <div className="card">
        <h3 className="card-title">New task</h3>
        <form className="stack mt-1" onSubmit={submit}>
          <label className="field">
            <span>Title *</span>
            <input required maxLength={160} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </label>
          <label className="field">
            <span>Description</span>
            <textarea rows={4} maxLength={2000} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </label>
          <label className="field">
            <span>Status</span>
            <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              <option value="upcoming">Upcoming</option>
              <option value="active">Active</option>
              <option value="completed">Completed</option>
            </select>
          </label>
          <div className="row" style={{ gap: 10 }}>
            <label className="field" style={{ flex: 1 }}>
              <span>Starts</span>
              <input type="datetime-local" value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} />
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span>Ends</span>
              <input type="datetime-local" value={form.endsAt} onChange={(e) => setForm({ ...form, endsAt: e.target.value })} />
            </label>
          </div>
          <label className="check">
            <input type="checkbox" checked={form.isSample} onChange={(e) => setForm({ ...form, isSample: e.target.checked })} />
            <span>Mark as sample / unconfirmed</span>
          </label>
          <button className="btn btn-gold" type="submit">
            Publish task
          </button>
        </form>
      </div>
      <div className="card">
        <h3 className="card-title">Tasks ({data?.tasks.length || 0})</h3>
        {!data ? (
          <Spinner />
        ) : data.tasks.length ? (
          data.tasks.map((t) => (
            <div className="hist-row" key={t.id}>
              <div style={{ minWidth: 0 }}>
                <b>{t.title}</b>
                <div className="dim" style={{ fontSize: '0.78rem' }}>
                  {t.status}
                  {t.startsAt ? ` · ${formatDate(t.startsAt)}` : ''}
                </div>
              </div>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => remove(t)}>
                Delete
              </button>
            </div>
          ))
        ) : (
          <EmptyState title="No tasks yet" />
        )}
      </div>
    </div>
  );
}

/* --------------------------------- banners --------------------------------- */

function Banners() {
  const { data, error, reload } = useResource('/admin/banners');
  const { push } = useToast();
  const [form, setForm] = useState({ title: '', subtitle: '', imageUrl: '', ctaText: '', ctaLink: '', isActive: true, sortOrder: 0 });

  const submit = async (e) => {
    e.preventDefault();
    try {
      await api.post('/admin/banners', form);
      push('Banner created.', 'success');
      setForm({ ...form, title: '', subtitle: '', imageUrl: '' });
      reload();
    } catch (err) {
      push(err.message, 'error');
    }
  };

  if (error) return <ErrorNote>{error}</ErrorNote>;

  return (
    <div className="grid cols-2">
      <div className="card">
        <h3 className="card-title">New homepage banner</h3>
        <form className="stack mt-1" onSubmit={submit}>
          <label className="field">
            <span>Title *</span>
            <input required maxLength={120} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </label>
          <label className="field">
            <span>Subtitle</span>
            <input maxLength={240} value={form.subtitle} onChange={(e) => setForm({ ...form, subtitle: e.target.value })} />
          </label>
          <label className="field">
            <span>Image URL</span>
            <input maxLength={500} value={form.imageUrl} onChange={(e) => setForm({ ...form, imageUrl: e.target.value })} />
          </label>
          <div className="row" style={{ gap: 10 }}>
            <label className="field" style={{ flex: 1 }}>
              <span>Button text</span>
              <input maxLength={40} value={form.ctaText} onChange={(e) => setForm({ ...form, ctaText: e.target.value })} />
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span>Button link</span>
              <input maxLength={200} value={form.ctaLink} onChange={(e) => setForm({ ...form, ctaLink: e.target.value })} />
            </label>
          </div>
          <button className="btn btn-gold" type="submit">
            Create banner
          </button>
        </form>
      </div>
      <div className="card">
        <h3 className="card-title">Banners ({data?.banners.length || 0})</h3>
        {!data ? (
          <Spinner />
        ) : data.banners.length ? (
          data.banners.map((b) => (
            <div className="hist-row" key={b.id}>
              <div>
                <b>{b.title}</b>
                <div className="dim" style={{ fontSize: '0.78rem' }}>
                  {b.isActive ? 'active' : 'hidden'} · order {b.sortOrder}
                </div>
              </div>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => api.del(`/admin/banners/${b.id}`).then(reload)}>
                Delete
              </button>
            </div>
          ))
        ) : (
          <EmptyState title="No banners yet" />
        )}
      </div>
    </div>
  );
}

/* --------------------------------- settings -------------------------------- */

function SettingsAdmin() {
  const { data, error, reload } = useResource('/admin/settings');
  const { refresh } = useSettingsRefresh();
  const { push } = useToast();
  const [form, setForm] = useState(null);

  useEffect(() => {
    if (data) {
      setForm({
        site_title: data.settings.site_title || 'BB20',
        site_tagline: data.settings.site_tagline || '',
        hero_title: data.settings.hero_title || '',
        hero_subtitle: data.settings.hero_subtitle || '',
        countdown_label: data.settings.countdown_label || '',
        countdown_target: (data.settings.countdown_target || '').slice(0, 16),
        maintenance_message: data.settings.maintenance_message || '',
        sample_notice: data.settings.sample_notice || '',
        maintenance_mode: data.settings.maintenance_mode === '1' || data.settings.maintenance_mode === true,
        voting_enabled: data.settings.voting_enabled !== '0',
        registration_enabled: data.settings.registration_enabled !== '0',
      });
    }
  }, [data]);

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!form) return <Spinner label="Loading settings…" />;

  const save = async (e) => {
    e.preventDefault();
    try {
      await api.put('/admin/settings', {
        settings: {
          ...form,
          countdown_target: form.countdown_target ? new Date(form.countdown_target).toISOString() : '',
        },
      });
      push('Site settings saved.', 'success');
      reload();
      refresh?.();
    } catch (err) {
      push(err.message, 'error');
    }
  };

  const exportData = async () => {
    try {
      const payload = await api.get('/admin/export?type=full');
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `bb20-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      push(err.message, 'error');
    }
  };

  return (
    <div className="grid cols-2">
      <div className="card">
        <h3 className="card-title">Site settings</h3>
        <form className="stack mt-1" onSubmit={save}>
          <label className="field">
            <span>Site title</span>
            <input maxLength={60} value={form.site_title} onChange={(e) => setForm({ ...form, site_title: e.target.value })} />
          </label>
          <label className="field">
            <span>Tagline</span>
            <input maxLength={140} value={form.site_tagline} onChange={(e) => setForm({ ...form, site_tagline: e.target.value })} />
          </label>
          <label className="field">
            <span>Hero title</span>
            <input maxLength={120} value={form.hero_title} onChange={(e) => setForm({ ...form, hero_title: e.target.value })} />
          </label>
          <label className="field">
            <span>Hero subtitle</span>
            <textarea rows={2} maxLength={300} value={form.hero_subtitle} onChange={(e) => setForm({ ...form, hero_subtitle: e.target.value })} />
          </label>
          <div className="row" style={{ gap: 10 }}>
            <label className="field" style={{ flex: 1 }}>
              <span>Countdown label</span>
              <input maxLength={60} value={form.countdown_label} onChange={(e) => setForm({ ...form, countdown_label: e.target.value })} />
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span>Countdown target</span>
              <input
                type="datetime-local"
                value={form.countdown_target}
                onChange={(e) => setForm({ ...form, countdown_target: e.target.value })}
              />
            </label>
          </div>
          <label className="field">
            <span>Sample-data notice</span>
            <textarea rows={2} maxLength={400} value={form.sample_notice} onChange={(e) => setForm({ ...form, sample_notice: e.target.value })} />
          </label>
          <label className="check">
            <input type="checkbox" checked={form.voting_enabled} onChange={(e) => setForm({ ...form, voting_enabled: e.target.checked })} />
            <span>Voting enabled</span>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={form.registration_enabled}
              onChange={(e) => setForm({ ...form, registration_enabled: e.target.checked })}
            />
            <span>New registrations open</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={form.maintenance_mode} onChange={(e) => setForm({ ...form, maintenance_mode: e.target.checked })} />
            <span>Maintenance mode (public site closed, admins still have access)</span>
          </label>
          <label className="field">
            <span>Maintenance message</span>
            <textarea
              rows={2}
              maxLength={400}
              value={form.maintenance_message}
              onChange={(e) => setForm({ ...form, maintenance_message: e.target.value })}
            />
          </label>
          <button className="btn btn-gold" type="submit">
            Save settings
          </button>
        </form>
      </div>
      <div className="card">
        <h3 className="card-title">Data export</h3>
        <p className="muted" style={{ fontSize: '0.9rem' }}>
          Download a JSON snapshot of members, contestants, polls, votes, tasks, announcements and audit history. Exports
          never include password hashes or session tokens.
        </p>
        <button type="button" className="btn mt-1" onClick={exportData}>
          Download JSON export
        </button>
        <div className="divider" />
        <h3 className="card-title">Notifications</h3>
        <p className="muted" style={{ fontSize: '0.88rem' }}>
          Publishing a poll, announcement or task automatically creates an in-app notification for every member.
        </p>
      </div>
    </div>
  );
}

function useSettingsRefresh() {
  // Settings provider refresh is optional here; keep the hook resilient.
  return { refresh: null };
}

/* ----------------------------------- audit --------------------------------- */

function Audit() {
  const { data, error } = useResource('/admin/audit?limit=200');
  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!data) return <Spinner label="Loading audit log…" />;
  return (
    <div className="card table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>When</th>
            <th>Admin</th>
            <th>Action</th>
            <th>Entity</th>
            <th>Details</th>
          </tr>
        </thead>
        <tbody>
          {data.audit.map((a) => (
            <tr key={a.id}>
              <td className="dim">{formatDate(a.createdAt, true)}</td>
              <td>{a.actorEmail}</td>
              <td>
                <b>{a.action}</b>
              </td>
              <td className="dim">{a.entity}</td>
              <td className="dim" style={{ fontSize: '0.78rem', maxWidth: 320, overflowWrap: 'anywhere' }}>
                {a.meta ? JSON.stringify(a.meta) : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---------------------------------- videos --------------------------------- */

const EMPTY_VIDEO = {
  title: '',
  description: '',
  link: '',
  category: 'Highlights',
  isLive: false,
  isPublished: true,
  sortOrder: 0,
};

function VideosAdmin() {
  const { data, error, reload } = useResource('/admin/videos');
  const { push } = useToast();
  const [form, setForm] = useState(EMPTY_VIDEO);
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');

  const reset = () => {
    setForm(EMPTY_VIDEO);
    setEditing(null);
    setFormError('');
  };

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setFormError('');
    try {
      const payload = { ...form, sortOrder: Number(form.sortOrder) || 0 };
      if (editing) await api.patch(`/admin/videos/${editing}`, payload);
      else await api.post('/admin/videos', payload);
      push(editing ? 'Video updated.' : 'Video added to the 24x7 room.', 'success');
      reset();
      reload();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (v) => {
    setEditing(v.id);
    setForm({
      title: v.title,
      description: v.description || '',
      link: '',
      category: v.category,
      isLive: v.isLive,
      isPublished: v.isPublished,
      sortOrder: v.sortOrder,
    });
    setFormError('');
  };

  const remove = async (v) => {
    if (!window.confirm(`Remove "${v.title}" from the 24x7 room?`)) return;
    try {
      await api.del(`/admin/videos/${v.id}`);
      push('Video removed.', 'success');
      if (editing === v.id) reset();
      reload();
    } catch (err) {
      push(err.message, 'error');
    }
  };

  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!data) return <Spinner label="Loading videos…" />;

  return (
    <div className="grid cols-2" style={{ alignItems: 'start' }}>
      <form className="card card-pad" onSubmit={submit}>
        <h3 style={{ fontSize: '1.1rem' }}>{editing ? 'Edit video' : 'Add a video embed'}</h3>
        <Notice>
          YouTube, Dailymotion ya Vimeo ka normal/share link paste karo — server khud safe embed banata hai. HTML ya script
          accept nahi hoti.
        </Notice>
        {formError ? <ErrorNote>{formError}</ErrorNote> : null}

        <Field
          label="Video link"
          hint="YouTube (watch / youtu.be / shorts / live), Dailymotion, Vimeo, Facebook, Instagram, X, Twitch, Streamable — ya kisi bhi host ka direct video file link (.mp4 / .webm / .m3u8), jo hamare apne player me chalega."
        >
          <input
            value={form.link}
            onChange={(e) => setForm({ ...form, link: e.target.value })}
            placeholder={editing ? 'Naya link (khaali chhodo to purana rahega)' : 'https://www.youtube.com/watch?v=…'}
            inputMode="url"
            autoComplete="off"
          />
        </Field>

        <Field label="Title">
          <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} maxLength={120} />
        </Field>

        <Field label="Description (optional)">
          <textarea
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            rows={3}
            maxLength={600}
          />
        </Field>

        <div className="grid cols-2">
          <Field label="Category" hint="24x7, Highlights, Clips, Tasks…">
            <input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} maxLength={40} />
          </Field>
          <Field label="Order" hint="Chhota number pehle">
            <input
              type="number"
              value={form.sortOrder}
              onChange={(e) => setForm({ ...form, sortOrder: e.target.value })}
            />
          </Field>
        </div>

        <div className="row" style={{ gap: '1rem', marginBottom: '0.8rem' }}>
          <label className="row" style={{ gap: '0.4rem' }}>
            <input
              type="checkbox"
              checked={form.isLive}
              onChange={(e) => setForm({ ...form, isLive: e.target.checked })}
            />
            24x7 live feed
          </label>
          <label className="row" style={{ gap: '0.4rem' }}>
            <input
              type="checkbox"
              checked={form.isPublished}
              onChange={(e) => setForm({ ...form, isPublished: e.target.checked })}
            />
            Members ko dikhao
          </label>
        </div>

        <div className="row" style={{ gap: '0.6rem' }}>
          <button type="submit" className="btn btn-gold" disabled={busy}>
            {busy ? 'Saving…' : editing ? 'Save changes' : 'Add video'}
          </button>
          {editing ? (
            <button type="button" className="btn btn-ghost" onClick={reset}>
              Cancel
            </button>
          ) : null}
        </div>
      </form>

      <div className="card card-pad">
        <div className="row between" style={{ marginBottom: '0.6rem' }}>
          <h3 style={{ fontSize: '1.1rem' }}>In the room ({data.videos.length})</h3>
          <a className="btn btn-ghost btn-sm" href="/videos" target="_blank" rel="noreferrer">
            Open page
          </a>
        </div>

        {!data.videos.length ? (
          <EmptyState title="No videos yet">
            Pehla embed add karo — members ko /videos par turant dikhega.
          </EmptyState>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Provider</th>
                  <th>Category</th>
                  <th>State</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.videos.map((v) => (
                  <tr key={v.id}>
                    <td>
                      <b>{v.title}</b>
                      {v.description ? <div className="dim">{v.description.slice(0, 90)}</div> : null}
                    </td>
                    <td style={{ textTransform: 'capitalize' }}>{v.provider}</td>
                    <td>{v.category}</td>
                    <td>
                      <div className="row" style={{ gap: '0.3rem', flexWrap: 'wrap' }}>
                        {v.isLive ? <Badge tone="red">Live</Badge> : null}
                        {v.isPublished ? <Badge tone="green">Published</Badge> : <Badge tone="warn">Hidden</Badge>}
                      </div>
                    </td>
                    <td>
                      <div className="row" style={{ gap: '0.4rem' }}>
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => startEdit(v)}>
                          Edit
                        </button>
                        <button type="button" className="btn btn-danger btn-sm" onClick={() => remove(v)}>
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------------------------------- shell ---------------------------------- */

export default function Admin() {
  const { user } = useAuth();
  const [tab, setTab] = useState('overview');
  const content = useMemo(() => {
    switch (tab) {
      case 'users':
        return <Users />;
      case 'contestants':
        return <ContestantsAdmin />;
      case 'polls':
        return <PollsAdmin />;
      case 'news':
        return <NewsAdmin />;
      case 'videos':
        return <VideosAdmin />;
      case 'tasks':
        return <TasksAdmin />;
      case 'banners':
        return <Banners />;
      case 'settings':
        return <SettingsAdmin />;
      case 'audit':
        return <Audit />;
      default:
        return <Overview />;
    }
  }, [tab]);

  return (
    <>
      <div className="page-head">
        <div>
          <span className="eyebrow">Control room</span>
          <h1 className="page-title">Admin dashboard</h1>
          <p className="muted">
            Signed in as {user?.email} · role <b>{user?.role || 'admin'}</b>
          </p>
        </div>
      </div>
      <div className="chip-row">
        {TABS.map((t) => (
          <button key={t.id} type="button" className={`chip ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      <div className="mt-2">{content}</div>
    </>
  );
}
