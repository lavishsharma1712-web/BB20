import crypto from 'node:crypto';

export function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const [scheme, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const candidate = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function ipOf(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length) return fwd.split(',')[0].trim();
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

export function hashIp(req) {
  return sha256(`bb20|${ipOf(req)}`).slice(0, 32);
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;
const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;

export function validateEmail(email) {
  if (typeof email !== 'string') return 'Email is required.';
  const value = email.trim();
  if (!value) return 'Email is required.';
  if (value.length > 190) return 'Email is too long.';
  if (!EMAIL_RE.test(value)) return 'Enter a valid email address.';
  return null;
}

export function validateUsername(username) {
  if (typeof username !== 'string') return 'Username is required.';
  const value = username.trim();
  if (!USERNAME_RE.test(value)) {
    return 'Username must be 3–20 characters using letters, numbers or underscore.';
  }
  return null;
}

export function validatePassword(password) {
  if (typeof password !== 'string') return 'Password is required.';
  if (password.length < 8) return 'Password must be at least 8 characters.';
  if (password.length > 200) return 'Password is too long.';
  if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
    return 'Password must contain at least one letter and one number.';
  }
  return null;
}

export function slugify(input, fallback = 'item') {
  const base = String(input || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return base || `${fallback}-${Date.now().toString(36)}`;
}

export function str(value, max = 500) {
  if (value === undefined || value === null) return null;
  const out = String(value).trim();
  if (!out) return null;
  return out.slice(0, max);
}

export function bool(value) {
  return value === true || value === 1 || value === '1' || value === 'true';
}

export function int(value, fallback = 0) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}

export function isoOrNull(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function pickAllowed(value, allowed, fallback = null) {
  return allowed.includes(value) ? value : fallback;
}

export function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    username: row.username,
    avatarUrl: row.avatar_url || null,
    displayName: row.display_name || row.username,
    bio: row.bio || null,
    favoriteContestantId: row.favorite_contestant_id || null,
    provider: row.provider,
    isBlocked: Boolean(row.is_blocked),
    joinedAt: row.created_at,
    lastLoginAt: row.last_login_at || null,
  };
}

export function errorResponse(res, status, message, extra = {}) {
  return res.status(status).json({ error: message, ...extra });
}
