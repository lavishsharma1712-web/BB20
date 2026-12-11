/**
 * Admin API. Every route is protected server-side by session + role permission checks.
 * Nothing here is reachable by ordinary members.
 */
import { Router } from 'express';
import { all, get, run, transaction, newId, nowIso, setSetting } from '../db.js';
import {
  requirePermission,
  hasPermission,
  audit,
  notify,
  notifyAll,
  ADMIN_ROLES,
  permissionsFor,
} from '../auth.js';
import { errorResponse, slugify, str, bool, int, isoOrNull, pickAllowed, validateEmail, randomToken, sha256, hashIp } from '../util.js';
import { buildLeaderboard, captureRankingSnapshot } from '../rankings.js';
import { serializePoll, serializeVideo } from './public.js';
import { parseEmbed, VIDEO_PROVIDERS } from '../videos.js';

const router = Router();

const STATUSES = ['active', 'eliminated', 'winner'];
const POLL_STATUSES = ['draft', 'active', 'closed'];
const TASK_STATUSES = ['upcoming', 'active', 'completed'];

router.use((req, res, next) => {
  if (!req.user) return errorResponse(res, 401, 'You need to sign in to continue.');
  if (!req.roles.length) return errorResponse(res, 403, 'Admin access only.');
  return next();
});

/* --------------------------------- overview -------------------------------- */

router.get('/overview', (req, res) => {
  const count = (table, where = '') => Number(get(`SELECT COUNT(*) AS c FROM ${table} ${where}`)?.c || 0);
  const votesToday = count('votes', `WHERE created_at >= '${new Date(Date.now() - 86400000).toISOString()}'`);
  const leaderboard = buildLeaderboard();
  return res.json({
    stats: {
      users: count('users'),
      blockedUsers: count('users', 'WHERE is_blocked = 1'),
      contestants: count('contestants'),
      sampleContestants: count('contestants', 'WHERE is_sample = 1'),
      polls: count('polls'),
      activePolls: count('polls', "WHERE status = 'active'"),
      draftPolls: count('polls', "WHERE status = 'draft'"),
      votes: count('votes'),
      votesToday,
      announcements: count('announcements'),
      tasks: count('tasks'),
      admins: count('admin_roles'),
    },
    leaderboard: leaderboard.rows.slice(0, 5),
    recentAudit: all('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 12').map(serializeAudit),
    permissions: permissionsFor(req.roles),
    roles: req.roles,
  });
});

function serializeAudit(row) {
  let meta = null;
  if (row.meta) {
    try {
      meta = JSON.parse(row.meta);
    } catch {
      meta = row.meta;
    }
  }
  return {
    id: row.id,
    actorEmail: row.actor_email,
    actorId: row.actor_id,
    action: row.action,
    entity: row.entity,
    entityId: row.entity_id,
    meta,
    ip: row.ip,
    createdAt: row.created_at,
  };
}

router.get('/audit', requirePermission('audit.read'), (req, res) => {
  const limit = Math.min(Math.max(int(req.query.limit, 100), 1), 500);
  const rows = all('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?', [limit]);
  return res.json({ audit: rows.map(serializeAudit) });
});

/* ---------------------------------- users ---------------------------------- */

function serializeUser(row) {
  return {
    id: row.id,
    email: row.email,
    username: row.username,
    displayName: row.display_name || row.username,
    avatarUrl: row.avatar_url,
    isBlocked: Boolean(row.is_blocked),
    provider: row.provider,
    joinedAt: row.created_at,
    lastLoginAt: row.last_login_at,
    role: row.role || null,
    votes: Number(row.votes || 0),
  };
}

router.get('/users', requirePermission('users.manage'), (req, res) => {
  const q = str(req.query.q, 80);
  const rows = all(
    `SELECT u.id,u.email,u.username,u.avatar_url,u.provider,u.is_blocked,u.created_at,u.last_login_at,
            p.display_name, r.role,
            (SELECT COUNT(*) FROM votes v WHERE v.user_id = u.id) AS votes
       FROM users u
  LEFT JOIN profiles p ON p.user_id = u.id
  LEFT JOIN admin_roles r ON r.user_id = u.id
      WHERE (? IS NULL OR lower(u.email) LIKE '%' || lower(?) || '%' OR lower(u.username) LIKE '%' || lower(?) || '%')
   ORDER BY u.created_at DESC LIMIT 200`,
    [q, q, q]
  );
  return res.json({ users: rows.map(serializeUser), assignableRoles: ADMIN_ROLES });
});

