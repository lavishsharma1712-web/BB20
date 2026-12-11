/**
 * Public read APIs + authenticated voting and notifications.
 */
import { Router } from 'express';
import { all, get, run, transaction, newId, nowIso, publicSettings } from '../db.js';
import { requireAuth, limiter, audit } from '../auth.js';
import { hashIp, errorResponse, str } from '../util.js';
import { buildLeaderboard } from '../rankings.js';

const router = Router();

function voteBucket(poll) {
  return poll.duplicate_rule === 'once_per_user_per_day' ? new Date().toISOString().slice(0, 10) : 'all';
}

function pollIsOpen(poll) {
  if (!poll || poll.status !== 'active') return false;
  const now = nowIso();
  if (poll.starts_at && poll.starts_at > now) return false;
  if (poll.ends_at && poll.ends_at < now) return false;
  return true;
}

export function serializePoll(poll, userId = null) {
  const options = all(
    `SELECT o.id, o.label, o.contestant_id, c.slug AS contestant_slug, c.image_url AS contestant_image, c.status AS contestant_status
       FROM poll_options o
  LEFT JOIN contestants c ON c.id = o.contestant_id
      WHERE o.poll_id = ?
   ORDER BY o.sort_order ASC, o.label ASC`,
    [poll.id]
  );
  const counts = all('SELECT option_id, COUNT(*) AS c FROM votes WHERE poll_id = ? GROUP BY option_id', [poll.id]);
  const countMap = new Map(counts.map((r) => [r.option_id, Number(r.c)]));
  const totalVotes = counts.reduce((sum, r) => sum + Number(r.c), 0);

  const bucket = voteBucket(poll);
  const myVotes = userId
    ? all('SELECT option_id FROM votes WHERE poll_id = ? AND user_id = ? AND bucket = ?', [poll.id, userId, bucket]).map(
        (r) => r.option_id
      )
    : [];
  const participantCount = Number(
    get('SELECT COUNT(*) AS c FROM poll_participation WHERE poll_id = ?', [poll.id])?.c || 0
  );

  return {
    id: poll.id,
    title: poll.title,
    description: poll.description,
    status: poll.status,
    startsAt: poll.starts_at,
    endsAt: poll.ends_at,
    allowMultiple: Boolean(poll.allow_multiple),
    maxChoices: Number(poll.max_choices || 1),
    duplicateRule: poll.duplicate_rule,
    isFeatured: Boolean(poll.is_featured),
    isOpen: pollIsOpen(poll),
    totalVotes,
    participantCount,
    myVotes,
    hasVoted: myVotes.length > 0,
    options: options.map((o) => {
      const votes = countMap.get(o.id) || 0;
      return {
        id: o.id,
        label: o.label,
        contestantId: o.contestant_id,
        contestantSlug: o.contestant_slug,
        contestantImage: o.contestant_image,
        contestantStatus: o.contestant_status,
        votes,
        percentage: totalVotes > 0 ? Number(((votes / totalVotes) * 100).toFixed(1)) : 0,
      };
    }),
  };
}

router.get('/settings', (req, res) => {
  return res.json({ settings: publicSettings() });
});

router.get('/stats', (req, res) => {
  const count = (table, where = '') => Number(get(`SELECT COUNT(*) AS c FROM ${table} ${where}`)?.c || 0);
  return res.json({
    stats: {
      members: count('users'),
      contestants: count('contestants'),
      votes: count('votes'),
      polls: count('polls'),
      openPolls: count('polls', "WHERE status = 'active'"),
      announcements: count('announcements', 'WHERE is_published = 1'),
    },
  });
});

