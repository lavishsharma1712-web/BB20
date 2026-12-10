import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { initials, timeAgo } from './api.js';
import { useTheme, useToast } from './store.jsx';

export function Logo({ to = '/' }) {
  return (
    <Link to={to} className="brand" aria-label="BB20 home">
      <span className="brand-mark">BB</span>
      <span>
        <b>20</b>
      </span>
    </Link>
  );
}

export function Spinner({ label = 'Loading…' }) {
  return (
    <div className="loader-wrap" role="status" aria-live="polite">
      <span className="spinner" />
      <span className="dim">{label}</span>
    </div>
  );
}

export function SkeletonCards({ count = 3, height = 190 }) {
  return (
    <div className="grid cols-3">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="skeleton" style={{ height }} />
      ))}
    </div>
  );
}

export function EmptyState({ title = 'Nothing here yet', children, action }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children ? <p>{children}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function ErrorNote({ children }) {
  if (!children) return null;
  return <div className="alert alert-error">{children}</div>;
}

export function Badge({ tone = 'default', children }) {
  return <span className={`badge ${tone === 'default' ? '' : `badge-${tone}`}`}>{children}</span>;
}

export function StatusBadge({ status }) {
  if (status === 'winner') return <Badge tone="gold">Winner</Badge>;
  if (status === 'eliminated') return <Badge tone="red">Eliminated</Badge>;
  if (status === 'active') return <Badge tone="green">Active</Badge>;
  if (status === 'closed') return <Badge tone="red">Closed</Badge>;
  if (status === 'draft') return <Badge tone="warn">Draft</Badge>;
  if (status === 'upcoming') return <Badge tone="warn">Upcoming</Badge>;
  if (status === 'completed') return <Badge>Completed</Badge>;
  return <Badge>{status || 'Unknown'}</Badge>;
}

export function SampleBadge({ show = true }) {
  if (!show) return null;
  return (
    <Badge tone="warn" title="Sample placeholder data created by the site owner — not confirmed Bigg Boss 20 information">
      Sample
    </Badge>
  );
}

export function Avatar({ name, src, size = 'md' }) {
  return (
    <span className={`avatar ${size === 'lg' ? 'avatar-lg' : ''}`} aria-hidden="true">
      {src ? <img src={src} alt="" /> : initials(name || 'BB')}
    </span>
  );
}

export function Countdown({ target, label }) {
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const diff = useMemo(() => {
    if (!target) return null;
    const ms = new Date(target).getTime() - now;
    if (Number.isNaN(ms)) return null;
    const clamped = Math.max(0, ms);
    return {
      days: Math.floor(clamped / 86400000),
      hours: Math.floor((clamped % 86400000) / 3600000),
      minutes: Math.floor((clamped % 3600000) / 60000),
      seconds: Math.floor((clamped % 60000) / 1000),
      done: ms <= 0,
    };
  }, [target, now]);

  if (!diff) return null;

  return (
    <div>
      <div className="row between" style={{ marginBottom: '0.6rem' }}>
        <span className="eyebrow">{label || 'Countdown'}</span>
        <span className="dim">{diff.done ? 'Reached' : 'Ticking'}</span>
      </div>
      <div className="countdown">
        {[
          ['days', diff.days],
          ['hours', diff.hours],
          ['min', diff.minutes],
          ['sec', diff.seconds],
        ].map(([unit, value]) => (
          <div className="count-cell" key={unit}>
            <b>{String(value).padStart(2, '0')}</b>
            <span>{unit}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ThemeToggle() {
  const { theme, toggle } = useTheme();
  return (
    <button
      type="button"
      className="icon-btn"
      onClick={toggle}
      aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
      title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
    >
      {theme === 'dark' ? '☀' : '☾'}
    </button>
  );
}

export function Toasts() {
  const { toasts } = useToast();
  if (!toasts.length) return null;
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.tone}`}>
          {t.message}
        </div>
      ))}
    </div>
  );
}

export function Modal({ title, onClose, children, footer }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <div className="modal-head">
          <h3 style={{ fontSize: '1.2rem' }}>{title}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close dialog">
            ✕
          </button>
        </div>
        {children}
        {footer ? <div className="row between mt-2">{footer}</div> : null}
      </div>
    </div>
  );
}

export function Field({ label, hint, children }) {
  return (
    <div className="field">
      <label>{label}</label>
      {children}
      {hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={value === tab.id}
          className={`tab ${value === tab.id ? 'active' : ''}`}
          onClick={() => onChange(tab.id)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export function PageHead({ eyebrow, title, children, actions }) {
  return (
    <div className="page-head">
      <div>
        {eyebrow ? <div className="eyebrow">{eyebrow}</div> : null}
        <h1>{title}</h1>
        {children ? <p>{children}</p> : null}
      </div>
      {actions ? <div className="row">{actions}</div> : null}
    </div>
  );
}

export function SectionHead({ title, subtitle, action }) {
  return (
    <div className="section-head">
      <div>
        <h2>{title}</h2>
        {subtitle ? <p>{subtitle}</p> : null}
      </div>
      {action}
    </div>
  );
}

export function Notice({ children }) {
  return (
    <div className="notice">
      <span aria-hidden="true">ⓘ</span>
      <div>{children}</div>
    </div>
  );
}

export function Timestamp({ value, withTime = false }) {
  return <span className="dim" title={value || ''}>{timeAgo(value) || (withTime ? '' : '—')}</span>;
}
