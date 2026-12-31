import { Router } from 'express';
import { all, get, run, newId, nowIso } from '../db.js';
import {
  createSession,
  destroySession,
  requireAuth,
  limiter,
  registerFailedLogin,
  clearFailedLogins,
  audit,
  notify,
  currentUserPayload,
  publicUser,
} from '../auth.js';
import {
  validateEmail,
  validateUsername,
  validatePassword,
  hashPassword,
  verifyPassword,
  randomToken,
  sha256,
  str,
  errorResponse,
} from '../util.js';

const router = Router();

const LOCK_MESSAGE = 'This account is temporarily locked after repeated failed sign-ins. Try again in a few minutes.';

function userRow(userId) {
  return get(
    `SELECT u.*, p.display_name, p.bio, p.favorite_contestant_id
       FROM users u LEFT JOIN profiles p ON p.user_id = u.id
      WHERE u.id = ?`,
    [userId]
  );
}

router.post('/register', limiter('register', 8, 60 * 60 * 1000), (req, res) => {
  const settings = get("SELECT value FROM site_settings WHERE key = 'registration_enabled'");
  if (settings && settings.value === '0') {
    return errorResponse(res, 403, 'Registration is currently closed by the site owner.');
  }
  // Off-season: even if registration were re-enabled, no new accounts while maintenance is on.
  const maintenance = get("SELECT value FROM site_settings WHERE key = 'maintenance_mode'");
  if (maintenance && maintenance.value === '1') {
    return errorResponse(res, 403, 'New registrations are closed during the off-season. See you next season!');
  }

  const email = String(req.body?.email || '').trim().toLowerCase();
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');

  const emailError = validateEmail(email);
  if (emailError) return errorResponse(res, 400, emailError);
  const usernameError = validateUsername(username);
  if (usernameError) return errorResponse(res, 400, usernameError);
  const passwordError = validatePassword(password);
  if (passwordError) return errorResponse(res, 400, passwordError);

  if (get('SELECT id FROM users WHERE email = ?', [email])) {
    return errorResponse(res, 409, 'An account with this email already exists.');
  }
  if (get('SELECT id FROM users WHERE lower(username) = lower(?)', [username])) {
    return errorResponse(res, 409, 'That username is already taken.');
  }

  const ts = nowIso();
  const userId = newId();
  run(
    `INSERT INTO users (id,email,username,password_hash,provider,created_at) VALUES (?,?,?,?,'password',?)`,
    [userId, email, username, hashPassword(password), ts]
  );
  run('INSERT INTO profiles (user_id,display_name,updated_at) VALUES (?,?,?)', [userId, username, ts]);

  // Bootstrap: the very first account becomes the site owner so the admin panel is reachable.
  let becameOwner = false;
  const ownerExists = get("SELECT id FROM admin_roles WHERE role = 'owner' LIMIT 1");
  if (!ownerExists) {
    run('INSERT INTO admin_roles (id,user_id,role,granted_by,created_at) VALUES (?,?,?,?,?)', [
      newId(),
      userId,
      'owner',
      'first-user',
      ts,
    ]);
    becameOwner = true;
    notify({
      userId,
      type: 'system',
      title: 'You are the BB20 site owner',
      body: 'This was the first account created, so it was granted the owner role. Invite other admins from the dashboard.',
      link: '/admin',
    });
  } else {
    notify({
      userId,
      type: 'system',
      title: 'Welcome to BB20',
      body: 'Your fan account is ready. Vote in active polls and track the leaderboard.',
      link: '/polls',
    });
  }

  createSession(req, res, userId);
  req.user = { id: userId, email, username };
  audit(req, 'auth.register', 'user', userId, { becameOwner });

  const row = userRow(userId);
  return res.status(201).json({ user: currentUserPayload({ ...req, user: buildPayloadUser(row), roles: rolesOf(userId) }), becameOwner });
});

function rolesOf(userId) {
  return all('SELECT role FROM admin_roles WHERE user_id = ?', [userId]).map((r) => r.role);
}

function buildPayloadUser(row) {
  return {
    id: row.id,
    email: row.email,
    username: row.username,
    avatarUrl: row.avatar_url,
    displayName: row.display_name || row.username,
    bio: row.bio,
    favoriteContestantId: row.favorite_contestant_id,
    provider: row.provider,
    isBlocked: Boolean(row.is_blocked),
    joinedAt: row.created_at,
    lastLoginAt: row.last_login_at,
  };
}

