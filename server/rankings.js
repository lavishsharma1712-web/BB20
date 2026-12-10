/**
 * Ranking helpers: live leaderboard, popularity percentages and rank history.
 */
import { all, get, newId, nowIso } from '../db.js';

export function contestantVoteTotals(pollId = null) {
  const rows = all(
    `SELECT c.id AS contestant_id, COUNT(v.id) AS votes
       FROM contestants c
  LEFT JOIN poll_options po ON po.contestant_id = c.id
  LEFT JOIN votes v ON v.option_id = po.id AND (? IS NULL OR v.poll_id = ?)
   GROUP BY c.id`,
    [pollId, pollId]
  );
  const map = new Map();
  for (const row of rows) map.set(row.contestant_id, Number(row.votes || 0));
  return map;
}

export function buildLeaderboard({ pollId = null, status = null } = {}) {
  const contestants = all(
    `SELECT id, name, slug, image_url, status, team, is_sample, created_at
       FROM contestants
      WHERE (? IS NULL OR status = ?)
   ORDER BY name ASC`,
    [status, status]
  );

  const totals = contestantVoteTotals(pollId);
  const totalVotes = [...totals.values()].reduce((sum, n) => sum + n, 0);
  const cutoff = new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString();

  const rows = contestants.map((c) => {
    const votes = totals.get(c.id) || 0;
    const snapshot = get(
      'SELECT rank FROM ranking_snapshots WHERE contestant_id = ? AND captured_at <= ? ORDER BY captured_at DESC LIMIT 1',
      [c.id, cutoff]
    );
    return {
      id: c.id,
      name: c.name,
      slug: c.slug,
      imageUrl: c.image_url,
      status: c.status,
      team: c.team,
      isSample: Boolean(c.is_sample),
      votes,
      popularity: totalVotes > 0 ? Number(((votes / totalVotes) * 100).toFixed(2)) : 0,
      previousRank: snapshot ? Number(snapshot.rank) : null,
    };
  });

  rows.sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name));
  let currentRank = 0;
  let lastVotes = null;
  rows.forEach((row, index) => {
    if (row.votes !== lastVotes) {
      currentRank = index + 1;
      lastVotes = row.votes;
    }
    row.rank = currentRank;
    row.change = row.previousRank === null ? null : row.previousRank - currentRank;
  });

  return { rows, totalVotes, pollId };
}

export function captureRankingSnapshot(pollId = null) {
  const { rows } = buildLeaderboard({ pollId });
  const ts = nowIso();
  for (const row of rows) {
    const last = get(
      'SELECT rank FROM ranking_snapshots WHERE contestant_id = ? ORDER BY captured_at DESC LIMIT 1',
      [row.id]
    );
    if (last && Number(last.rank) === row.rank) continue;
    all('SELECT 1');
    const { run } = requireDb();
    run('INSERT INTO ranking_snapshots (id,contestant_id,rank,votes,captured_at) VALUES (?,?,?,?,?)', [
      newId(),
      row.id,
      row.rank,
      row.votes,
      ts,
    ]);
  }
  return rows.length;
}

// Small indirection so this module can stay import-cycle free.
function requireDb() {
  // eslint-disable-next-line global-require
  return dbModule;
}

import * as dbModule from '../db.js';