router.patch('/users/:id', requirePermission('users.manage'), (req, res) => {
  const user = get('SELECT * FROM users WHERE id = ?', [req.params.id]);
  if (!user) return errorResponse(res, 404, 'User not found.');

  const wantsBlock = req.body?.isBlocked;
  const role = req.body?.role;

  if (role !== undefined && role !== null && role !== '') {
    if (!ADMIN_ROLES.includes(role)) return errorResponse(res, 400, 'Unknown role.');
    if (role === 'owner' && !hasPermission(req.roles, '*')) {
      return errorResponse(res, 403, 'Only the owner can grant the owner role.');
    }
    const existing = get('SELECT * FROM admin_roles WHERE user_id = ?', [user.id]);
    if (existing && existing.role === 'owner' && !hasPermission(req.roles, '*')) {
      return errorResponse(res, 403, 'Only the owner can change another owner.');
    }
    if (existing) {
      run('UPDATE admin_roles SET role = ? WHERE user_id = ?', [role, user.id]);
    } else {
      run('INSERT INTO admin_roles (id,user_id,role,granted_by,created_at) VALUES (?,?,?,?,?)', [
        newId(),
        user.id,
        role,
        req.user.id,
        nowIso(),
      ]);
    }
    audit(req, 'admin.role_change', 'user', user.id, { role });
    notify({
      userId: user.id,
      type: 'system',
      title: 'Your BB20 role changed',
      body: `You now have the ${role} role.`,
      link: '/admin',
    });
  } else if (role === '' || role === null) {
    run('DELETE FROM admin_roles WHERE user_id = ?', [user.id]);
    audit(req, 'admin.role_removed', 'user', user.id);
  }

  if (wantsBlock !== undefined) {
    if (user.id === req.user.id) return errorResponse(res, 400, 'You cannot suspend your own account.');
    const blocked = bool(wantsBlock) ? 1 : 0;
    run('UPDATE users SET is_blocked = ? WHERE id = ?', [blocked, user.id]);
    if (blocked) run('DELETE FROM sessions WHERE user_id = ?', [user.id]);
    audit(req, blocked ? 'admin.user_block' : 'admin.user_unblock', 'user', user.id);
  }

  const fresh = get(
    `SELECT u.*, p.display_name, r.role FROM users u
       LEFT JOIN profiles p ON p.user_id = u.id
       LEFT JOIN admin_roles r ON r.user_id = u.id WHERE u.id = ?`,
    [user.id]
  );
  return res.json({ user: serializeUser(fresh) });
});

router.post('/users/:id/reset-link', requirePermission('users.manage'), (req, res) => {
  const user = get('SELECT * FROM users WHERE id = ?', [req.params.id]);
  if (!user) return errorResponse(res, 404, 'User not found.');
  const token = randomToken(32);
  run('INSERT INTO password_resets (id,user_id,token_hash,expires_at,used_at,created_at,issued_by) VALUES (?,?,?,?,NULL,?,?)', [
    newId(),
    user.id,
    sha256(token),
    new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    nowIso(),
    `admin:${req.user.id}`,
  ]);
  audit(req, 'admin.reset_link_issued', 'user', user.id, { email: user.email });
  return res.json({
    url: `/reset-password?token=${encodeURIComponent(token)}`,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  });
});

/* ------------------------------- contestants ------------------------------- */

