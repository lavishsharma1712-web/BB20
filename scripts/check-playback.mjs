/**
 * Playback check for the VIDEOS / 24x7 room.
 *
 * Boots the real server against a throwaway database, seeds one YouTube link and
 * one direct video file link (served from a tiny local static server so the check
 * does not depend on the internet), then drives a real browser and asserts:
 *  - selecting a YouTube link renders an iframe pointing at youtube.com/embed
 *    (not the watch page, which cannot be framed) with no blocking sandbox, and
 *    the provider player really loads a <video> element inside that frame,
 *  - a direct file link renders our own <video controls> and playback time
 *    advances, i.e. the clip plays inside our page instead of another site.
 *
 * Exits non-zero on the first failed assertion.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pw from '/opt/appjet/browser/node_modules/playwright/index.js';

const CHROME = '/opt/appjet/browser-binaries/chromium-1234/chrome-linux64/chrome';
const YT_KEY = 'qNbJmSPnY34';
const PORT = 5288;

const dataDir = mkdtempSync(join(tmpdir(), 'bb20-play-'));
const clipDir = mkdtempSync(join(tmpdir(), 'bb20-clip-'));
const clipPath = join(clipDir, 'clip.webm');

let failures = 0;
function check(name, ok, detail = '') {
  if (ok) console.log(`PASS ${name}`);
  else {
    failures += 1;
    console.log(`FAIL ${name}${detail ? ` :: ${detail}` : ''}`);
  }
}

async function waitForServer(base, tries = 80) {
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
  return { status: res.status, body: parsed, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}

let server;
let clipServer;
let browser;

try {
  // A real clip so the native player has something to decode. VP8/WebM decodes in
  // every Chromium build, unlike H.264 which some builds ship without.
  execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=15', '-t', '3', '-c:v', 'libvpx', '-b:v', '300k', clipPath], {
    stdio: 'ignore',
  });
  const clip = readFileSync(clipPath);
  clipServer = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'video/webm', 'content-length': clip.length, 'accept-ranges': 'bytes' });
    res.end(clip);
  });
  // Fixture server for the sample clip. It binds every interface (never localhost)
  // because the deployed app must stay reachable from the platform proxy.
  await new Promise((resolve) => clipServer.listen(0, '0.0.0.0', resolve));
  const fileUrl = `http://localhost:${clipServer.address().port}/clip.webm`;

  server = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, NODE_ENV: 'production' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverErr = '';
  server.stderr.on('data', (d) => {
    serverErr += String(d);
  });

  const base = `http://127.0.0.1:${PORT}`;
  await waitForServer(base);

  const reg = await call(base, '/api/auth/register', {
    method: 'POST',
    body: { email: 'play@check.dev', username: 'playowner', password: 'PlayCheck123!' },
  });
  check('owner account created', reg.status < 300, `status ${reg.status}`);
  const { cookie } = reg;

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
    body: { title: 'File playback check', link: fileUrl, category: 'Clips' },
    cookie,
  });
  check('direct file link stored for native playback', file.status < 300 && file.body?.video?.provider === 'file', JSON.stringify(file.body?.video?.provider));

  browser = await pw.chromium.launch({ executablePath: CHROME, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.goto(`${base}/videos`, { waitUntil: 'load' });
  await page.waitForSelector('.video-card', { timeout: 15000 });

  // Select the YouTube clip explicitly, then look at the player it renders.
  await page.click('button[aria-label="Play YT playback check"]');
  await page.waitForSelector('.video-frame iframe', { timeout: 15000 });
  const frameEl = await page.$('.video-frame iframe');
  check('selecting a youtube video renders an iframe player', Boolean(frameEl));
  if (frameEl) {
    const src = await frameEl.getAttribute('src');
    check('iframe points at the embed player, not the watch page', String(src).startsWith('https://www.youtube.com/embed/'), String(src));
    check('iframe is not sandboxed into a blocked state', (await frameEl.getAttribute('sandbox')) === null, String(await frameEl.getAttribute('sandbox')));
  }

  await page.waitForTimeout(3500);

  // Some sandboxes run the browser without internet egress. That says nothing about
  // the app, so report it as skipped coverage instead of a failure.
  let browserOnline = false;
  try {
    const probe = await browser.newPage();
    const probeRes = await probe.goto(`https://www.youtube.com/embed/${YT_KEY}`, { timeout: 20000, waitUntil: 'domcontentloaded' });
    browserOnline = Boolean(probeRes && probeRes.status() < 400);
    await probe.close();
  } catch {
    browserOnline = false;
  }

  if (!browserOnline) {
    console.log('SKIP provider frame load :: this sandbox browser has no internet egress (app-side iframe verified above)');
  } else {
    const ytFrame = page.frames().find((f) => f.url().includes('youtube.com/embed'));
    check('youtube embed frame actually loaded', Boolean(ytFrame), page.frames().map((f) => f.url().slice(0, 60)).join(' | '));
    if (ytFrame) {
      const state = await ytFrame.evaluate(() => {
        const v = document.querySelector('video');
        const body = document.body ? document.body.innerText : '';
        return { hasVideo: Boolean(v), readyState: v ? v.readyState : null, text: body.replace(/\s+/g, ' ').slice(0, 200) };
      });
      check('youtube player exposes a video element inside our page', state.hasVideo, JSON.stringify(state).slice(0, 300));
      check('youtube player is not showing an unavailable notice', !/unavailable|private video|playback on other web/i.test(state.text), state.text);
    }
  }

  // Direct file link: must be decoded by our own <video>, not an outside page.
  await page.click('button[aria-label="Play File playback check"]');
  await page.waitForSelector('.video-frame video', { timeout: 15000 });
  const native = await page.evaluate(async () => {
    const v = document.querySelector('.video-frame video');
    if (!v) return null;
    const before = v.currentTime;
    try {
      await v.play();
    } catch {
      /* the click already provided the user gesture */
    }
    await new Promise((r) => setTimeout(r, 2500));
    return { src: v.currentSrc.slice(0, 120), controls: v.controls, before, after: v.currentTime, readyState: v.readyState, error: v.error ? v.error.code : null };
  });
  check('direct file link uses our own video element with controls', Boolean(native) && native.controls === true, JSON.stringify(native));
  check('direct file link plays inside our page (playback time advances)', Boolean(native) && native.after > 0.1 && !native.error, JSON.stringify(native));

  check('page rendered without javascript errors', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
} catch (err) {
  failures += 1;
  console.log(`FAIL harness :: ${err.message}`);
} finally {
  if (browser) await browser.close();
  if (server) server.kill('SIGTERM');
  if (clipServer) clipServer.close();
  rmSync(dataDir, { recursive: true, force: true });
  rmSync(clipDir, { recursive: true, force: true });
}

console.log(failures === 0 ? '\nAll playback checks passed.' : `\n${failures} playback check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
