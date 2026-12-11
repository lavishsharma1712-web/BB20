/**
 * Functional check for the BB20 voting line.
 *
 * Boots the real Express server against a throwaway SQLite file and verifies:
 *  - the first account becomes owner and can manage the voting line
 *  - no sample/fake contestants exist (only admin-added ones appear)
 *  - a member gets exactly 99 votes and the 100th is rejected server-side
 *  - totals on the voting line match the recorded votes
 *  - the old multi-poll endpoints are gone
 *
 * Run: node scripts/check-voting-line.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 4719;
const BASE = `http://127.0.0.1:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bb20-check-'));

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

let cookie = '';
async function call(method, url, body) {
  const res = await fetch(`${BASE}${url}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(cookie ? { cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = res.headers.getSetCookie?.() || [];
  if (setCookie.length) {
    cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
  }
  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, body: json };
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

  const reg = await call('POST', '/api/auth/register', {
    email: 'owner@example.com',
    username: 'owner',
    password: 'OwnerPass123!',
  });
  check('owner registration succeeds', reg.status === 201 || reg.status === 200, `status ${reg.status}`);
  check('first account has admin access', Boolean(reg.body?.user?.isAdmin), JSON.stringify(reg.body?.user || {}));

  const created = [];
  for (const name of ['Real One', 'Real Two']) {
    const res = await call('POST', '/api/admin/contestants', { name, status: 'active', profession: 'Contestant' });
    created.push(res.body?.contestant);
    check(`admin can add contestant ${name}`, res.status === 201, `status ${res.status} ${JSON.stringify(res.body)}`);
  }

  const publicList = await call('GET', '/api/contestants');
  const names = (publicList.body?.contestants || []).map((c) => c.name);
  check('no sample contestants are seeded', names.length === 2, JSON.stringify(names));
  check('only admin-added contestants appear', names.includes('Real One') && names.includes('Real Two'), JSON.stringify(names));

  const first = await call('GET', '/api/vote-line');
  check('voting line starts with 99 votes per account', first.body?.voteLine?.votesPerUser === 99, JSON.stringify(first.body?.voteLine?.votesPerUser));
  check('voting line is open by default', first.body?.voteLine?.open === true);

  const one = await call('POST', '/api/vote-line', { contestantId: created[0].id, count: 1 });
  check('single vote is recorded', one.status === 201 && one.body?.added === 1, JSON.stringify(one.body));
  check('remaining drops to 98', one.body?.voteLine?.remaining === 98, JSON.stringify(one.body?.voteLine?.remaining));

  const fifty = await call('POST', '/api/vote-line', { contestantId: created[1].id, count: 50 });
  check('bulk votes are recorded', fifty.status === 201 && fifty.body?.added === 50, JSON.stringify(fifty.body?.added));
  check('remaining drops to 48', fifty.body?.voteLine?.remaining === 48, JSON.stringify(fifty.body?.voteLine?.remaining));

  const overflow = await call('POST', '/api/vote-line', { contestantId: created[0].id, count: 100 });
  check('over-quota request is clamped to the remaining votes', overflow.status === 201 && overflow.body?.added === 48, JSON.stringify(overflow.body?.added));
  check('quota is exhausted after 99 votes', overflow.body?.voteLine?.remaining === 0);

  const extra = await call('POST', '/api/vote-line', { contestantId: created[0].id, count: 1 });
  check('100th vote is rejected server-side', extra.status === 409, `status ${extra.status} ${JSON.stringify(extra.body)}`);

  const finalLine = await call('GET', '/api/vote-line');
  const total = finalLine.body?.voteLine?.totalVotes;
  const sum = (finalLine.body?.voteLine?.contestants || []).reduce((acc, c) => acc + c.votes, 0);
  check('exactly 99 votes exist on the line', total === 99, `total ${total}`);
  check('contestant totals add up to the line total', sum === total, `sum ${sum} vs ${total}`);

  const closed = await call('PATCH', '/api/admin/vote-line', { open: false });
  check('admin can close the voting line', closed.status === 200 && closed.body?.open === false, JSON.stringify(closed.body));
  const blocked = await call('POST', '/api/vote-line', { contestantId: created[1].id, count: 1 });
  check('closed voting line rejects votes', blocked.status === 403, `status ${blocked.status}`);

  const oldPolls = await call('GET', '/api/polls');
  check('legacy poll endpoint is retired', oldPolls.status === 404, `status ${oldPolls.status}`);

  console.log(failures === 0 ? '\nAll voting-line checks passed.' : `\n${failures} check(s) failed.`);
  finish(failures === 0 ? 0 : 1);
} catch (err) {
  console.log('FAIL unexpected error', err);
  console.log(serverLog.slice(-2000));
  finish(1);
}