function serializeContestant(row, votes = 0) {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    imageUrl: row.image_url,
    bio: row.bio,
    age: row.age,
    profession: row.profession,
    team: row.team,
    status: row.status,
    isSample: Boolean(row.is_sample),
    votes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

router.get('/contestants', (req, res) => {
  const rows = all('SELECT * FROM contestants ORDER BY created_at ASC');
  const totals = new Map(
    all(
      `SELECT po.contestant_id AS cid, COUNT(v.id) AS votes FROM poll_options po
         LEFT JOIN votes v ON v.option_id = po.id
        WHERE po.contestant_id IS NOT NULL GROUP BY po.contestant_id`
    ).map((r) => [r.cid, Number(r.votes)])
  );
  return res.json({ contestants: rows.map((r) => serializeContestant(r, totals.get(r.id) || 0)) });
});

router.post('/contestants', requirePermission('contestants.manage'), (req, res) => {
  const name = str(req.body?.name, 80);
  if (!name) return errorResponse(res, 400, 'Contestant name is required.');
  const status = pickAllowed(req.body?.status, STATUSES, 'active');
  const ts = nowIso();
  let slug = slugify(req.body?.slug || name, 'contestant');
  if (get('SELECT id FROM contestants WHERE slug = ?', [slug])) slug = `${slug}-${Date.now().toString(36).slice(-4)}`;

  const id = newId();
  run(
    `INSERT INTO contestants (id,name,slug,image_url,bio,age,profession,team,status,is_sample,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      id,
      name,
      slug,
      str(req.body?.imageUrl, 500),
      str(req.body?.bio, 2000),
      req.body?.age ? int(req.body.age, null) : null,
      str(req.body?.profession, 80),
      str(req.body?.team, 40),
      status,
      bool(req.body?.isSample) ? 1 : 0,
      ts,
      ts,
    ]
  );
  audit(req, 'contestant.create', 'contestant', id, { name });
  const row = get('SELECT * FROM contestants WHERE id = ?', [id]);
  return res.status(201).json({ contestant: serializeContestant(row) });
});

router.patch('/contestants/:id', requirePermission('contestants.manage'), (req, res) => {
  const row = get('SELECT * FROM contestants WHERE id = ?', [req.params.id]);
  if (!row) return errorResponse(res, 404, 'Contestant not found.');

  const name = req.body?.name !== undefined ? str(req.body.name, 80) : row.name;
  if (!name) return errorResponse(res, 400, 'Contestant name is required.');
  const status = req.body?.status !== undefined ? pickAllowed(req.body.status, STATUSES, row.status) : row.status;

  run(
    `UPDATE contestants SET name = ?, image_url = ?, bio = ?, age = ?, profession = ?, team = ?, status = ?, is_sample = ?, updated_at = ?
      WHERE id = ?`,
    [
      name,
      req.body?.imageUrl !== undefined ? str(req.body.imageUrl, 500) : row.image_url,
      req.body?.bio !== undefined ? str(req.body.bio, 2000) : row.bio,
      req.body?.age !== undefined ? (req.body.age ? int(req.body.age, null) : null) : row.age,
      req.body?.profession !== undefined ? str(req.body.profession, 80) : row.profession,
      req.body?.team !== undefined ? str(req.body.team, 40) : row.team,
      status,
      req.body?.isSample !== undefined ? (bool(req.body.isSample) ? 1 : 0) : row.is_sample,
      nowIso(),
      row.id,
    ]
  );
  audit(req, 'contestant.update', 'contestant', row.id, { name, status });
  return res.json({ contestant: serializeContestant(get('SELECT * FROM contestants WHERE id = ?', [row.id])) });
});

router.delete('/contestants/:id', requirePermission('contestants.manage'), (req, res) => {
  const row = get('SELECT * FROM contestants WHERE id = ?', [req.params.id]);
  if (!row) return errorResponse(res, 404, 'Contestant not found.');
  const votes = get('SELECT COUNT(*) AS c FROM votes v JOIN poll_options o ON o.id = v.option_id WHERE o.contestant_id = ?', [
    row.id,
  ]);
  if (Number(votes?.c || 0) > 0) {
    return errorResponse(
      res,
      409,
      'This contestant has recorded votes. Mark them eliminated instead of deleting so vote history stays accurate.'
    );
  }
  run('DELETE FROM contestants WHERE id = ?', [row.id]);
  audit(req, 'contestant.delete', 'contestant', row.id, { name: row.name });
  return res.json({ ok: true });
});

/* ---------------------------------- polls ---------------------------------- */

function replaceOptions(pollId, options) {
  const existing = all('SELECT id FROM poll_options WHERE poll_id = ?', [pollId]);
  const keep = new Set(options.filter((o) => o.id).map((o) => o.id));
  for (const row of existing) {
    if (!keep.has(row.id)) {
      const used = get('SELECT COUNT(*) AS c FROM votes WHERE option_id = ?', [row.id]);
      if (Number(used?.c || 0) > 0) {
        throw Object.assign(new Error('A poll option with recorded votes cannot be removed.'), { status: 409 });
      }
      run('DELETE FROM poll_options WHERE id = ?', [row.id]);
    }
  }
  options.forEach((option, index) => {
    const label = str(option.label, 120);
    if (!label) throw Object.assign(new Error('Every option needs a label.'), { status: 400 });
    const contestantId = option.contestantId ? String(option.contestantId) : null;
    if (contestantId && !get('SELECT id FROM contestants WHERE id = ?', [contestantId])) {
      throw Object.assign(new Error('Unknown contestant on a poll option.'), { status: 400 });
    }
    if (option.id && existing.some((e) => e.id === option.id)) {
      run('UPDATE poll_options SET label = ?, contestant_id = ?, sort_order = ? WHERE id = ?', [
        label,
        contestantId,
        index,
        option.id,
      ]);
    } else {
      run('INSERT INTO poll_options (id,poll_id,contestant_id,label,sort_order,created_at) VALUES (?,?,?,?,?,?)', [
        newId(),
        pollId,
        contestantId,
        label,
        index,
        nowIso(),
      ]);
    }
  });
}

router.get('/polls', (req, res) => {
  const rows = all('SELECT * FROM polls ORDER BY created_at DESC');
  return res.json({ polls: rows.map((p) => serializePoll(p, null)) });
});

router.post('/polls', requirePermission('polls.manage'), (req, res) => {
  const title = str(req.body?.title, 160);
  if (!title) return errorResponse(res, 400, 'Poll title is required.');
  const options = Array.isArray(req.body?.options) ? req.body.options : [];
  if (options.length < 2) return errorResponse(res, 400, 'Add at least two options.');
  const status = pickAllowed(req.body?.status, POLL_STATUSES, 'draft');
  const allowMultiple = bool(req.body?.allowMultiple);
  const maxChoices = allowMultiple ? Math.min(Math.max(int(req.body?.maxChoices, 1), 1), options.length) : 1;
  const duplicateRule = pickAllowed(req.body?.duplicateRule, ['once_per_user', 'once_per_user_per_day'], 'once_per_user');

  const id = newId();
  const ts = nowIso();
  try {
    transaction(() => {
      run(
        `INSERT INTO polls (id,title,description,status,starts_at,ends_at,allow_multiple,max_choices,duplicate_rule,is_featured,created_by,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          id,
          title,
          str(req.body?.description, 1000),
          status,
          isoOrNull(req.body?.startsAt) || ts,
          isoOrNull(req.body?.endsAt),
          allowMultiple ? 1 : 0,
          maxChoices,
          duplicateRule,
          bool(req.body?.isFeatured) ? 1 : 0,
          req.user.id,
          ts,
          ts,
        ]
      );
      replaceOptions(id, options);
    });
  } catch (err) {
    return errorResponse(res, err.status || 500, err.message || 'Could not create the poll.');
  }

  audit(req, 'poll.create', 'poll', id, { title, status });
  if (status === 'active') {
    notifyAll({ type: 'poll', title: `New poll: ${title}`, body: 'Cast your vote now.', link: `/polls/${id}` });
  }
  return res.status(201).json({ poll: serializePoll(get('SELECT * FROM polls WHERE id = ?', [id]), null) });
});