router.get('/home', (req, res) => {
  const settings = publicSettings();
  const banners = all('SELECT * FROM banners WHERE is_active = 1 ORDER BY sort_order ASC, created_at DESC LIMIT 5');
  const leaderboard = buildLeaderboard();
  const activePolls = all(
    "SELECT * FROM polls WHERE status = 'active' ORDER BY is_featured DESC, created_at DESC LIMIT 3"
  ).map((p) => serializePoll(p, req.user?.id || null));
  const announcements = all(
    'SELECT id,title,body,category,image_url,published_at,is_sample FROM announcements WHERE is_published = 1 ORDER BY published_at DESC LIMIT 3'
  );
  const tasks = all(
    "SELECT * FROM tasks WHERE status != 'completed' ORDER BY COALESCE(starts_at, created_at) ASC LIMIT 3"
  );
  const count = (table) => Number(get(`SELECT COUNT(*) AS c FROM ${table}`)?.c || 0);

  return res.json({
    settings,
    banners: banners.map((b) => ({
      id: b.id,
      title: b.title,
      subtitle: b.subtitle,
      imageUrl: b.image_url,
      ctaText: b.cta_text,
      ctaLink: b.cta_link,
    })),
    featuredContestants: leaderboard.rows.slice(0, 6),
    leaderboard: leaderboard.rows.slice(0, 5),
    totalVotes: leaderboard.totalVotes,
    activePolls,
    announcements: announcements.map((a) => ({
      id: a.id,
      title: a.title,
      body: a.body,
      category: a.category,
      imageUrl: a.image_url,
      publishedAt: a.published_at,
      isSample: Boolean(a.is_sample),
    })),
    tasks: tasks.map((t) => ({
      id: t.id,
      title: t.title,
      description: t.description,
      status: t.status,
      startsAt: t.starts_at,
      endsAt: t.ends_at,
      isSample: Boolean(t.is_sample),
    })),
    stats: {
      members: count('users'),
      contestants: count('contestants'),
      votes: count('votes'),
      openPolls: Number(get("SELECT COUNT(*) AS c FROM polls WHERE status = 'active'")?.c || 0),
    },
  });
});

/* -------------------------------- contestants ------------------------------- */

router.get('/contestants', (req, res) => {
  const status = ['active', 'eliminated', 'winner'].includes(req.query.status) ? req.query.status : null;
  const q = str(req.query.q, 60);
  const rows = all(
    `SELECT id,name,slug,image_url,bio,age,profession,team,status,is_sample,created_at
       FROM contestants
      WHERE (? IS NULL OR status = ?)
        AND (? IS NULL OR lower(name) LIKE '%' || lower(?) || '%' OR lower(COALESCE(profession,'')) LIKE '%' || lower(?) || '%')
   ORDER BY CASE status WHEN 'winner' THEN 0 WHEN 'active' THEN 1 ELSE 2 END, name ASC`,
    [status, status, q, q, q]
  );
  const totals = new Map(
    all(
      `SELECT po.contestant_id AS cid, COUNT(v.id) AS votes
         FROM poll_options po LEFT JOIN votes v ON v.option_id = po.id
        WHERE po.contestant_id IS NOT NULL
     GROUP BY po.contestant_id`
    ).map((r) => [r.cid, Number(r.votes)])
  );
  const leaderboard = buildLeaderboard();
  const rankMap = new Map(leaderboard.rows.map((r) => [r.id, r]));
  const totalVotes = leaderboard.totalVotes;

  return res.json({
    contestants: rows.map((c) => {
      const votes = totals.get(c.id) || 0;
      return {
        id: c.id,
        name: c.name,
        slug: c.slug,
        imageUrl: c.image_url,
        bio: c.bio,
        age: c.age,
        profession: c.profession,
        team: c.team,
        status: c.status,
        isSample: Boolean(c.is_sample),
        votes,
        rank: rankMap.get(c.id)?.rank ?? null,
        popularity: totalVotes > 0 ? Number(((votes / totalVotes) * 100).toFixed(1)) : 0,
      };
    }),
  });
});

router.get('/contestants/:slug', (req, res) => {
  const c = get('SELECT * FROM contestants WHERE slug = ? OR id = ?', [req.params.slug, req.params.slug]);
  if (!c) return errorResponse(res, 404, 'Contestant not found.');
  const leaderboard = buildLeaderboard();
  const entry = leaderboard.rows.find((r) => r.id === c.id);
  const polls = all(
    `SELECT DISTINCT p.id, p.title, p.status FROM votes v
       JOIN poll_options o ON o.id = v.option_id
       JOIN polls p ON p.id = v.poll_id
      WHERE o.contestant_id = ?
   ORDER BY p.created_at DESC LIMIT 10`,
    [c.id]
  );
  return res.json({
    contestant: {
      id: c.id,
      name: c.name,
      slug: c.slug,
      imageUrl: c.image_url,
      bio: c.bio,
      age: c.age,
      profession: c.profession,
      team: c.team,
      status: c.status,
      isSample: Boolean(c.is_sample),
      votes: entry?.votes || 0,
      rank: entry?.rank || null,
      popularity: entry?.popularity || 0,
      change: entry?.change ?? null,
    },
    polls,
  });
});

/* ----------------------------------- polls ---------------------------------- */

