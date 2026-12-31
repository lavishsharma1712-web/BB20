/**
 * BB20 data layer.
 *
 * Uses an embedded SQLite database (compiled to WebAssembly via sql.js) so the app
 * runs with zero external services and no native build tooling. All access is
 * server-side only; the browser never talks to the database.
 *
 * Tables mirror the PostgreSQL/Supabase schema in supabase/schema.sql.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import initSqlJs from 'sql.js';
import { importSnapshotIfFresh } from './snapshot.js';

const require = createRequire(import.meta.url);
const DEFAULT_DATA_DIR = path.join(process.cwd(), 'data');
const DATA_DIR = process.env.DATA_DIR || DEFAULT_DATA_DIR;
const DB_FILE = path.join(DATA_DIR, 'bb20.sqlite');

/** @type {any} */
let db = null;
let saveTimer = null;
let dirty = false;

const SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT,
  provider TEXT NOT NULL DEFAULT 'password',
  avatar_url TEXT,
  is_blocked INTEGER NOT NULL DEFAULT 0,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  last_login_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

CREATE TABLE IF NOT EXISTS profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  display_name TEXT,
  bio TEXT,
  favorite_contestant_id TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  user_agent TEXT,
  ip TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS password_resets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL,
  issued_by TEXT NOT NULL DEFAULT 'self'
);
CREATE INDEX IF NOT EXISTS idx_resets_user ON password_resets(user_id);

CREATE TABLE IF NOT EXISTS contestants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  image_url TEXT,
  bio TEXT,
  age INTEGER,
  profession TEXT,
  team TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','eliminated','winner')),
  is_sample INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_contestants_status ON contestants(status);

