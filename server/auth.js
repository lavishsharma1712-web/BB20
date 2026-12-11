/**
 * Authentication, sessions, role-based access control and abuse protection.
 * Everything here runs server-side only — no secrets ever reach the browser.
 */
import { all, get, run, newId, nowIso } from './db.js';
import { hashPassword, verifyPassword, randomToken, sha256, ipOf, publicUser } from './util.js';

export const SESSION_COOKIE = 'bb20_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;

const PERMISSIONS = {
  owner: ['*'],
  admin: [
    'contestants.manage',
    'polls.manage',
    'news.manage',
    'tasks.manage',
    'videos.manage',
    'banners.manage',
    'users.manage',
    'notifications.manage',
    'uploads.manage',
    'audit.read',
    'export.data',
  ],
  moderator: ['contestants.manage', 'polls.manage', 'tasks.manage', 'videos.manage', 'notifications.manage', 'uploads.manage'],
  editor: ['news.manage', 'banners.manage', 'uploads.manage'],
};

export const ADMIN_ROLES = Object.keys(PERMISSIONS);

export function permissionsFor(roles = []) {
  const set = new Set();
  for (const role of roles) {
    for (const perm of PERMISSIONS[role] || []) set.add(perm);
  }
  return [...set].sort();
}

export function hasPermission(roles, perm) {
  const perms = permissionsFor(roles);
  return perms.includes('*') || perms.includes(perm);
}