router.get('/polls', (req, res) => {
  const status = ['draft', 'active', 'closed'].includes(req.query.status) ? req.query.status : null;
  const rows = all(
    `SELECT * FROM polls
      WHERE (? IS NULL OR status = ?)
   ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'closed' THEN 1 ELSE 2 END, created_at DESC`,
    [status, status]
  ).filter((p) => p.status !== 'draft');
  return res.json({ polls: rows.map((p) => serializePoll(p, req.user?.id || null)) });
});

router.get('/polls/:id', (req, res) => {
  const poll = get('SELECT * FROM polls WHERE id = ?', [req.params.id]);
  if (!poll || poll.status === 'draft') return errorResponse(res, 404, 'Poll not found.');
  return res.json({ poll: serializePoll(poll, req.user?.id || null) });
});

router.post('/polls/:id/vote', requireAuth, limiter('vote', 30, 5 * 60 * 1000, (req) => req.user.id), (req, res) => {
  const settings = publicSettings();
  if (!settings.votingEnabled) return errorResponse(res, 403, 'Voting is currently paused by the site owner.');

  const poll = get('SELECT * FROM polls WHERE id = ?', [req.params.id]);
  if (!poll || poll.status === 'draft') return errorResponse(res, 404, 'Poll not found.');
  if (!pollIsOpen(poll)) return errorResponse(res, 409, 'This poll is closed. Results are final.');

  const raw = req.body?.optionIds ?? (req.body?.optionId ? [req.body.optionId] : []);
  const optionIds = [...new Set((Array.isArray(raw) ? raw : [raw]).map(String).filter(Boolean))];
  if (!optionIds.length) return errorResponse(res, 400, 'Choose an option before voting.');

  const pollOptions = all('SELECT id FROM poll_options WHERE poll_id = ?', [poll.id]).map((o) => o.id);
  if (optionIds.some((id) => !pollOptions.includes(id))) {
    return errorResponse(res, 400, 'One of the selected options does not belong to this poll.');
  }
  const maxChoices = poll.allow_multiple ? Math.max(1, Number(poll.max_choices || 1)) : 1;
  if (optionIds.length > maxChoices) {
    return errorResponse(res, 400, `This poll allows at most ${maxChoices} choice${maxChoices === 1 ? '' : 's'}.`);
  }

  const bucket = voteBucket(poll);
  const existing = get('SELECT 1 AS x FROM poll_participation WHERE poll_id = ? AND user_id = ? AND bucket = ?', [
    poll.id,
    req.user.id,
    bucket,
  ]);
  if (existing) {
    return errorResponse(
      res,
      409,
      poll.duplicate_rule === 'once_per_user_per_day'
        ? 'You have already voted in this poll today. Come back tomorrow.'
        : 'You have already voted in this poll.',
      { alreadyVoted: true }
    );
  }

  try {
    transaction(() => {
      run('INSERT INTO poll_participation (poll_id,user_id,bucket,created_at) VALUES (?,?,?,?)', [
        poll.id,
        req.user.id,
        bucket,
        nowIso(),
      ]);
      const ipHash = hashIp(req);
      for (const optionId of optionIds) {
        run('INSERT INTO votes (id,poll_id,option_id,user_id,bucket,ip_hash,created_at) VALUES (?,?,?,?,?,?,?)', [
          newId(),
          poll.id,
          optionId,
          req.user.id,
          bucket,
          ipHash,
          nowIso(),
        ]);
      }
    });
  } catch (err) {
    return errorResponse(res, 409, 'Your vote could not be recorded because a ballot already exists for this poll.');
  }

  audit(req, 'poll.vote', 'poll', poll.id, { optionIds });
  const fresh = get('SELECT * FROM polls WHERE id = ?', [poll.id]);
  return res.status(201).json({ poll: serializePoll(fresh, req.user.id), message: 'Vote recorded.' });
});

/* -------------------------------- leaderboard ------------------------------- */

router.get('/leaderboard', (req, res) => {
  const pollId = req.query.pollId ? String(req.query.pollId) : null;
  const status = ['active', 'eliminated', 'winner'].includes(req.query.status) ? req.query.status : null;
  if (pollId) {
    const poll = get('SELECT id FROM polls WHERE id = ?', [pollId]);
    if (!poll) return errorResponse(res, 404, 'Poll not found.');
  }
  const { rows, totalVotes } = buildLeaderboard({ pollId, status });
  return res.json({ leaderboard: rows, totalVotes, pollId, scope: pollId ? 'poll' : 'overall' });
});

/* ----------------------------------- tasks ---------------------------------- */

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
      createdAt: t.created_at,
    })),
  });
});

