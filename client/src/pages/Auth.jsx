import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth, useSettings, useToast } from '../store.jsx';
import { ErrorNote, Logo, Notice } from '../ui.jsx';

function AuthShell({ title, subtitle, children, footer }) {
  return (
    <div className="auth-wrap">
      <div className="auth-card card">
        <div style={{ textAlign: 'center', marginBottom: '1.2rem' }}>
          <Logo />
        </div>
        <h1 className="auth-title">{title}</h1>
        {subtitle ? <p className="muted" style={{ fontSize: '0.9rem', marginBottom: '1rem' }}>{subtitle}</p> : null}
        {children}
        {footer ? <div className="auth-footer">{footer}</div> : null}
      </div>
    </div>
  );
}

export function Login() {
  const { login } = useAuth();
  const { push } = useToast();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const user = await login(form.email, form.password);
      push(`Welcome back, ${user.username}.`, 'success');
      navigate(params.get('next') || (user.isAdmin ? '/admin' : '/'), { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title="Sign in"
      subtitle="Vote, track rankings and join the BB20 fan community."
      footer={
        <>
          New here? <Link to="/register">Create an account</Link> · <Link to="/forgot-password">Forgot password?</Link>
        </>
      }
    >
      {params.get('reset') === '1' ? <Notice>Password updated. Sign in with your new password.</Notice> : null}
      {error ? <ErrorNote>{error}</ErrorNote> : null}
      <form onSubmit={submit} className="stack">
        <label className="field">
          <span>Email or username</span>
          <input
            type="text"
            autoComplete="username"
            required
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
        </label>
        <label className="field">
          <span>Password</span>
          <input
            type="password"
            autoComplete="current-password"
            required
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
        </label>
        <button className="btn btn-gold" disabled={busy} type="submit">
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <p className="dim" style={{ fontSize: '0.76rem', marginTop: '0.9rem' }}>
        Repeated failed attempts are rate limited and temporarily locked. Sessions are stored in an httpOnly cookie.
      </p>
    </AuthShell>
  );
}

export function Register() {
  const { register } = useAuth();
  const { settings } = useSettings();
  const { push } = useToast();
  const navigate = useNavigate();
  const [form, setForm] = useState({ username: '', email: '', password: '', confirm: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (form.password !== form.confirm) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const user = await register({ username: form.username, email: form.email, password: form.password });
      push(`Account created. Welcome, ${user.username}!`, 'success');
      navigate('/', { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (settings && settings.registrationEnabled === false) {
    return (
      <AuthShell title="Registration closed">
        <Notice>New sign-ups are currently disabled by the site team. Please check back later.</Notice>
        <Link className="btn btn-gold mt-2" to="/login">
          Go to sign in
        </Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Create your account"
      subtitle="Free fan account — vote in live polls and follow the rankings."
      footer={
        <>
          Already a member? <Link to="/login">Sign in</Link>
        </>
      }
    >
      {error ? <ErrorNote>{error}</ErrorNote> : null}
      <form onSubmit={submit} className="stack">
        <label className="field">
          <span>Username</span>
          <input
            type="text"
            required
            minLength={3}
            maxLength={20}
            autoComplete="username"
            value={form.username}
            onChange={(e) => setForm({ ...form, username: e.target.value })}
          />
          <small className="dim">3–20 characters: letters, numbers, underscore.</small>
        </label>
        <label className="field">
          <span>Email</span>
          <input
            type="email"
            required
            autoComplete="email"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
        </label>
        <label className="field">
          <span>Password</span>
          <input
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
          <small className="dim">At least 8 characters. Stored as a scrypt hash, never in plain text.</small>
        </label>
        <label className="field">
          <span>Confirm password</span>
          <input
            type="password"
            required
            autoComplete="new-password"
            value={form.confirm}
            onChange={(e) => setForm({ ...form, confirm: e.target.value })}
          />
        </label>
        <button className="btn btn-gold" disabled={busy} type="submit">
          {busy ? 'Creating account…' : 'Create account'}
        </button>
      </form>
    </AuthShell>
  );
}

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      setResult(await api.post('/auth/forgot-password', { email }));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title="Reset your password"
      subtitle="We'll create a single-use reset link that expires in 30 minutes."
      footer={
        <Link to="/login">Back to sign in</Link>
      }
    >
      {error ? <ErrorNote>{error}</ErrorNote> : null}
      {result ? (
        <>
          <Notice>{result.message}</Notice>
          {result.resetUrl ? (
            <div className="stack" style={{ marginTop: '1rem' }}>
              <p className="dim" style={{ fontSize: '0.82rem' }}>
                No email provider is configured, so the single-use link is shown here for you to continue:
              </p>
              <Link className="btn btn-gold" to={result.resetUrl.replace(/^https?:\/\/[^/]+/, '')}>
                Open reset link
              </Link>
            </div>
          ) : null}
        </>
      ) : (
        <form onSubmit={submit} className="stack">
          <label className="field">
            <span>Account email</span>
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <button className="btn btn-gold" disabled={busy} type="submit">
            {busy ? 'Creating link…' : 'Send reset link'}
          </button>
        </form>
      )}
    </AuthShell>
  );
}

export function ResetPassword() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { push } = useToast();
  const [form, setForm] = useState({ password: '', confirm: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const token = params.get('token') || '';

  const submit = async (e) => {
    e.preventDefault();
    if (form.password !== form.confirm) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.post('/auth/reset-password', { token, password: form.password });
      push('Password updated. Please sign in.', 'success');
      navigate('/login?reset=1', { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Choose a new password" footer={<Link to="/login">Back to sign in</Link>}>
      {!token ? <ErrorNote>This reset link is missing its token. Request a new link.</ErrorNote> : null}
      {error ? <ErrorNote>{error}</ErrorNote> : null}
      <form onSubmit={submit} className="stack">
        <label className="field">
          <span>New password</span>
          <input
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
        </label>
        <label className="field">
          <span>Confirm new password</span>
          <input
            type="password"
            required
            autoComplete="new-password"
            value={form.confirm}
            onChange={(e) => setForm({ ...form, confirm: e.target.value })}
          />
        </label>
        <button className="btn btn-gold" disabled={busy || !token} type="submit">
          {busy ? 'Saving…' : 'Update password'}
        </button>
      </form>
    </AuthShell>
  );
}