router.post('/login', limiter('login', 20, 15 * 60 * 1000), (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!email || !password) return errorResponse(res, 400, 'Email and password are required.');

  const row = get(
    `SELECT u.*, p.display_name, p.bio, p.favorite_contestant_id
       FROM users u LEFT JOIN profiles p ON p.user_id = u.id
      WHERE u.email = ?`,
    [email]
  );

  const genericError = () => errorResponse(res, 401, 'Incorrect email or password.');
  if (!row) return genericError();
  if (row.is_blocked) return errorResponse(res, 403, 'This account has been suspended by an administrator.');
  if (row.locked_until && row.locked_until > nowIso()) return errorResponse(res, 429, LOCK_MESSAGE);
  if (!verifyPassword(password, row.password_hash)) {
    const result = registerFailedLogin(row.id);
    audit(req, 'auth.login_failed', 'user', row.id, { attempts: result.attempts });
    if (result.lockedUntil) return errorResponse(res, 429, LOCK_MESSAGE);
    return genericError();
  }

  clearFailedLogins(row.id);
  run('UPDATE users SET last_login_at = ? WHERE id = ?', [nowIso(), row.id]);
  createSession(req, res, row.id);
  req.user = { id: row.id, email: row.email };
  audit(req, 'auth.login', 'user', row.id);

  const fresh = userRow(row.id);
  return res.json({
    user: currentUserPayload({ ...req, user: buildPayloadUser(fresh), roles: rolesOf(row.id) }),
  });
});

router.post('/logout', (req, res) => {
  if (req.user) audit(req, 'auth.logout', 'user', req.user.id);
  destroySession(req, res);
  return res.json({ ok: true });
});

router.get('/me', (req, res) => {
  if (!req.user) return res.json({ user: null });
  const unread = get(
    'SELECT COUNT(*) AS c FROM notifications WHERE (user_id = ? OR user_id IS NULL) AND read_at IS NULL',
    [req.user.id]
  );
  return res.json({ user: currentUserPayload(req), unreadNotifications: Number(unread?.c || 0) });
});

router.patch('/profile', requireAuth, (req, res) => {
  const displayName = str(req.body?.displayName, 40);
  const bio = str(req.body?.bio, 400);
  const avatarUrl = str(req.body?.avatarUrl, 500);
  const favoriteContestantId = str(req.body?.favoriteContestantId, 60);

  if (displayName !== null && displayName.length < 2) {
    return errorResponse(res, 400, 'Display name must be at least 2 characters.');
  }
  if (avatarUrl && !/^(https?:\/\/|\/api\/assets\/)/i.test(avatarUrl)) {
    return errorResponse(res, 400, 'Avatar must be an https image URL or an uploaded BB20 asset.');
  }
  if (favoriteContestantId && !get('SELECT id FROM contestants WHERE id = ?', [favoriteContestantId])) {
    return errorResponse(res, 400, 'That contestant no longer exists.');
  }

  run('UPDATE profiles SET display_name = ?, bio = ?, favorite_contestant_id = ?, updated_at = ? WHERE user_id = ?', [
    displayName,
    bio,
    favoriteContestantId,
    nowIso(),
    req.user.id,
  ]);
  run('UPDATE users SET avatar_url = ? WHERE id = ?', [avatarUrl, req.user.id]);
  audit(req, 'profile.update', 'user', req.user.id);

  const fresh = userRow(req.user.id);
  return res.json({ user: currentUserPayload({ ...req, user: buildPayloadUser(fresh), roles: rolesOf(req.user.id) }) });
});