/* ----------------------------------- news ----------------------------------- */

router.get('/news', (req, res) => {
  const category = str(req.query.category, 40);
  const rows = all(
    `SELECT id,title,body,category,image_url,published_at,is_sample,created_at
       FROM announcements
      WHERE is_published = 1 AND (? IS NULL OR category = ?)
   ORDER BY published_at DESC LIMIT 60`,
    [category, category]
  );
  const categories = all('SELECT DISTINCT category FROM announcements WHERE is_published = 1 ORDER BY category').map(
    (r) => r.category
  );
  return res.json({
    news: rows.map((a) => ({
      id: a.id,
      title: a.title,
      body: a.body,
      category: a.category,
      imageUrl: a.image_url,
      publishedAt: a.published_at,
      isSample: Boolean(a.is_sample),
    })),
    categories,
  });
});

/* ---------------------------------- videos ---------------------------------- */

export function serializeVideo(row) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    provider: row.provider,
    embedUrl: row.embed_url,
    watchUrl:
      row.provider === 'youtube'
        ? `https://www.youtube.com/watch?v=${row.video_key}`
        : row.provider === 'dailymotion'
          ? `https://www.dailymotion.com/video/${row.video_key}`
          : `https://vimeo.com/${row.video_key}`,
    thumbnailUrl: row.thumbnail_url,
    category: row.category,
    isLive: Boolean(row.is_live),
    sortOrder: Number(row.sort_order || 0),
    addedAt: row.created_at,
  };
}

router.get('/videos', (req, res) => {
  const category = str(req.query.category, 40);
  const rows = all(
    `SELECT * FROM videos
      WHERE is_published = 1 AND (? IS NULL OR category = ?)
   ORDER BY is_live DESC, sort_order ASC, created_at DESC LIMIT 60`,
    [category, category]
  );
  const categories = all('SELECT DISTINCT category FROM videos WHERE is_published = 1 ORDER BY category').map(
    (r) => r.category
  );
  const liveRow = rows.find((r) => r.is_live) || null;
  return res.json({
    videos: rows.map(serializeVideo),
    categories,
    liveVideoId: liveRow ? liveRow.id : null,
  });
});

/* ------------------------------- notifications ------------------------------ */

router.get('/notifications', requireAuth, (req, res) => {
  const rows = all(
    `SELECT id,user_id,type,title,body,link,read_at,created_at
       FROM notifications
      WHERE user_id = ? OR user_id IS NULL
   ORDER BY created_at DESC LIMIT 100`,
    [req.user.id]
  );
  return res.json({
    notifications: rows.map((n) => ({
      id: n.id,
      type: n.type,
      title: n.title,
      body: n.body,
      link: n.link,
      readAt: n.read_at,
      createdAt: n.created_at,
      isBroadcast: n.user_id === null,
    })),
    unread: rows.filter((n) => !n.read_at).length,
  });
});

router.post('/notifications/:id/read', requireAuth, (req, res) => {
  const row = get('SELECT * FROM notifications WHERE id = ?', [req.params.id]);
  if (!row) return errorResponse(res, 404, 'Notification not found.');
  if (row.user_id && row.user_id !== req.user.id) {
    return errorResponse(res, 403, 'This notification belongs to another account.');
  }
  if (row.user_id === null) {
    // Broadcast rows are shared, so mark a personal copy as read instead of mutating shared data.
    run('UPDATE notifications SET read_at = ? WHERE id = ? AND user_id IS NULL AND read_at IS NULL', [
      nowIso(),
      row.id,
    ]);
  } else {
    run('UPDATE notifications SET read_at = ? WHERE id = ?', [nowIso(), row.id]);
  }
  return res.json({ ok: true });
});

router.post('/notifications/read-all', requireAuth, (req, res) => {
  run('UPDATE notifications SET read_at = ? WHERE (user_id = ? OR user_id IS NULL) AND read_at IS NULL', [
    nowIso(),
    req.user.id,
  ]);
  return res.json({ ok: true });
});

/* ---------------------------------- assets ---------------------------------- */

router.get('/assets/:id', (req, res) => {
  const asset = get('SELECT mime, data FROM assets WHERE id = ?', [req.params.id]);
  if (!asset) return errorResponse(res, 404, 'Asset not found.');
  const buffer = Buffer.from(asset.data);
  res.set('Content-Type', asset.mime);
  res.set('Cache-Control', 'public, max-age=31536000, immutable');
  return res.send(buffer);
});

export default router;