CREATE TABLE IF NOT EXISTS polls (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','closed')),
  starts_at TEXT,
  ends_at TEXT,
  allow_multiple INTEGER NOT NULL DEFAULT 0,
  max_choices INTEGER NOT NULL DEFAULT 1,
  duplicate_rule TEXT NOT NULL DEFAULT 'once_per_user'
    CHECK (duplicate_rule IN ('once_per_user','once_per_user_per_day')),
  is_featured INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_polls_status ON polls(status);

CREATE TABLE IF NOT EXISTS poll_options (
  id TEXT PRIMARY KEY,
  poll_id TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
  contestant_id TEXT REFERENCES contestants(id) ON DELETE SET NULL,
  label TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_options_poll ON poll_options(poll_id);

CREATE TABLE IF NOT EXISTS votes (
  id TEXT PRIMARY KEY,
  poll_id TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
  option_id TEXT NOT NULL REFERENCES poll_options(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bucket TEXT NOT NULL DEFAULT 'all',
  ip_hash TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_votes_poll ON votes(poll_id);
CREATE INDEX IF NOT EXISTS idx_votes_option ON votes(option_id);
CREATE INDEX IF NOT EXISTS idx_votes_user ON votes(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_votes_unique ON votes(poll_id, user_id, option_id, bucket);

-- One row per ballot: the database itself rejects a duplicate submission.
CREATE TABLE IF NOT EXISTS poll_participation (
  poll_id TEXT NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bucket TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (poll_id, user_id, bucket)
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'upcoming' CHECK (status IN ('upcoming','active','completed')),
  starts_at TEXT,
  ends_at TEXT,
  is_sample INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS announcements (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT,
  category TEXT NOT NULL DEFAULT 'Update',
  image_url TEXT,
  is_published INTEGER NOT NULL DEFAULT 1,
  is_sample INTEGER NOT NULL DEFAULT 1,
  published_at TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_announcements_published ON announcements(is_published, published_at);

-- Owner-curated video embeds (VIDEOS / 24x7). Only provider + video key are stored;
-- embed_url is derived server-side so the row can never hold arbitrary markup.
CREATE TABLE IF NOT EXISTS videos (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  provider TEXT NOT NULL,
  video_key TEXT NOT NULL,
  embed_url TEXT NOT NULL,
  thumbnail_url TEXT,
  category TEXT NOT NULL DEFAULT 'Highlights',
  is_live INTEGER NOT NULL DEFAULT 0,
  is_published INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_videos_published ON videos(is_published, sort_order);
CREATE UNIQUE INDEX IF NOT EXISTS idx_videos_unique_key ON videos(provider, video_key);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'general',
  title TEXT NOT NULL,
  body TEXT,
  link TEXT,
  read_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at);

CREATE TABLE IF NOT EXISTS admin_roles (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner','admin','moderator','editor')),
  granted_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_id TEXT,
  actor_email TEXT,
  action TEXT NOT NULL,
  entity TEXT,
  entity_id TEXT,
  meta TEXT,
  ip TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);

CREATE TABLE IF NOT EXISTS site_settings (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS banners (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  subtitle TEXT,
  image_url TEXT,
  cta_text TEXT,
  cta_link TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  data BLOB NOT NULL,
  uploaded_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ranking_snapshots (
  id TEXT PRIMARY KEY,
  contestant_id TEXT NOT NULL REFERENCES contestants(id) ON DELETE CASCADE,
  rank INTEGER NOT NULL,
  votes INTEGER NOT NULL,
  captured_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_snapshots_contestant ON ranking_snapshots(contestant_id, captured_at);
`;

export const nowIso = () => new Date().toISOString();
export const newId = () => crypto.randomUUID();

export function all(sql, params = []) {
  const stmt = db.prepare(sql);
  try {
    if (params.length) stmt.bind(params);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    return rows;
  } finally {
    stmt.free();
  }
}

export function get(sql, params = []) {
  return all(sql, params)[0] || null;
}

export function run(sql, params = []) {
  db.run(sql, params);
  markDirty();
  return { changes: db.getRowsModified() };
}

export function transaction(fn) {
  db.run('BEGIN');
  try {
    const result = fn();
    db.run('COMMIT');
    markDirty();
    return result;
  } catch (err) {
    try {
      db.run('ROLLBACK');
    } catch {
      /* ignore rollback failure */
    }
    throw err;
  }
}

function markDirty() {
  dirty = true;
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    persist();
  }, 150);
  if (typeof saveTimer.unref === 'function') saveTimer.unref();
}

export function persist() {
  if (!dirty || !db) return;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const data = Buffer.from(db.export());
    const tmp = `${DB_FILE}.tmp`;
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, DB_FILE);
    dirty = false;
  } catch (err) {
    console.error('[bb20] failed to persist database:', err.message);
  }
}

export function dbInfo() {
  const durable = Boolean(process.env.DATA_DIR);
  return {
    engine: 'sqlite (embedded, sql.js/wasm)',
    file: DB_FILE,
    durableAcrossRedeploys: durable,
  };
}

export async function initDb() {
  if (db) return db;
  const SQL = await initSqlJs({
    locateFile: (file) => path.join(path.dirname(require.resolve('sql.js')), file),
  });

  let buffer = null;
  try {
    if (fs.existsSync(DB_FILE)) buffer = fs.readFileSync(DB_FILE);
  } catch {
    buffer = null;
  }

  db = buffer && buffer.length ? new SQL.Database(buffer) : new SQL.Database();
  db.run(SCHEMA);

  // Migration: the first videos table restricted providers with a CHECK constraint.
  // Direct video files and the newer sites (Facebook, Instagram, X, Twitch, Streamable)
  // need the wider list, so rebuild that table without the constraint, keeping every row.
  const videosTable = get("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'videos'");
  if (videosTable && /CHECK\s*\(\s*provider IN/i.test(videosTable.sql || '')) {
    run(`CREATE TABLE videos_rebuild (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT,
      provider TEXT NOT NULL,
      video_key TEXT NOT NULL,
      embed_url TEXT NOT NULL,
      thumbnail_url TEXT,
      category TEXT NOT NULL DEFAULT 'Highlights',
      is_live INTEGER NOT NULL DEFAULT 0,
      is_published INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`);
    run(`INSERT INTO videos_rebuild
           (id,title,description,provider,video_key,embed_url,thumbnail_url,category,is_live,is_published,sort_order,created_by,created_at,updated_at)
         SELECT id,title,description,provider,video_key,embed_url,thumbnail_url,category,is_live,is_published,sort_order,created_by,created_at,updated_at
         FROM videos`);
    run('DROP TABLE videos');
    run('ALTER TABLE videos_rebuild RENAME TO videos');
    run('CREATE INDEX IF NOT EXISTS idx_videos_published ON videos(is_published, sort_order)');
    run('CREATE UNIQUE INDEX IF NOT EXISTS idx_videos_unique_key ON videos(provider, video_key)');
  }
  // Restore the owner's real off-season content into a brand-new database (the Free
  // hosting plan resets the container, so without this a deploy falls back to sample
  // data). Only the app's own data directory uses the snapshot; test scripts point
  // DATA_DIR at temp folders and keep starting from a clean database.
  const usesDefaultDataDir = !process.env.DATA_DIR || path.resolve(process.env.DATA_DIR) === path.resolve(DEFAULT_DATA_DIR);
  if (usesDefaultDataDir) importSnapshotIfFresh({ get, run });
  persistNow();
  await seed();
  return db;
}

function persistNow() {
  dirty = true;
  persist();
}

/** Idempotent seed: real, clearly-labelled sample content so the site is never empty. */
async function seed() {
  const ts = nowIso();
  const settingCount = get('SELECT COUNT(*) AS c FROM site_settings');
  if (!settingCount || Number(settingCount.c) === 0) {
    const defaults = {
      site_title: 'BB20',
      site_tagline: 'The Bigg Boss 20 fan arena',
      hero_title: 'Bigg Boss 20 — Fan Arena',
      hero_subtitle:
        'Vote for your favourite contestant, track live rankings and follow every task. A community built by fans, for fans.',
      countdown_label: 'Finale countdown',
      // Season timer is pinned to the finale: 20 December 2026, 9:00 PM IST.
      countdown_target: '2026-12-20T15:30:00.000Z',
      maintenance_mode: '0',
      maintenance_message: 'BB20 is getting a glamorous upgrade. Back shortly.',
      voting_enabled: '1',
      registration_enabled: '1',
      sample_notice:
        'Sample data notice: tasks and news marked "Sample" are placeholders created by the site owner, not broadcaster announcements.',
    };
    for (const [key, value] of Object.entries(defaults)) {
      run('INSERT INTO site_settings (key, value, updated_at) VALUES (?,?,?)', [key, value, ts]);
    }
  }

  // Season 20 roster supplied by the site owner: 7 house members (Top 7) and 11 evicted
  // contestants. Bump ROSTER_VERSION whenever the roster changes so existing databases are
  // reconciled too: old placeholder rows (is_sample = 1) and the auto-created poll are removed,
  // then the roster is inserted. Rows an admin adds or edits (is_sample = 0) are never deleted.
  const ROSTER_VERSION = 'season20-roster-2026-12-11';
  const roster = [
    ['Qazi Touqeer', 'qazi-touqeer', 'active', 'Ghar mein maujood — Top 7.'],
    ['ScoutOP (Tanmay Singh)', 'scoutop-tanmay-singh', 'active', 'Ghar mein maujood — Top 7.'],
    ['Kushal Tanwar (Gullu)', 'kushal-tanwar-gullu', 'active', 'Ghar mein maujood — Top 7.'],
    ['Yung DSA (Harsh Vijay Machare)', 'yung-dsa-harsh-vijay-machare', 'active', 'Ghar mein maujood — Top 7.'],
    ['Amrapali Dubey', 'amrapali-dubey', 'active', 'Ghar mein maujood — Top 7.'],
    ['Arishfa Khan', 'arishfa-khan', 'active', 'Ghar mein maujood — Top 7.'],
    ['Kanika Mann', 'kanika-mann', 'active', 'Ghar mein maujood — Top 7.'],
    ['Uditi Singh', 'uditi-singh', 'eliminated', 'Bahar ho chuke — evicted from the house.'],
    ['Mahhi Vij', 'mahhi-vij', 'eliminated', 'Bahar ho chuke — evicted from the house.'],
    ['Love Gill', 'love-gill', 'eliminated', 'Bahar ho chuke — evicted from the house.'],
    ['Manish Goel', 'manish-goel', 'eliminated', 'Bahar ho chuke — evicted from the house.'],
    ['Aasif Khan', 'aasif-khan', 'eliminated', 'Bahar ho chuke — evicted from the house.'],
    ['MC Mary Kom', 'mc-mary-kom', 'eliminated', 'Bahar ho chuke — evicted from the house.'],
    ['Aman Gandhi', 'aman-gandhi', 'eliminated', 'Bahar ho chuke — evicted from the house.'],
    ['Nakul Dhull', 'nakul-dhull', 'eliminated', 'Bahar ho chuke — evicted from the house.'],
    ['Rhiti Tiwari', 'rhiti-tiwari', 'eliminated', 'Bahar ho chuke — evicted from the house.'],
    ['Isha Rikhi', 'isha-rikhi', 'eliminated', 'Bahar ho chuke — evicted from the house.'],
    ['Rohed Khan', 'rohed-khan', 'eliminated', 'Bahar ho chuke — evicted from the house.'],
  ];

  const rosterRow = get("SELECT value FROM site_settings WHERE key = 'contestant_roster_version'");
  const rosterVersion = rosterRow ? rosterRow.value : '';
  if (rosterVersion !== ROSTER_VERSION) {
    run('DELETE FROM contestants WHERE is_sample = 1');
    // Only the auto-created poll (created_by IS NULL) is rebuilt; admin-created polls keep their
    // options and votes. Deleting it cascades to its options, votes and participation rows.
    run('DELETE FROM polls WHERE created_by IS NULL');
    for (const [name, slug, status, bio] of roster) {
      run(
        `INSERT INTO contestants (id,name,slug,image_url,bio,age,profession,team,status,is_sample,created_at,updated_at)
         VALUES (?,?,?,NULL,?,NULL,NULL,NULL,?,0,?,?)
         ON CONFLICT(slug) DO UPDATE SET name = excluded.name, status = excluded.status, updated_at = excluded.updated_at`,
        [newId(), name, slug, bio, status, ts, ts]
      );
    }
    setSetting('contestant_roster_version', ROSTER_VERSION);
  }
  // Only prune options that point at a contestant which no longer exists. Label-only options
  // (contestant_id IS NULL) are the normal case for fan polls and must never be deleted here —
  // doing so wiped every option of every poll on each restart and left polls unvotable.
  run(
    `DELETE FROM votes WHERE option_id IN (
       SELECT id FROM poll_options
        WHERE contestant_id IS NOT NULL
          AND contestant_id NOT IN (SELECT id FROM contestants))`
  );
  run(
    `DELETE FROM poll_options
      WHERE contestant_id IS NOT NULL
        AND contestant_id NOT IN (SELECT id FROM contestants)`
  );

  const pCount = get('SELECT COUNT(*) AS c FROM polls');
  // Only house members can be voted for, so evicted contestants never appear as poll options.
  const realContestants = all("SELECT id, name FROM contestants WHERE status = 'active' ORDER BY created_at ASC");
  if (pCount && Number(pCount.c) === 0 && realContestants.length > 0) {
    const pollId = newId();
    const startsAt = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    const endsAt = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
    run(
      `INSERT INTO polls (id,title,description,status,starts_at,ends_at,allow_multiple,max_choices,duplicate_rule,is_featured,created_by,created_at,updated_at)
       VALUES (?,?,?,?,?,?,0,1,'once_per_user_per_day',1,NULL,?,?)`,
      [
        pollId,
        'Who is your favourite contestant this week?',
        'Sample poll created by the site owner. One vote per account per day. Results are real recorded votes.',
        'active',
        startsAt,
        endsAt,
        ts,
        ts,
      ]
    );
    realContestants.forEach((c, i) => {
      run(
        'INSERT INTO poll_options (id,poll_id,contestant_id,label,sort_order,created_at) VALUES (?,?,?,?,?,?)',
        [newId(), pollId, c.id, c.name, i, ts]
      );
    });
  }

  const tCount = get('SELECT COUNT(*) AS c FROM tasks');
  if (tCount && Number(tCount.c) === 0) {
    const tasks = [
      ['Sample task: House Captain face-off', 'Placeholder task description. Admins can replace this with the real weekly task and dates.', 'active', -1, 3],
      ['Sample task: Kitchen duty challenge', 'Placeholder task description. Scheduled sample challenge for the coming week.', 'upcoming', 2, 4],
      ['Sample task: Confession room special', 'Placeholder task description. A sample completed task entry.', 'completed', -9, -6],
    ];
    for (const [title, description, status, startOffset, endOffset] of tasks) {
      run(
        `INSERT INTO tasks (id,title,description,status,starts_at,ends_at,is_sample,created_by,created_at,updated_at)
         VALUES (?,?,?,?,?,?,1,NULL,?,?)`,
        [
          newId(),
          title,
          description,
          status,
          new Date(Date.now() + startOffset * 86400000).toISOString(),
          new Date(Date.now() + endOffset * 86400000).toISOString(),
          ts,
          ts,
        ]
      );
    }
  }

  const aCount = get('SELECT COUNT(*) AS c FROM announcements');
  if (aCount && Number(aCount.c) === 0) {
    const news = [
      ['Welcome to the BB20 fan arena', 'This is a sample announcement. Replace it from the admin dashboard with real community updates. Fan-run and built for voting.', 'Announcement'],
      ['How voting works', 'Every poll is stored in the database and validated on the server. One ballot per account per poll (or per day, depending on the poll rules). No fake votes are ever generated.', 'Guide'],
      ['Sample weekly recap', 'A placeholder recap card so the news feed layout is visible. Admins can publish, edit and unpublish news at any time.', 'Recap'],
    ];
    for (const [title, body, category] of news) {
      run(
        `INSERT INTO announcements (id,title,body,category,image_url,is_published,is_sample,published_at,created_by,created_at,updated_at)
         VALUES (?,?,?,?,NULL,1,1,?,NULL,?,?)`,
        [newId(), title, body, category, ts, ts, ts],
      );
    }
  }

  const bCount = get('SELECT COUNT(*) AS c FROM banners');
  if (bCount && Number(bCount.c) === 0) {
    run(
      `INSERT INTO banners (id,title,subtitle,image_url,cta_text,cta_link,is_active,sort_order,created_at,updated_at)
       VALUES (?,?,?,NULL,?,?,1,0,?,?)`,
      [
        newId(),
        'Vote. Rank. Repeat.',
        'Fan-powered rankings updated with every verified vote.',
        'Start voting',
        '/polls',
        ts,
        ts,
      ]
    );
  }

  // Bootstrap the first owner from environment variables (never from client code).
  const adminEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD || '';
  if (adminEmail && adminPassword) {
    const existing = get('SELECT id FROM users WHERE email = ?', [adminEmail]);
    const { hashPassword } = await import('./auth.js');
    if (!existing) {
      const userId = newId();
      run(
        `INSERT INTO users (id,email,username,password_hash,provider,created_at) VALUES (?,?,?,?,'password',?)`,
        [userId, adminEmail, adminEmail.split('@')[0].slice(0, 20), hashPassword(adminPassword), ts]
      );
      run('INSERT INTO profiles (user_id,display_name,updated_at) VALUES (?,?,?)', [userId, 'Site Owner', ts]);
      run('INSERT INTO admin_roles (id,user_id,role,granted_by,created_at) VALUES (?,?,?,?,?)', [
        newId(),
        userId,
        'owner',
        'bootstrap',
        ts,
      ]);
    } else {
      const role = get('SELECT role FROM admin_roles WHERE user_id = ?', [existing.id]);
      if (!role) {
        run('INSERT INTO admin_roles (id,user_id,role,granted_by,created_at) VALUES (?,?,?,?,?)', [
          newId(),
          existing.id,
          'owner',
          'bootstrap',
          ts,
        ]);
      }
    }
  }

  persistNow();
}

export function setting(key, fallback = null) {
  const row = get('SELECT value FROM site_settings WHERE key = ?', [key]);
  return row ? row.value : fallback;
}

export function setSetting(key, value) {
  const ts = nowIso();
  run(
    `INSERT INTO site_settings (key,value,updated_at) VALUES (?,?,?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [key, value == null ? '' : String(value), ts]
  );
}

export function publicSettings() {
  const rows = all('SELECT key, value FROM site_settings');
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return {
    siteTitle: map.site_title || 'BB20',
    siteTagline: map.site_tagline || '',
    heroTitle: map.hero_title || 'BB20',
    heroSubtitle: map.hero_subtitle || '',
    countdownLabel: map.countdown_label || 'Countdown',
    countdownTarget: map.countdown_target || null,
    maintenanceMode: map.maintenance_mode === '1',
    maintenanceMessage: map.maintenance_message || '',
    votingEnabled: map.voting_enabled !== '0',
    registrationEnabled: map.registration_enabled !== '0',
    sampleNotice: map.sample_notice || '',
  };
}

export { DB_FILE };
