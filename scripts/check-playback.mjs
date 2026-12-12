/**
 * Playback check for the VIDEOS / 24x7 room.
 *
 * Boots the real server against a throwaway database, seeds one YouTube link and
 * one direct video file link, then drives a real browser and asserts that:
 *  - the YouTube link renders an iframe pointing at youtube.com/embed (not the
 *    watch page, which cannot be framed) and the provider player actually loads
 *    a <video> element inside the frame,
 *  - a direct file link renders our own <video> element with controls, i.e. it
 *    plays inside our page instead of sending the visitor to another site,
 *  - the frame is not sandboxed in a way that blocks playback.
 *
 * Exits non-zero on the first failed assertion.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pw from '/opt/appjet/browser/node_modules/playwright/index.js';

const CHROME = '/opt/appjet/browser-binaries/chromium-1234/chrome-linux64/chrome';
const FILE_URL = 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4';
const YT_KEY = 'qNbJmSPnY34';
const PORT = 5288;

const dataDir = mkdtempSync(join(tmpdir(), 'bb20-play-'));
let failures = 0;
function check(name, ok, detail = '') {
  if (ok) console.log(`PASS ${name}`);
  else {
    failures += 1;
    console.log(`FAIL ${name}${detail ? ` :: ${detail}` : ''}`);
  }
}

async function waitForServer(base, tries = 60) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await fetch(`${base}/api/settings`);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('server did not start');
}

async function call(base, path, { method = 'GET', body, cookie } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }
  const setCookie = res.headers.get('set-cookie') || '';
  return { status: res.status, body: parsed, cookie: setCookie.split(';')[0] };
}

const server = spawn(process.execPath, ['server/index.js'], {
  env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, NODE_ENV: 'production' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverErr = '';
server.stderr.on('data', (d) => {
  serverErr += String(d);
});

const base = `http://127.0.0.1:${PORT}`;
let browser;

try {
  await waitForServer(base);

  const reg = await call(base, '/api/auth/register', {
    method: 'POST',
    body: { email: 'play@check.dev', username: 'playowner', password: 'PlayCheck123!' },
  });
  check('owner account created', reg.status < 300, `status ${reg.status}`);
  const cookie = reg.cookie;

  const yt = await call(base, '/api/admin/videos', {
    method: 'POST',
    body: { title: 'YT playback check', link: `https://www.youtube.com/watch?v=${YT_KEY}`, category: 'Highlights' },
    cookie,
  });
  check(
    'youtube link stored as a framable embed url',
    yt.status < 300 && String(yt.body?.video?.embedUrl).startsWith('https://www.youtube.com/embed/'),
    JSON.stringify(yt.body?.video?.embedUrl)
  );

  const file = await call(base, '/api/admin/videos', {
    method: 'POST',
    body: { title: 'File playback check', link: FILE_URL, category: 'Clips' },
    cookie,
  });
  check('direct file link stored for native playback', file.status < 300 && file.body?.video?.provider === 'file', JSON.stringify(file.body?.video?.provider));

  browser = await pw.chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.goto(`${base}/videos`, { waitUntil: 'load' });
  await page.waitForSelector('.video-frame', { timeout: 15000 });
  await page.waitForTimeout(3000);

  const frameEl = await page.$('.video-frame iframe');
  check('player renders an iframe for the youtube video', Boolean(frameEl));
  if (frameEl) {
    const src = await frameEl.getAttribute('src');
    check('iframe points at the embed player, not the watch page', String(src).startsWith('https://www.youtube.com/embed/'), String(src));
    check('iframe is not sandboxed into a blocked state', (await frameEl.getAttribute('sandbox')) === null, String(await frameEl.getAttribute('sandbox')));
  }

  const ytFrame = page.frames().find((f) => f.url().includes('youtube.com/embed'));
  check('youtube embed frame actually loaded', Boolean(ytFrame), page.frames().map((f) => f.url()).join(' | '));
  if (ytFrame) {
    await page.waitForTimeout(2500);
    const state = await ytFrame.evaluate(() => {
      const v = document.querySelector('video');
      const body = document.body ? document.body.innerText : '';
      return { hasVideo: Boolean(v), paused: v ? v.paused : null, readyState: v ? v.readyState : null, text: body.replace(/\s+/g, ' ').slice(0, 200) };
    });
    check('youtube player exposes a video element inside our page', state.hasVideo, JSON.stringify(state).slice(0, 300));
    check('youtube player is not showing an unavailable notice', !/unavailable|private video|playback on other web/i.test(state.text), state.text);
  }

  await page.click('button[aria-label="Play File playback check"]');
  await page.waitForSelector('.video-frame video', { timeout: 15000 });
  const native = await page.evaluate(async () => {
    const v = document.querySelector('.video-frame video');
    if (!v) return null;
    const before = v.currentTime;
    try {
      await v.play();
    } catch {
      /* autoplay policies may need the user gesture we already gave */
    }
    await new Promise((r) => setTimeout(r, 2500));
    return { src: v.currentSrc.slice(0, 120), controls: v.controls, before, after: v.currentTime, readyState: v.readyState, error: v.error ? v.error.code : null };
  });
  check('direct file link uses our own video element', Boolean(native) && native.controls === true, JSON.stringify(native));
  check(
    'direct file link plays inside our page (playback time advances)',
    Boolean(native) && native.after > 0.1 && !native.error,
    JSON.stringify(native)
  );

  check('page rendered without javascript errors', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
} catch (err) {
  failures += 1;
  console.log(`FAIL harness :: ${err.message}`);
  if (serverErr) console.log(`server stderr :: ${serverErr.slice(0, 500)}`);
} finally {
  if (browser) await browser.close();
  server.kill('SIGTERM');
  rmSync(dataDir, { recursive: true, force: true });
}

console.log(failures === 0 ? '\nAll playback checks passed.' : `\n${failures} playback check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
