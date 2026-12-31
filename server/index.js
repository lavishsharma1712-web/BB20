import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { initDb, publicSettings, dbInfo, persist } from './db.js';
import { sessionMiddleware, limiter } from './auth.js';
import { ipOf } from './util.js';
import authRoutes from './routes/auth.js';
import publicRoutes from './routes/public.js';
import adminRoutes from './routes/admin.js';
import { captureRankingSnapshot } from './rankings.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const PORT = Number(process.env.PORT || 3000);

export function createApp() {
  const app = express();
  app.set('trust proxy', true);
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Frame-Options', 'SAMEORIGIN');
    res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.set('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
    res.set(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "img-src 'self' data: https:",
        "style-src 'self' 'unsafe-inline'",
        "script-src 'self'",
        "font-src 'self' data:",
        "connect-src 'self'",
        // The VIDEOS / 24x7 room plays provider players inside our own page, so the
        // players we deliberately allow must be listed or default-src 'self' blocks
        // every one of them (the frame fails and the visitor sees an empty box).
        [
          'frame-src',
          "'self'",
          'https://www.youtube.com',
          'https://youtube.com',
          'https://www.youtube-nocookie.com',
          'https://www.dailymotion.com',
          'https://geo.dailymotion.com',
          'https://player.vimeo.com',
          'https://www.facebook.com',
          'https://web.facebook.com',
          'https://www.instagram.com',
          'https://platform.twitter.com',
          'https://player.twitch.tv',
          'https://clips.twitch.tv',
          'https://streamable.com',
        ].join(' '),
        // Direct video file links are decoded by our own <video> element.
        "media-src 'self' https: http: blob: data:",
        "frame-ancestors 'self'",
        "base-uri 'self'",
        "form-action 'self'",
      ].join('; ')
    );
    next();
  });

  app.use(express.json({ limit: '6mb' }));
  app.use(sessionMiddleware);
  app.use('/api', limiter('api', 600, 60 * 1000, (req) => ipOf(req)));

  app.get('/api/health', (req, res) => {
    res.json({ ok: true, service: 'bb20', time: new Date().toISOString(), database: dbInfo() });
  });

  // Maintenance mode (off-season): the admin API and auth endpoints (so the owner can
  // still log in and manage the site) stay reachable, and the public read-only 24x7
  // video room + site settings remain open for visitors. Everything else answers 503.
  // New registrations are blocked inside the auth route itself while maintenance is on.
  const openInMaintenance = new Set(['/settings', '/videos']);
  app.use('/api', (req, res, next) => {
    const settings = publicSettings();
    if (!settings.maintenanceMode) return next();
    if (req.path.startsWith('/auth') || req.path.startsWith('/admin')) return next();
    if (req.method === 'GET' && openInMaintenance.has(req.path)) return next();
    if (req.user && req.roles.length) return next();
    return res.status(503).json({ error: settings.maintenanceMessage || 'BB20 is in maintenance mode.', maintenance: true });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api', publicRoutes);

  app.use('/api', (req, res) => res.status(404).json({ error: 'API route not found.' }));

  if (fs.existsSync(DIST)) {
    app.use(express.static(DIST, { index: false, maxAge: '1h', setHeaders: (res, file) => {
      if (file.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
    } }));
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      return res.sendFile(path.join(DIST, 'index.html'));
    });
  } else {
    app.get('/', (req, res) =>
      res.status(200).type('html').send('<h1>BB20 API</h1><p>The client bundle is not built. Run <code>npm run build</code>.</p>')
    );
  }

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error('[bb20] request failed:', err?.message || err);
    if (res.headersSent) return;
    res.status(err?.status || 500).json({ error: 'Something went wrong on the server.' });
  });

  return app;
}

async function start() {
  await initDb();
  try {
    captureRankingSnapshot();
  } catch (err) {
    console.error('[bb20] ranking snapshot failed:', err.message);
  }
  const app = createApp();
  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`[bb20] listening on http://0.0.0.0:${PORT}`);
  });

  const interval = setInterval(() => {
    try {
      captureRankingSnapshot();
      persist();
    } catch (err) {
      console.error('[bb20] hourly maintenance failed:', err.message);
    }
  }, 60 * 60 * 1000);
  if (typeof interval.unref === 'function') interval.unref();

  const shutdown = () => {
    persist();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  start().catch((err) => {
    console.error('[bb20] failed to start:', err);
    process.exit(1);
  });
}

export { start };
