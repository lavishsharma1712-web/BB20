/**
 * Functional check for the VIDEOS / 24x7 section.
 *
 * Boots the real Express server against a throwaway SQLite file and verifies:
 *  - only admins can manage the room; members and guests cannot
 *  - an admin-pasted YouTube/Dailymotion/Vimeo link is converted server-side
 *    into a provider embed URL (arbitrary URLs and HTML are rejected)
 *  - published videos appear on the public endpoint, hidden ones do not
 *  - duplicate links are rejected, editing without a new link keeps the embed
 *  - deleting removes the video from the public room
 *
 * Run: node scripts/check-videos.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 4723;
const BASE = `http://127.0.0.1:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bb20-videos-'));

let failures = 0;
function check(name, condition, detail = '') {
  if (condition) {
    console.log(`PASS ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const server = spawn(process.execPath, ['server/index.js'], {
  env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, NODE_ENV: 'test' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (d) => {
  serverLog += d.toString();
});
server.stderr.on('data', (d) => {
  serverLog += d.toString();
});

async function waitForServer() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

function makeClient() {
  let cookie = '';
  return async function call(method, url, body) {
    const res = await fetch(`${BASE}${url}`, {
      method,
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = res.headers.getSetCookie?.() || [];
    if (setCookie.length) cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
    let json = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    return { status: res.status, body: json };
  };
}

function finish(code) {
  server.kill('SIGKILL');
  fs.rmSync(dataDir, { recursive: true, force: true });
  process.exit(code);
}

try {
  const up = await waitForServer();
  if (!up) {
    console.log('FAIL server did not start');
    console.log(serverLog.slice(-2000));
    finish(1);
  }

  const admin = makeClient();
  const member = makeClient();
  const guest = makeClient();

  const reg = await admin('POST', '/api/auth/register', {
    email: 'owner@example.com',
    username: 'owner',
    password: 'OwnerPass123!',
  });
  check('owner registration succeeds', reg.status === 201 || reg.status === 200, `status ${reg.status}`);
  check('first account becomes owner', Boolean(reg.body?.user?.isAdmin));

  await member('POST', '/api/auth/register', {
    email: 'fan@example.com',
    username: 'fan',
    password: 'FanPass123!',
  });

  const emptyRoom = await guest('GET', '/api/videos');
  check('public video room starts empty', emptyRoom.status === 200 && (emptyRoom.body?.videos || []).length === 0);

  const memberCreate = await member('POST', '/api/admin/videos', {
    title: 'Not allowed',
    link: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  });
  check('members cannot add videos', memberCreate.status === 403, `status ${memberCreate.status}`);

  const guestList = await guest('GET', '/api/admin/videos');
  check('guest cannot read the admin video list', guestList.status === 401 || guestList.status === 403, `status ${guestList.status}`);

  const added = await admin('POST', '/api/admin/videos', {
    title: '24x7 live feed',
    description: 'Round the clock house feed.',
    link: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    category: '24x7',
    isLive: true,
    sortOrder: 1,
  });
  const video = added.body?.video;
  check('admin can add a video by link', added.status === 201 && Boolean(video?.id), `status ${added.status} ${JSON.stringify(added.body)}`);
  check('youtube link becomes a playable youtube.com/embed url', video?.provider === 'youtube' && video?.embedUrl === 'https://www.youtube.com/embed/dQw4w9WgXcQ?playsinline=1&rel=0', JSON.stringify(video?.embedUrl));
  check('watch url is kept for the provider link', video?.watchUrl === 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', JSON.stringify(video?.watchUrl));
  check('thumbnail is derived from the video key', String(video?.thumbnailUrl || '').includes('dQw4w9WgXcQ'), JSON.stringify(video?.thumbnailUrl));
  check('live flag is stored', video?.isLive === true);

  const dupe = await admin('POST', '/api/admin/videos', {
    title: 'Same clip again',
    link: 'https://youtu.be/dQw4w9WgXcQ',
  });
  check('duplicate video is rejected', dupe.status === 409, `status ${dupe.status}`);

  const badLink = await admin('POST', '/api/admin/videos', {
    title: 'Random site',
    link: 'https://example.com/watch?v=abc',
  });
  check('non-provider links are rejected', badLink.status === 400, `status ${badLink.status}`);

  const scriptLink = await admin('POST', '/api/admin/videos', {
    title: 'Injected markup',
    link: '<script>alert(1)</script>',
  });
  check('markup is rejected instead of stored', scriptLink.status === 400, `status ${scriptLink.status}`);

  const dm = await admin('POST', '/api/admin/videos', {
    title: 'Dailymotion clip',
    link: 'https://www.dailymotion.com/video/x8abc12',
    category: 'Highlights',
  });
  check('dailymotion link becomes a dailymotion embed', dm.body?.video?.embedUrl === 'https://www.dailymotion.com/embed/video/x8abc12', JSON.stringify(dm.body?.video?.embedUrl));

  const vimeo = await admin('POST', '/api/admin/videos', {
    title: 'Vimeo clip',
    link: 'https://vimeo.com/76979871',
    category: 'Clips',
  });
  check('vimeo link becomes a vimeo embed', vimeo.body?.video?.embedUrl === 'https://player.vimeo.com/video/76979871', JSON.stringify(vimeo.body?.video?.embedUrl));

  const fb = await admin('POST', '/api/admin/videos', {
    title: 'Facebook clip',
    link: 'https://www.facebook.com/bb20/videos/1234567890/',
    category: 'Clips',
  });
  check(
    'facebook link becomes a facebook player',
    fb.body?.video?.provider === 'facebook' && String(fb.body?.video?.embedUrl).startsWith('https://www.facebook.com/plugins/video.php?href='),
    JSON.stringify(fb.body?.video?.embedUrl)
  );

  const insta = await admin('POST', '/api/admin/videos', {
    title: 'Instagram reel',
    link: 'https://www.instagram.com/reel/CxAbCdEfGhI/',
    category: 'Clips',
  });
  check('instagram reel becomes an instagram embed', insta.body?.video?.embedUrl === 'https://www.instagram.com/reel/CxAbCdEfGhI/embed/', JSON.stringify(insta.body?.video?.embedUrl));

  const post = await admin('POST', '/api/admin/videos', {
    title: 'X post clip',
    link: 'https://x.com/bb20/status/1234567890123456789',
    category: 'Clips',
  });
  check('x post becomes an embedded post', post.body?.video?.embedUrl === 'https://platform.twitter.com/embed/Tweet.html?id=1234567890123456789&dnt=true', JSON.stringify(post.body?.video?.embedUrl));

  const twitch = await admin('POST', '/api/admin/videos', {
    title: 'Twitch vod',
    link: 'https://www.twitch.tv/videos/1234567890',
    category: 'Clips',
  });
  check(
    'twitch vod keeps a host placeholder for the parent parameter',
    twitch.body?.video?.embedUrl === 'https://player.twitch.tv/?video=v1234567890&parent=__HOST__',
    JSON.stringify(twitch.body?.video?.embedUrl)
  );

  const streamable = await admin('POST', '/api/admin/videos', {
    title: 'Streamable clip',
    link: 'https://streamable.com/abcd12',
    category: 'Clips',
  });
  check('streamable link becomes a streamable embed', streamable.body?.video?.embedUrl === 'https://streamable.com/e/abcd12', JSON.stringify(streamable.body?.video?.embedUrl));

  const fileVideo = await admin('POST', '/api/admin/videos', {
    title: 'Own CDN clip',
    link: 'https://cdn.example.com/clips/promo.mp4',
    category: 'Clips',
  });
  check(
    'direct video file link is stored for native playback',
    fileVideo.body?.video?.provider === 'file' && fileVideo.body?.video?.embedUrl === 'https://cdn.example.com/clips/promo.mp4',
    JSON.stringify(fileVideo.body?.video)
  );

  const hidden = await admin('POST', '/api/admin/videos', {
    title: 'Unpublished draft',
    link: 'https://www.youtube.com/watch?v=aaaaaaaaaaa',
    isPublished: false,
  });
  check('admin can keep a video hidden', hidden.status === 201 && hidden.body?.video?.id, `status ${hidden.status}`);

  const publicRoom = await guest('GET', '/api/videos');
  const publicTitles = (publicRoom.body?.videos || []).map((v) => v.title);
  check('published videos appear publicly', publicTitles.includes('24x7 live feed'), JSON.stringify(publicTitles));
  check('hidden videos stay out of the public room', !publicTitles.includes('Unpublished draft'), JSON.stringify(publicTitles));
  check('public room exposes the live video id', publicRoom.body?.liveVideoId === video.id, JSON.stringify(publicRoom.body?.liveVideoId));
  check('public room lists categories', (publicRoom.body?.categories || []).includes('24x7'), JSON.stringify(publicRoom.body?.categories));

  const adminList = await admin('GET', '/api/admin/videos');
  check('admin list includes hidden videos', (adminList.body?.videos || []).length === 10, JSON.stringify((adminList.body?.videos || []).length));

  const renamed = await admin('PATCH', `/api/admin/videos/${video.id}`, { title: '24x7 live feed (updated)' });
  check('editing without a link keeps the embed', renamed.status === 200 && renamed.body?.video?.embedUrl === 'https://www.youtube.com/embed/dQw4w9WgXcQ?playsinline=1&rel=0', JSON.stringify(renamed.body?.video?.embedUrl));
  check('edited title is saved', renamed.body?.video?.title === '24x7 live feed (updated)');

  const memberEdit = await member('PATCH', `/api/admin/videos/${video.id}`, { title: 'Hijacked' });
  check('members cannot edit videos', memberEdit.status === 403, `status ${memberEdit.status}`);

  const memberDelete = await member('DELETE', `/api/admin/videos/${video.id}`);
  check('members cannot delete videos', memberDelete.status === 403, `status ${memberDelete.status}`);

  const removed = await admin('DELETE', `/api/admin/videos/${video.id}`);
  check('admin can delete a video', removed.status === 200, `status ${removed.status}`);

  const afterDelete = await guest('GET', '/api/videos');
  check('deleted video leaves the public room', !(afterDelete.body?.videos || []).some((v) => v.id === video.id));

  const auditTrail = await admin('GET', '/api/admin/audit');
  const actions = (auditTrail.body?.logs || auditTrail.body?.audit || []).map((l) => l.action);
  check('video changes are recorded in the audit log', actions.includes('video.create') && actions.includes('video.delete'), JSON.stringify(actions.slice(0, 8)));

  console.log(failures === 0 ? '\nAll video checks passed.' : `\n${failures} check(s) failed.`);
  finish(failures === 0 ? 0 : 1);
} catch (err) {
  console.log('FAIL unexpected error', err);
  console.log(serverLog.slice(-2000));
  finish(1);
}
