/**
 * Off-season snapshot restore.
 *
 * AppJet's Free plan has no persistent disk, so a new container starts with an empty
 * SQLite file. `server/seed-snapshot.json` holds the owner's real content (owner
 * account, contestants, polls + recorded votes, announcements, tasks, the 24x7 video
 * room, banners and site settings). On a genuinely fresh database it is imported
 * before the sample seed runs, so deployments never fall back to placeholder data.
 *
 * The import only runs when the database has no users and no settings at all, and
 * only for the app's real data directory (test scripts point DATA_DIR at a temp dir,
 * so they keep seeing a clean database). Nothing here reads from the network.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SNAPSHOT_FILE = path.join(HERE, 'seed-snapshot.json');

const COLUMNS = {
  users: ['id', 'email', 'username', 'password_hash', 'provider', 'avatar_url', 'is_blocked', 'failed_attempts', 'locked_until', 'last_login_at', 'created_at'],
  profiles: ['user_id', 'display_name', 'bio', 'favorite_contestant_id', 'updated_at'],
  admin_roles: ['id', 'user_id', 'role', 'granted_by', 'created_at'],
  contestants: ['id', 'name', 'slug', 'image_url', 'bio', 'age', 'profession', 'team', 'status', 'is_sample', 'created_at', 'updated_at'],
  polls: ['id', 'title', 'description', 'status', 'starts_at', 'ends_at', 'allow_multiple', 'max_choices', 'duplicate_rule', 'is_featured', 'created_by', 'created_at', 'updated_at'],
  poll_options: ['id', 'poll_id', 'contestant_id', 'label', 'sort_order', 'created_at'],
  votes: ['id', 'poll_id', 'option_id', 'user_id', 'bucket', 'ip_hash', 'created_at'],
  announcements: ['id', 'title', 'body', 'category', 'image_url', 'is_published', 'is_sample', 'published_at', 'created_by', 'created_at', 'updated_at'],
  tasks: ['id', 'title', 'description', 'status', 'starts_at', 'ends_at', 'is_sample', 'created_by', 'created_at', 'updated_at'],
  videos: ['id', 'title', 'description', 'provider', 'video_key', 'embed_url', 'thumbnail_url', 'category', 'is_live', 'is_published', 'sort_order', 'created_by', 'created_at', 'updated_at'],
  banners: ['id', 'title', 'subtitle', 'image_url', 'cta_text', 'cta_link', 'is_active', 'sort_order', 'created_at', 'updated_at'],
  site_settings: ['key', 'value', 'updated_at'],
};

// Parents first so foreign keys (PRAGMA foreign_keys = ON) are satisfied.
const ORDER = [
  'users',
  'profiles',
  'admin_roles',
  'contestants',
  'polls',
  'poll_options',
  'votes',
  'announcements',
  'tasks',
  'videos',
  'banners',
  'site_settings',
];

export function importSnapshotIfFresh({ get, run }) {
  if (!fs.existsSync(SNAPSHOT_FILE)) return { imported: false, reason: 'no-snapshot' };

  const settingsCount = Number(get('SELECT COUNT(*) AS c FROM site_settings')?.c || 0);
  const userCount = Number(get('SELECT COUNT(*) AS c FROM users')?.c || 0);
  if (settingsCount > 0 || userCount > 0) return { imported: false, reason: 'database-not-empty' };

  let snapshot;
  try {
    snapshot = JSON.parse(fs.readFileSync(SNAPSHOT_FILE, 'utf8'));
  } catch (err) {
    console.error('[bb20] snapshot read failed:', err.message);
    return { imported: false, reason: 'read-failed' };
  }

  const inserted = {};
  const now = new Date().toISOString();
  const timestampColumns = new Set(['created_at', 'updated_at']);
  try {
    run('BEGIN');
    for (const table of ORDER) {
      const rows = Array.isArray(snapshot[table]) ? snapshot[table] : [];
      const columns = COLUMNS[table];
      if (!rows.length) continue;
      // Only write the columns the snapshot actually carries, plus the required
      // timestamp columns (defaulted below). Leaving a column out lets the schema's
      // own DEFAULT apply (e.g. votes.bucket), instead of sending an explicit NULL
      // that trips a NOT NULL constraint.
      const present = new Set();
      for (const row of rows) {
        for (const col of columns) {
          if (row[col] !== undefined && row[col] !== null) present.add(col);
        }
      }
      const activeCols = columns.filter((col) => present.has(col) || timestampColumns.has(col));
      const placeholders = activeCols.map(() => '?').join(',');
      // A real INSERT (not OR IGNORE) so a missing required column or constraint
      // violation fails loudly instead of dropping rows silently.
      const sql = `INSERT INTO ${table} (${activeCols.join(',')}) VALUES (${placeholders})`;
      let count = 0;
      for (const row of rows) {
        const values = activeCols.map((col) => {
          const value = row[col];
          if (value === undefined || value === null) {
            // Snapshot rows only carry their meaningful fields; required timestamp
            // columns (e.g. site_settings.updated_at) default to the restore time.
            if (timestampColumns.has(col)) return now;
            return null;
          }
          return value;
        });
        run(sql, values);
        count += 1;
      }
      inserted[table] = count;
    }
    run('COMMIT');
  } catch (err) {
    try {
      run('ROLLBACK');
    } catch {
      /* ignore rollback failure */
    }
    console.error('[bb20] snapshot import failed:', err.message);
    return { imported: false, reason: 'import-failed' };
  }

  console.log('[bb20] restored off-season snapshot:', JSON.stringify(inserted));
  return { imported: true, inserted };
}