router.post('/change-password', requireAuth, limiter('pwchange', 10, 60 * 60 * 1000), (req, res) => {
  const currentPassword = String(req.body?.currentPassword || '');
  const newPassword = String(req.body?.newPassword || '');
  const row = get('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
  if (!row || !verifyPassword(currentPassword, row.password_hash)) {
    return errorResponse(res, 400, 'Your current password is incorrect.');
  }
  const passwordError = validatePassword(newPassword);
  if (passwordError) return errorResponse(res, 400, passwordError);

  run('UPDATE users SET password_hash = ? WHERE id = ?', [hashPassword(newPassword), req.user.id]);
  run('DELETE FROM sessions WHERE user_id = ? AND id != ?', [req.user.id, req.sessionId || '']);
  audit(req, 'auth.password_changed', 'user', req.user.id);
  return res.json({ ok: true });
});

router.get('/activity', requireAuth, (req, res) => {
  const votes = all(
    `SELECT v.id, v.created_at, p.title AS poll_title, p.id AS poll_id, o.label AS option_label,
            c.name AS contestant_name, c.slug AS contestant_slug
       FROM votes v
       JOIN polls p ON p.id = v.poll_id
       JOIN poll_options o ON o.id = v.option_id
  LEFT JOIN contestants c ON c.id = o.contestant_id
      WHERE v.user_id = ?
   ORDER BY v.created_at DESC
      LIMIT 100`,
    [req.user.id]
  );
  const totalVotes = get('SELECT COUNT(*) AS c FROM votes WHERE user_id = ?', [req.user.id]);
  const pollsVoted = get('SELECT COUNT(DISTINCT poll_id) AS c FROM votes WHERE user_id = ?', [req.user.id]);
  const notificationsRead = get('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND read_at IS NOT NULL', [
    req.user.id,
  ]);
  return res.json({
    votes: votes.map((v) => ({
      id: v.id,
      createdAt: v.created_at,
      pollId: v.poll_id,
      pollTitle: v.poll_title,
      optionLabel: v.option_label,
      contestantName: v.contestant_name || null,
      contestantSlug: v.contestant_slug || null,
    })),
    stats: {
      totalVotes: Number(totalVotes?.c || 0),
      pollsVoted: Number(pollsVoted?.c || 0),
      notificationsRead: Number(notificationsRead?.c || 0),
    },
  });
});

/* --------------------------- password reset flow --------------------------- */

router.post('/forgot-password', limiter('forgot', 6, 60 * 60 * 1000), (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (validateEmail(email)) return errorResponse(res, 400, 'Enter a valid email address.');

  const user = get('SELECT id FROM users WHERE email = ?', [email]);
  let created = false;
  if (user) {
    const token = randomToken(32);
    run('INSERT INTO password_resets (id,user_id,token_hash,expires_at,used_at,created_at,issued_by) VALUES (?,?,?,?,NULL,?,?)', [
      newId(),
      user.id,
      sha256(token),
      new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      nowIso(),
      'self',
    ]);
    created = true;
    // No email provider is connected yet: the one-time link is logged server-side and
    // an admin can also issue a fresh link from the dashboard.
    console.log(`[bb20] password reset requested for ${email} (link requires an email provider)`);
  }

  return res.json({
    ok: true,
    created,
    emailDelivery: false,
    message:
      'If an account exists for that address, a one-time reset link was created. Email delivery is not configured yet — ask an administrator to issue a reset link from the admin dashboard.',
  });
});

router.post('/reset-password', limiter('reset', 10, 60 * 60 * 1000), (req, res) => {
  const token = String(req.body?.token || '').trim();
  const password = String(req.body?.password || '');
  if (!token) return errorResponse(res, 400, 'This reset link is invalid.');
  const passwordError = validatePassword(password);
  if (passwordError) return errorResponse(res, 400, passwordError);

  const row = get('SELECT * FROM password_resets WHERE token_hash = ? AND used_at IS NULL', [sha256(token)]);
  if (!row || row.expires_at <= nowIso()) {
    return errorResponse(res, 400, 'This reset link has expired or was already used. Request a new one.');
  }

  run('UPDATE users SET password_hash = ?, failed_attempts = 0, locked_until = NULL WHERE id = ?', [
    hashPassword(password),
    row.user_id,
  ]);
  run('UPDATE password_resets SET used_at = ? WHERE id = ?', [nowIso(), row.id]);
  run('DELETE FROM sessions WHERE user_id = ?', [row.user_id]);
  const user = get('SELECT email FROM users WHERE id = ?', [row.user_id]);
  audit(req, 'auth.password_reset', 'user', row.user_id, { email: user?.email });
  return res.json({ ok: true, message: 'Password updated. You can sign in with your new password.' });
});

export { publicUser };
export default router;
