import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatDate, timeAgo } from '../api.js';
import { useAuth, useToast } from '../store.jsx';
import { Avatar, EmptyState, ErrorNote, PageHead, Spinner } from '../ui.jsx';

export default function Profile() {
  const { user, refresh } = useAuth();
  const { push } = useToast();
  const [activity, setActivity] = useState(null);
  const [form, setForm] = useState({ displayName: '', bio: '', avatarUrl: '' });
  const [passwords, setPasswords] = useState({ currentPassword: '', newPassword: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (user) {
      setForm({
        displayName: user.displayName || '',
        bio: user.bio || '',
        avatarUrl: user.avatarUrl || '',
      });
    }
  }, [user]);

  useEffect(() => {
    api
      .get('/auth/activity')
      .then(setActivity)
      .catch((err) => setError(err.message));
  }, []);

  if (!user) return null;

  const saveProfile = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await api.patch('/auth/profile', form);
      await refresh();
      push('Profile updated.', 'success');
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const changePassword = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await api.post('/auth/change-password', passwords);
      setPasswords({ currentPassword: '', newPassword: '' });
      push('Password changed. Other sessions were signed out.', 'success');
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const votes = activity?.votes || [];

  return (
    <>
      <PageHead eyebrow="Your account" title="My profile">
        Manage your fan profile and review your voting history.
      </PageHead>

      {error ? <ErrorNote>{error}</ErrorNote> : null}

      <div className="grid cols-3 mt-2">
        <div className="card" style={{ textAlign: 'center' }}>
          <div style={{ display: 'flex', justifyContent: 'center' }}>
            <Avatar user={user} size={92} />
          </div>
          <h2 className="card-title mt-1">{user.displayName || user.username}</h2>
          <p className="dim" style={{ fontSize: '0.85rem' }}>@{user.username}</p>
          <p className="muted" style={{ fontSize: '0.85rem' }}>{user.email}</p>
          <div className="divider" />
          <div className="row between" style={{ fontSize: '0.82rem' }}>
            <span className="dim">Joined</span>
            <b>{formatDate(user.createdAt)}</b>
          </div>
          <div className="row between mt-1" style={{ fontSize: '0.82rem' }}>
            <span className="dim">Votes cast</span>
            <b>{user.voteCount ?? votes.length}</b>
          </div>
          <div className="row between mt-1" style={{ fontSize: '0.82rem' }}>
            <span className="dim">Role</span>
            <b style={{ textTransform: 'capitalize' }}>{user.isAdmin ? user.role || 'admin' : 'member'}</b>
          </div>
          {user.isAdmin ? (
            <Link className="btn btn-gold btn-sm mt-2" to="/admin">
              Open admin dashboard
            </Link>
          ) : null}
        </div>

        <div className="card">
          <h3 className="card-title">Edit profile</h3>
          <form className="stack mt-1" onSubmit={saveProfile}>
            <label className="field">
              <span>Display name</span>
              <input
                maxLength={40}
                value={form.displayName}
                onChange={(e) => setForm({ ...form, displayName: e.target.value })}
              />
            </label>
            <label className="field">
              <span>Avatar image URL</span>
              <input
                placeholder="https://…"
                maxLength={500}
                value={form.avatarUrl}
                onChange={(e) => setForm({ ...form, avatarUrl: e.target.value })}
              />
            </label>
            <label className="field">
              <span>Bio</span>
              <textarea
                rows={3}
                maxLength={280}
                value={form.bio}
                onChange={(e) => setForm({ ...form, bio: e.target.value })}
              />
            </label>
            <button className="btn btn-gold" disabled={saving} type="submit">
              {saving ? 'Saving…' : 'Save profile'}
            </button>
          </form>
        </div>

        <div className="card">
          <h3 className="card-title">Change password</h3>
          <form className="stack mt-1" onSubmit={changePassword}>
            <label className="field">
              <span>Current password</span>
              <input
                type="password"
                autoComplete="current-password"
                required
                value={passwords.currentPassword}
                onChange={(e) => setPasswords({ ...passwords, currentPassword: e.target.value })}
              />
            </label>
            <label className="field">
              <span>New password</span>
              <input
                type="password"
                autoComplete="new-password"
                minLength={8}
                required
                value={passwords.newPassword}
                onChange={(e) => setPasswords({ ...passwords, newPassword: e.target.value })}
              />
            </label>
            <button className="btn" disabled={saving} type="submit">
              Update password
            </button>
          </form>
          <p className="dim mt-1" style={{ fontSize: '0.76rem' }}>
            Changing your password invalidates all other sessions.
          </p>
        </div>
      </div>

      <h2 className="section-title mt-3">Voting history</h2>
      {!activity ? (
        <Spinner label="Loading activity…" />
      ) : votes.length ? (
        <div className="card" style={{ padding: '0.4rem 0.6rem' }}>
          {votes.map((v) => (
            <div className="hist-row" key={v.id}>
              <div style={{ minWidth: 0 }}>
                <b>{v.pollTitle}</b>
                <div className="dim" style={{ fontSize: '0.8rem' }}>
                  {v.optionLabel}
                  {v.contestantName ? ` · ${v.contestantName}` : ''}
                </div>
              </div>
              <span className="dim" style={{ fontSize: '0.78rem' }}>
                {timeAgo(v.createdAt)}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <EmptyState title="No votes yet">
          Head to the <Link to="/polls">voting booth</Link> to cast your first verified vote.
        </EmptyState>
      )}

      {activity?.notifications?.length ? (
        <>
          <h2 className="section-title mt-3">Recent account activity</h2>
          <div className="card" style={{ padding: '0.4rem 0.6rem' }}>
            {activity.notifications.slice(0, 8).map((n) => (
              <div className="hist-row" key={n.id}>
                <div>
                  <b>{n.title}</b>
                  <div className="dim" style={{ fontSize: '0.8rem' }}>
                    {n.body}
                  </div>
                </div>
                <span className="dim" style={{ fontSize: '0.78rem' }}>
                  {timeAgo(n.createdAt)}
                </span>
              </div>
            ))}
          </div>
        </>
      ) : null}
    </>
  );
}