export function parseCookies(req) {
  const header = req.headers.cookie;
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (!key) continue;
    out[key] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function isHttps(req) {
  if (process.env.COOKIE_SECURE === '1') return true;
  if (process.env.COOKIE_SECURE === '0') return false;
  const proto = req.headers['x-forwarded-proto'];
  return typeof proto === 'string' && proto.split(',')[0].trim() === 'https';
}

export function setSessionCookie(req, res, token, maxAgeMs = SESSION_TTL_MS) {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.floor(maxAgeMs / 1000)}`,
  ];
  if (isHttps(req)) parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req, res) {
  const parts = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (isHttps(req)) parts.push('Secure');
  res.append('Set-Cookie', parts.join('; '));
}

export function createSession(req, res, userId) {
  const token = randomToken(32);
  const ts = nowIso();
  const expires = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  run('INSERT INTO sessions (id,user_id,created_at,expires_at,user_agent,ip) VALUES (?,?,?,?,?,?)', [
    sha256(token),
    userId,
    ts,
    expires,
    String(req.headers['user-agent'] || '').slice(0, 250),
    ipOf(req),
  ]);
  setSessionCookie(req, res, token);
  return token;
}

export function destroySession(req, res) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (token) run('DELETE FROM sessions WHERE id = ?', [sha256(token)]);
  clearSessionCookie(req, res);
}

export function rolesFor(userId) {
  return all('SELECT role FROM admin_roles WHERE user_id = ?', [userId]).map((r) => r.role);
}

export function sessionMiddleware(req, res, next) {
  req.user = null;
  req.roles = [];
  const token = parseCookies(req)[SESSION_COOKIE];
  if (token) {
    const row = get(
      `SELECT s.id AS session_id, s.expires_at AS session_expires, u.id AS user_id, u.email, u.username,
              u.avatar_url, u.provider, u.is_blocked, u.created_at, u.last_login_at,
              p.display_name, p.bio, p.favorite_contestant_id
         FROM sessions s
         JOIN users u ON u.id = s.user_id
    LEFT JOIN profiles p ON p.user_id = u.id
        WHERE s.id = ?`,
      [sha256(token)]
    );
    if (row && row.session_expires > nowIso() && !row.is_blocked) {
      req.user = {
        id: row.user_id,
        email: row.email,
        username: row.username,
        avatarUrl: row.avatar_url || null,
        provider: row.provider,
        isBlocked: Boolean(row.is_blocked),
        joinedAt: row.created_at,
        lastLoginAt: row.last_login_at || null,
        displayName: row.display_name || row.username,
        bio: row.bio || null,
        favoriteContestantId: row.favorite_contestant_id || null,
      };
      req.roles = rolesFor(row.user_id);
      req.sessionId = row.session_id;
    } else if (row) {
      run('DELETE FROM sessions WHERE id = ?', [sha256(token)]);
      clearSessionCookie(req, res);
    }
  }
  next();
}

export function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'You need to sign in to continue.' });
  return next();
}

export function requirePermission(perm) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'You need to sign in to continue.' });
    if (!hasPermission(req.roles, perm)) {
      return res.status(403).json({ error: 'Your admin role does not allow this action.' });
    }
    return next();
  };
}

export function currentUserPayload(req) {
  if (!req.user) return null;
  return {
    ...publicUser({
      id: req.user.id,
      email: req.user.email,
      username: req.user.username,
      avatar_url: req.user.avatarUrl,
      display_name: req.user.displayName,
      bio: req.user.bio,
      favorite_contestant_id: req.user.favoriteContestantId,
      provider: req.user.provider,
      is_blocked: req.user.isBlocked ? 1 : 0,
      created_at: req.user.joinedAt,
      last_login_at: req.user.lastLoginAt,
    }),
    roles: req.roles,
    permissions: permissionsFor(req.roles),
    isAdmin: req.roles.length > 0,
  };
}

/* ------------------------------- rate limits ------------------------------- */

const buckets = new Map();
let lastSweep = Date.now();

export function rateLimit({ key, limit, windowMs }) {
  const now = Date.now();
  if (now - lastSweep > 60_000) {
    for (const [k, v] of buckets) {
      if (v.resetAt <= now) buckets.delete(k);
    }
    lastSweep = now;
  }
  const entry = buckets.get(key);
  if (!entry || entry.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: limit - 1, retryAfterMs: 0 };
  }
  entry.count += 1;
  if (entry.count > limit) {
    return { allowed: false, remaining: 0, retryAfterMs: entry.resetAt - now };
  }
  return { allowed: true, remaining: limit - entry.count, retryAfterMs: 0 };
}

export function limiter(name, limit, windowMs, keyFn = (req) => ipOf(req)) {
  return (req, res, next) => {
    const result = rateLimit({ key: `${name}:${keyFn(req)}`, limit, windowMs });
    if (!result.allowed) {
      const seconds = Math.max(1, Math.ceil(result.retryAfterMs / 1000));
      res.set('Retry-After', String(seconds));
      return res.status(429).json({
        error: `Too many attempts. Please try again in ${seconds} second${seconds === 1 ? '' : 's'}.`,
      });
    }
    return next();
  };
}

export function resetRateLimits() {
  buckets.clear();
}

/* ------------------------------ login lockout ------------------------------ */

export function registerFailedLogin(userId) {
  const user = get('SELECT failed_attempts FROM users WHERE id = ?', [userId]);
  const attempts = Number(user?.failed_attempts || 0) + 1;
  const lockedUntil = attempts >= MAX_FAILED_ATTEMPTS ? new Date(Date.now() + LOCKOUT_MS).toISOString() : null;
  run('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?', [
    lockedUntil ? 0 : attempts,
    lockedUntil,
    userId,
  ]);
  return { attempts, lockedUntil };
}

export function clearFailedLogins(userId) {
  run('UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?', [userId]);
}

/* --------------------------------- auditing -------------------------------- */

export function audit(req, action, entity = null, entityId = null, meta = null) {
  run(
    `INSERT INTO audit_logs (id,actor_id,actor_email,action,entity,entity_id,meta,ip,created_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [
      newId(),
      req.user?.id || null,
      req.user?.email || null,
      action,
      entity,
      entityId,
      meta ? JSON.stringify(meta).slice(0, 2000) : null,
      ipOf(req),
      nowIso(),
    ]
  );
}

export function notify({ userId = null, type = 'general', title, body = null, link = null }) {
  run('INSERT INTO notifications (id,user_id,type,title,body,link,read_at,created_at) VALUES (?,?,?,?,?,?,NULL,?)', [
    newId(),
    userId,
    type,
    title,
    body,
    link,
    nowIso(),
  ]);
}

export function notifyAll({ type = 'general', title, body = null, link = null }) {
  const users = all('SELECT id FROM users WHERE is_blocked = 0');
  for (const user of users) notify({ userId: user.id, type, title, body, link });
  return users.length;
}

export { hashPassword, verifyPassword, publicUser };