router.patch('/polls/:id', requirePermission('polls.manage'), (req, res) => {
  const poll = get('SELECT * FROM polls WHERE id = ?', [req.params.id]);
  if (!poll) return errorResponse(res, 404, 'Poll not found.');
  const title = req.body?.title !== undefined ? str(req.body.title, 160) : poll.title;
  if (!title) return errorResponse(res, 400, 'Poll title is required.');
  const allowMultiple = req.body?.allowMultiple !== undefined ? bool(req.body.allowMultiple) : Boolean(poll.allow_multiple);
  const options = Array.isArray(req.body?.options) ? req.body.options : null;

  try {
    transaction(() => {
      run(
        `UPDATE polls SET title = ?, description = ?, starts_at = ?, ends_at = ?, allow_multiple = ?, max_choices = ?,
                duplicate_rule = ?, is_featured = ?, updated_at = ? WHERE id = ?`,
        [
          title,
          req.body?.description !== undefined ? str(req.body.description, 1000) : poll.description,
          req.body?.startsAt !== undefined ? isoOrNull(req.body.startsAt) : poll.starts_at,
          req.body?.endsAt !== undefined ? isoOrNull(req.body.endsAt) : poll.ends_at,
          allowMultiple ? 1 : 0,
          allowMultiple ? Math.min(Math.max(int(req.body?.maxChoices, poll.max_choices), 1), 20) : 1,
          req.body?.duplicateRule !== undefined
            ? pickAllowed(req.body.duplicateRule, ['once_per_user', 'once_per_user_per_day'], poll.duplicate_rule)
            : poll.duplicate_rule,
          req.body?.isFeatured !== undefined ? (bool(req.body.isFeatured) ? 1 : 0) : poll.is_featured,
          nowIso(),
          poll.id,
        ]
      );
      if (options) {
        if (options.length < 2) throw Object.assign(new Error('Add at least two options.'), { status: 400 });
        replaceOptions(poll.id, options);
      }
    });
  } catch (err) {
    return errorResponse(res, err.status || 500, err.message || 'Could not update the poll.');
  }
  audit(req, 'poll.update', 'poll', poll.id, { title });
  return res.json({ poll: serializePoll(get('SELECT * FROM polls WHERE id = ?', [poll.id]), null) });
});

router.post('/polls/:id/status', requirePermission('polls.manage'), (req, res) => {
  const poll = get('SELECT * FROM polls WHERE id = ?', [req.params.id]);
  if (!poll) return errorResponse(res, 404, 'Poll not found.');
  const status = pickAllowed(req.body?.status, POLL_STATUSES, null);
  if (!status) return errorResponse(res, 400, 'Choose draft, active or closed.');

  run('UPDATE polls SET status = ?, updated_at = ? WHERE id = ?', [status, nowIso(), poll.id]);
  audit(req, 'poll.status', 'poll', poll.id, { from: poll.status, to: status });
  if (status === 'active') {
    notifyAll({ type: 'poll', title: `Poll is live: ${poll.title}`, body: 'Voting is open.', link: `/polls/${poll.id}` });
  }
  if (status === 'closed') {
    captureRankingSnapshot();
    notifyAll({
      type: 'poll',
      title: `Poll closed: ${poll.title}`,
      body: 'Final results are available now.',
      link: `/polls/${poll.id}`,
    });
  }
  return res.json({ poll: serializePoll(get('SELECT * FROM polls WHERE id = ?', [poll.id]), null) });
});

router.delete('/polls/:id', requirePermission('polls.manage'), (req, res) => {
  const poll = get('SELECT * FROM polls WHERE id = ?', [req.params.id]);
  if (!poll) return errorResponse(res, 404, 'Poll not found.');
  const votes = get('SELECT COUNT(*) AS c FROM votes WHERE poll_id = ?', [poll.id]);
  if (Number(votes?.c || 0) > 0) {
    return errorResponse(res, 409, 'This poll already has recorded votes. Close it instead of deleting it.');
  }
  run('DELETE FROM polls WHERE id = ?', [poll.id]);
  audit(req, 'poll.delete', 'poll', poll.id, { title: poll.title });
  return res.json({ ok: true });
});

/* ----------------------------------- news ---------------------------------- */

router.get('/news', (req, res) => {
  const rows = all('SELECT * FROM announcements ORDER BY published_at DESC, created_at DESC');
  return res.json({
    news: rows.map((a) => ({
      id: a.id,
      title: a.title,
      body: a.body,
      category: a.category,
      imageUrl: a.image_url,
      isPublished: Boolean(a.is_published),
      isSample: Boolean(a.is_sample),
      publishedAt: a.published_at,
      createdAt: a.created_at,
    })),
  });
});

router.post('/news', requirePermission('news.manage'), (req, res) => {
  const title = str(req.body?.title, 160);
  if (!title) return errorResponse(res, 400, 'Title is required.');
  const id = newId();
  const ts = nowIso();
  run(
    `INSERT INTO announcements (id,title,body,category,image_url,is_published,is_sample,published_at,created_by,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [
      id,
      title,
      str(req.body?.body, 4000),
      str(req.body?.category, 40) || 'Update',
      str(req.body?.imageUrl, 500),
      req.body?.isPublished === undefined ? 1 : bool(req.body.isPublished) ? 1 : 0,
      req.body?.isSample === undefined ? 0 : bool(req.body.isSample) ? 1 : 0,
      ts,
      req.user.id,
      ts,
      ts,
    ]
  );
  audit(req, 'news.create', 'announcement', id, { title });
  if (bool(req.body?.isPublished ?? true)) {
    notifyAll({ type: 'announcement', title: `New update: ${title}`, body: 'Read it in the news feed.', link: '/news' });
  }
  return res.status(201).json({ item: get('SELECT * FROM announcements WHERE id = ?', [id]) });
});

router.patch('/news/:id', requirePermission('news.manage'), (req, res) => {
  const row = get('SELECT * FROM announcements WHERE id = ?', [req.params.id]);
  if (!row) return errorResponse(res, 404, 'Announcement not found.');
  run(
    `UPDATE announcements SET title = ?, body = ?, category = ?, image_url = ?, is_published = ?, is_sample = ?, updated_at = ?
      WHERE id = ?`,
    [
      req.body?.title !== undefined ? str(req.body.title, 160) : row.title,
      req.body?.body !== undefined ? str(req.body.body, 4000) : row.body,
      req.body?.category !== undefined ? str(req.body.category, 40) || 'Update' : row.category,
      req.body?.imageUrl !== undefined ? str(req.body.imageUrl, 500) : row.image_url,
      req.body?.isPublished !== undefined ? (bool(req.body.isPublished) ? 1 : 0) : row.is_published,
      req.body?.isSample !== undefined ? (bool(req.body.isSample) ? 1 : 0) : row.is_sample,
      nowIso(),
      row.id,
    ]
  );
  audit(req, 'news.update', 'announcement', row.id, { title: row.title });
  return res.json({ item: get('SELECT * FROM announcements WHERE id = ?', [row.id]) });
});

router.delete('/news/:id', requirePermission('news.manage'), (req, res) => {
  const row = get('SELECT * FROM announcements WHERE id = ?', [req.params.id]);
  if (!row) return errorResponse(res, 404, 'Announcement not found.');
  run('DELETE FROM announcements WHERE id = ?', [row.id]);
  audit(req, 'news.delete', 'announcement', row.id, { title: row.title });
  return res.json({ ok: true });
});

/* ----------------------------------- tasks --------------------------------- */

router.get('/tasks', (req, res) => {
  const rows = all('SELECT * FROM tasks ORDER BY COALESCE(starts_at, created_at) DESC');
  return res.json({
    tasks: rows.map((t) => ({
      id: t.id,
      title: t.title,
      description: t.description,
      status: t.status,
      startsAt: t.starts_at,
      endsAt: t.ends_at,
      isSample: Boolean(t.is_sample),
    })),
  });
});

router.post('/tasks', requirePermission('tasks.manage'), (req, res) => {
  const title = str(req.body?.title, 160);
  if (!title) return errorResponse(res, 400, 'Task title is required.');
  const id = newId();
  const ts = nowIso();
  run(
    `INSERT INTO tasks (id,title,description,status,starts_at,ends_at,is_sample,created_by,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [
      id,
      title,
      str(req.body?.description, 2000),
      pickAllowed(req.body?.status, TASK_STATUSES, 'upcoming'),
      isoOrNull(req.body?.startsAt),
      isoOrNull(req.body?.endsAt),
      bool(req.body?.isSample) ? 1 : 0,
      req.user.id,
      ts,
      ts,
    ]
  );
  audit(req, 'task.create', 'task', id, { title });
  notifyAll({ type: 'task', title: `New task: ${title}`, body: 'See the tasks board for details.', link: '/tasks' });
  return res.status(201).json({ item: get('SELECT * FROM tasks WHERE id = ?', [id]) });
});

router.patch('/tasks/:id', requirePermission('tasks.manage'), (req, res) => {
  const row = get('SELECT * FROM tasks WHERE id = ?', [req.params.id]);
  if (!row) return errorResponse(res, 404, 'Task not found.');
  run(
    `UPDATE tasks SET title = ?, description = ?, status = ?, starts_at = ?, ends_at = ?, is_sample = ?, updated_at = ? WHERE id = ?`,
    [
      req.body?.title !== undefined ? str(req.body.title, 160) : row.title,
      req.body?.description !== undefined ? str(req.body.description, 2000) : row.description,
      req.body?.status !== undefined ? pickAllowed(req.body.status, TASK_STATUSES, row.status) : row.status,
      req.body?.startsAt !== undefined ? isoOrNull(req.body.startsAt) : row.starts_at,
      req.body?.endsAt !== undefined ? isoOrNull(req.body.endsAt) : row.ends_at,
      req.body?.isSample !== undefined ? (bool(req.body.isSample) ? 1 : 0) : row.is_sample,
      nowIso(),
      row.id,
    ]
  );
  audit(req, 'task.update', 'task', row.id, { title: row.title });
  return res.json({ item: get('SELECT * FROM tasks WHERE id = ?', [row.id]) });
});

router.delete('/tasks/:id', requirePermission('tasks.manage'), (req, res) => {
  const row = get('SELECT * FROM tasks WHERE id = ?', [req.params.id]);
  if (!row) return errorResponse(res, 404, 'Task not found.');
  run('DELETE FROM tasks WHERE id = ?', [row.id]);
  audit(req, 'task.delete', 'task', row.id, { title: row.title });
  return res.json({ ok: true });
});

/* ---------------------------------- banners -------------------------------- */

router.get('/banners', (req, res) => {
  return res.json({
    banners: all('SELECT * FROM banners ORDER BY sort_order ASC, created_at DESC').map((b) => ({
      id: b.id,
      title: b.title,
      subtitle: b.subtitle,
      imageUrl: b.image_url,
      ctaText: b.cta_text,
      ctaLink: b.cta_link,
      isActive: Boolean(b.is_active),
      sortOrder: b.sort_order,
    })),
  });
});

router.post('/banners', requirePermission('banners.manage'), (req, res) => {
  const title = str(req.body?.title, 120);
  if (!title) return errorResponse(res, 400, 'Banner title is required.');
  const id = newId();
  const ts = nowIso();
  run(
    `INSERT INTO banners (id,title,subtitle,image_url,cta_text,cta_link,is_active,sort_order,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    [
      id,
      title,
      str(req.body?.subtitle, 240),
      str(req.body?.imageUrl, 500),
      str(req.body?.ctaText, 40),
      str(req.body?.ctaLink, 200),
      req.body?.isActive === undefined ? 1 : bool(req.body.isActive) ? 1 : 0,
      int(req.body?.sortOrder, 0),
      ts,
      ts,
    ]
  );
  audit(req, 'banner.create', 'banner', id, { title });
  return res.status(201).json({ ok: true, id });
});

router.patch('/banners/:id', requirePermission('banners.manage'), (req, res) => {
  const row = get('SELECT * FROM banners WHERE id = ?', [req.params.id]);
  if (!row) return errorResponse(res, 404, 'Banner not found.');
  run(
    `UPDATE banners SET title = ?, subtitle = ?, image_url = ?, cta_text = ?, cta_link = ?, is_active = ?, sort_order = ?, updated_at = ? WHERE id = ?`,
    [
      req.body?.title !== undefined ? str(req.body.title, 120) : row.title,
      req.body?.subtitle !== undefined ? str(req.body.subtitle, 240) : row.subtitle,
      req.body?.imageUrl !== undefined ? str(req.body.imageUrl, 500) : row.image_url,
      req.body?.ctaText !== undefined ? str(req.body.ctaText, 40) : row.cta_text,
      req.body?.ctaLink !== undefined ? str(req.body.ctaLink, 200) : row.cta_link,
      req.body?.isActive !== undefined ? (bool(req.body.isActive) ? 1 : 0) : row.is_active,
      req.body?.sortOrder !== undefined ? int(req.body.sortOrder, row.sort_order) : row.sort_order,
      nowIso(),
      row.id,
    ]
  );
  audit(req, 'banner.update', 'banner', row.id);
  return res.json({ ok: true });
});

router.delete('/banners/:id', requirePermission('banners.manage'), (req, res) => {
  const row = get('SELECT * FROM banners WHERE id = ?', [req.params.id]);
  if (!row) return errorResponse(res, 404, 'Banner not found.');
  run('DELETE FROM banners WHERE id = ?', [row.id]);
  audit(req, 'banner.delete', 'banner', row.id);
  return res.json({ ok: true });
});

/* -------------------------------- site settings ----------------------------- */

router.get('/settings', requirePermission('settings.manage'), (req, res) => {
  const rows = all('SELECT key, value, updated_at FROM site_settings ORDER BY key');
  return res.json({ settings: Object.fromEntries(rows.map((r) => [r.key, r.value])) });
});

router.put('/settings', requirePermission('settings.manage'), (req, res) => {
  const allowed = [
    'site_title',
    'site_tagline',
    'hero_title',
    'hero_subtitle',
    'countdown_label',
    'countdown_target',
    'maintenance_mode',
    'maintenance_message',
    'voting_enabled',
    'registration_enabled',
    'sample_notice',
  ];
  const updates = req.body?.settings || {};
  const applied = {};
  for (const [key, value] of Object.entries(updates)) {
    if (!allowed.includes(key)) continue;
    if (key === 'countdown_target' && value && !isoOrNull(value)) {
      return errorResponse(res, 400, 'Countdown target must be a valid date/time.');
    }
    if (['maintenance_mode', 'voting_enabled', 'registration_enabled'].includes(key)) {
      setSetting(key, bool(value) ? '1' : '0');
    } else {
      setSetting(key, value);
    }
    applied[key] = value;
  }
  audit(req, 'settings.update', 'site_settings', null, applied);
  return res.json({ ok: true, applied });
});

/* ---------------------------------- exports -------------------------------- */

router.get('/export', requirePermission('export.data'), (req, res) => {
  const type = pickAllowed(req.query.type, ['all', 'votes', 'users', 'contestants', 'polls'], 'all');
  const payload = { exportedAt: nowIso(), type };
  const includeAll = type === 'all';
  if (includeAll || type === 'users') {
    payload.users = all(
      'SELECT id,email,username,provider,is_blocked,created_at,last_login_at FROM users ORDER BY created_at'
    );
    payload.admin_roles = all('SELECT user_id, role, created_at FROM admin_roles');
  }
  if (includeAll || type === 'contestants') {
    payload.contestants = all('SELECT * FROM contestants ORDER BY created_at');
  }
  if (includeAll || type === 'polls') {
    payload.polls = all('SELECT * FROM polls ORDER BY created_at');
    payload.poll_options = all('SELECT * FROM poll_options');
  }
  if (includeAll || type === 'votes') {
    payload.votes = all('SELECT id,poll_id,option_id,user_id,created_at FROM votes ORDER BY created_at');
  }
  if (includeAll) {
    payload.announcements = all('SELECT * FROM announcements');
    payload.tasks = all('SELECT * FROM tasks');
    payload.site_settings = all('SELECT key, value FROM site_settings');
    payload.audit_logs = all('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 2000');
  }
  audit(req, 'data.export', 'export', null, { type });
  res.set('Content-Type', 'application/json');
  res.set('Content-Disposition', `attachment; filename="bb20-${type}-${new Date().toISOString().slice(0, 10)}.json"`);
  return res.send(JSON.stringify(payload, null, 2));
});

/* ---------------------------------- uploads -------------------------------- */

router.post('/uploads', requirePermission('uploads.manage'), (req, res) => {
  const dataUrl = String(req.body?.dataUrl || '');
  const match = /^data:(image\/(png|jpeg|jpg|webp|gif|avif));base64,([a-zA-Z0-9+/=]+)$/.exec(dataUrl);
  if (!match) return errorResponse(res, 400, 'Upload a PNG, JPEG, WEBP, GIF or AVIF image.');
  const mime = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
  const buffer = Buffer.from(match[3], 'base64');
  if (buffer.length > 3 * 1024 * 1024) return errorResponse(res, 413, 'Images must be 3 MB or smaller.');
  const id = newId();
  run('INSERT INTO assets (id,mime,size,data,uploaded_by,created_at) VALUES (?,?,?,?,?,?)', [
    id,
    mime,
    buffer.length,
    buffer,
    req.user.id,
    nowIso(),
  ]);
  audit(req, 'asset.upload', 'asset', id, { mime, size: buffer.length });
  return res.status(201).json({ url: `/api/assets/${id}`, size: buffer.length, mime });
});

/* ------------------------------- notifications ------------------------------ */

router.post('/notifications', requirePermission('notifications.manage'), (req, res) => {
  const title = str(req.body?.title, 140);
  if (!title) return errorResponse(res, 400, 'Notification title is required.');
  const userId = req.body?.userId ? String(req.body.userId) : null;
  if (userId && !get('SELECT id FROM users WHERE id = ?', [userId])) {
    return errorResponse(res, 404, 'User not found.');
  }
  if (userId) {
    notify({ userId, type: 'admin', title, body: str(req.body?.body, 400), link: str(req.body?.link, 200) });
  } else {
    notifyAll({ type: 'admin', title, body: str(req.body?.body, 400), link: str(req.body?.link, 200) });
  }
  audit(req, 'notification.send', 'notification', null, { title, userId });
  return res.status(201).json({ ok: true });
});

router.get('/roles', (req, res) => {
  const rows = all(
    `SELECT r.role, r.created_at, u.id, u.email, u.username FROM admin_roles r JOIN users u ON u.id = r.user_id ORDER BY r.created_at`
  );
  return res.json({
    admins: rows.map((r) => ({ userId: r.id, email: r.email, username: r.username, role: r.role, grantedAt: r.created_at })),
    assignableRoles: ADMIN_ROLES,
  });
});

/* ---------------------------------- videos --------------------------------- */

router.get('/videos', requirePermission('videos.manage'), (req, res) => {
  const rows = all('SELECT * FROM videos ORDER BY is_live DESC, sort_order ASC, created_at DESC');
  return res.json({
    videos: rows.map((row) => ({ ...serializeVideo(row), isPublished: Boolean(row.is_published) })),
    providers: VIDEO_PROVIDERS,
  });
});

function readVideoPayload(req, existing) {
  const title = str(req.body?.title, 120);
  if (!title) return { error: 'A video title is required.' };

  const link = str(req.body?.link, 500);
  let embed = null;
  if (link) {
    embed = parseEmbed(link);
    if (embed.error) return { error: embed.error };
  } else if (!existing) {
    return { error: 'Paste a YouTube, Dailymotion or Vimeo link.' };
  }

  const isPublished =
    req.body?.isPublished === undefined
      ? existing
        ? Number(existing.is_published)
        : 1
      : bool(req.body.isPublished)
        ? 1
        : 0;

  return {
    embed,
    values: {
      title,
      description: str(req.body?.description, 600) || null,
      category: str(req.body?.category, 40) || 'Highlights',
      isLive: bool(req.body?.isLive) ? 1 : 0,
      isPublished,
      sortOrder: int(req.body?.sortOrder, existing?.sort_order ?? 0),
    },
  };
}

router.post('/videos', requirePermission('videos.manage'), (req, res) => {
  const parsed = readVideoPayload(req, null);
  if (parsed.error) return errorResponse(res, 400, parsed.error);
  const { embed, values } = parsed;

  const dupe = get('SELECT id FROM videos WHERE provider = ? AND video_key = ?', [embed.provider, embed.videoKey]);
  if (dupe) return errorResponse(res, 409, 'That video is already in the 24x7 list.');

  const id = newId();
  const now = nowIso();
  run(
    `INSERT INTO videos (id,title,description,provider,video_key,embed_url,thumbnail_url,category,is_live,is_published,sort_order,created_by,created_at,updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      id,
      values.title,
      values.description,
      embed.provider,
      embed.videoKey,
      embed.embedUrl,
      embed.thumbnailUrl,
      values.category,
      values.isLive,
      values.isPublished,
      values.sortOrder,
      req.user.id,
      now,
      now,
    ]
  );
  audit(req, 'video.create', 'video', id, { provider: embed.provider, title: values.title });
  return res
    .status(201)
    .json({ video: serializeVideo(get('SELECT * FROM videos WHERE id = ?', [id])), message: 'Video added.' });
});

router.patch('/videos/:id', requirePermission('videos.manage'), (req, res) => {
  const existing = get('SELECT * FROM videos WHERE id = ?', [req.params.id]);
  if (!existing) return errorResponse(res, 404, 'Video not found.');

  const parsed = readVideoPayload(req, existing);
  if (parsed.error) return errorResponse(res, 400, parsed.error);
  const { embed, values } = parsed;

  if (embed) {
    const dupe = get('SELECT id FROM videos WHERE provider = ? AND video_key = ? AND id != ?', [
      embed.provider,
      embed.videoKey,
      existing.id,
    ]);
    if (dupe) return errorResponse(res, 409, 'That video is already in the 24x7 list.');
  }

  run(
    `UPDATE videos
        SET title = ?, description = ?, category = ?, is_live = ?, is_published = ?, sort_order = ?,
            provider = ?, video_key = ?, embed_url = ?, thumbnail_url = ?, updated_at = ?
      WHERE id = ?`,
    [
      values.title,
      values.description,
      values.category,
      values.isLive,
      values.isPublished,
      values.sortOrder,
      embed ? embed.provider : existing.provider,
      embed ? embed.videoKey : existing.video_key,
      embed ? embed.embedUrl : existing.embed_url,
      embed ? embed.thumbnailUrl : existing.thumbnail_url,
      nowIso(),
      existing.id,
    ]
  );
  audit(req, 'video.update', 'video', existing.id, { title: values.title });
  return res.json({
    video: serializeVideo(get('SELECT * FROM videos WHERE id = ?', [existing.id])),
    message: 'Video updated.',
  });
});

router.delete('/videos/:id', requirePermission('videos.manage'), (req, res) => {
  const existing = get('SELECT * FROM videos WHERE id = ?', [req.params.id]);
  if (!existing) return errorResponse(res, 404, 'Video not found.');
  run('DELETE FROM videos WHERE id = ?', [existing.id]);
  audit(req, 'video.delete', 'video', existing.id, { title: existing.title });
  return res.json({ ok: true, message: 'Video removed.' });
});

export default router;
