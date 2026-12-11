/**
 * Functional check for the restored BB20 poll system.
 *
 * Boots the real Express server against a throwaway SQLite file and verifies:
 *  - the first account becomes owner and can manage contestants and polls
 *  - no sample/fake contestants are seeded
 *  - admin can create a draft poll, publish it and list it publicly
 *  - a member can vote once, and a duplicate ballot is rejected by the server
 *  - poll totals and the poll-scoped leaderboard reflect the recorded votes
 *  - a closed poll refuses new votes, and a poll with votes cannot be deleted
 *
 * Run: node scripts/check-polls.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 4721;
const BASE = `http://127.0.0.1:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bb20-polls-'));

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
      headers: {
        'content-type': 'application/json',
        ...(cookie ? { cookie } : {}),
      },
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

  const reg = await admin('POST', '/api/auth/register', {
    email: 'owner@example.com',
    username: 'owner',
    password: 'OwnerPass123!',
  });
  check('owner registration succeeds', reg.status === 201 || reg.status === 200, `status ${reg.status}`);
  check('first account becomes owner', Boolean(reg.body?.user?.isAdmin), JSON.stringify(reg.body?.user || {}));

  const voters = await member('POST', '/api/auth/register', {
    email: 'fan@example.com',
    username: 'fan',
    password: 'FanPass123!',
  });
  check('second account registers as a normal member', voters.status === 201 || voters.status === 200, `status ${voters.status}`);
  check('normal member is not an admin', !voters.body?.user?.isAdmin);

  const publicList = await member('GET', '/api/contestants');
  check('no sample contestants are seeded', (publicList.body?.contestants || []).length === 0, JSON.stringify(publicList.body?.contestants));

  const contestants = [];
  for (const name of ['Real One', 'Real Two']) {
    const res = await admin('POST', '/api/admin/contestants', { name, status: 'active', profession: 'Contestant' });
    contestants.push(res.body?.contestant);
    check(`admin can add contestant ${name}`, res.status === 201, `status ${res.status} ${JSON.stringify(res.body)}`);
  }

  const draft = await admin('POST', '/api/admin/polls', {
    title: 'Who is your favourite this week?',
    description: 'Weekly fan poll.',
    status: 'draft',
    duplicateRule: 'once_per_user',
    options: contestants.map((c) => ({ label: c.name, contestantId: c.id })),
  });
  const pollId = draft.body?.poll?.id;
  check('admin can create a draft poll', draft.status === 201 && Boolean(pollId), `status ${draft.status} ${JSON.stringify(draft.body)}`);
  check('draft poll has both options', (draft.body?.poll?.options || []).length === 2);

  const hidden = await member('GET', `/api/polls/${pollId}`);
  check('draft poll is hidden from members', hidden.status === 404, `status ${hidden.status}`);

  const published = await admin('POST', `/api/admin/polls/${pollId}/status`, { status: 'active' });
  check('admin can publish the poll', published.status === 200 && published.body?.poll?.status === 'active', JSON.stringify(published.body?.poll?.status));

  const listed = await member('GET', '/api/polls');
  check('published poll appears publicly', (listed.body?.polls || []).some((p) => p.id === pollId), JSON.stringify((listed.body?.polls || []).map((p) => p.id)));
  const openPoll = (listed.body?.polls || []).find((p) => p.id === pollId);
  check('published poll is open for voting', openPoll?.isOpen === true);

  const optionId = openPoll.options[0].id;
  const vote = await member('POST', `/api/polls/${pollId}/vote`, { optionIds: [optionId] });
  check('member vote is recorded', vote.status === 201 && vote.body?.poll?.totalVotes === 1, `status ${vote.status} ${JSON.stringify(vote.body?.poll?.totalVotes)}`);
  check('vote marks the member as voted', vote.body?.poll?.hasVoted === true);

  const duplicate = await member('POST', `/api/polls/${pollId}/vote`, { optionIds: [optionId] });
  check('duplicate ballot is rejected', duplicate.status === 409, `status ${duplicate.status}`);
  check('duplicate response flags alreadyVoted', duplicate.body?.alreadyVoted === true, JSON.stringify(duplicate.body));

  const badOption = await admin('POST', `/api/polls/${pollId}/vote`, { optionIds: ['not-a-real-option'] });
  check('foreign option ids are rejected', badOption.status === 400, `status ${badOption.status}`);

  const anonymous = await makeClient()('POST', `/api/polls/${pollId}/vote`, { optionIds: [optionId] });
  check('voting requires a signed-in account', anonymous.status === 401 || anonymous.status === 403, `status ${anonymous.status}`);

  const results = await member('GET', `/api/polls/${pollId}`);
  check('results show exactly one vote', results.body?.poll?.totalVotes === 1, JSON.stringify(results.body?.poll?.totalVotes));
  check('results show one participant', results.body?.poll?.participantCount === 1, JSON.stringify(results.body?.poll?.participantCount));

  const leaderboard = await member('GET', `/api/leaderboard?pollId=${pollId}`);
  check('poll-scoped leaderboard is scoped to the poll', leaderboard.body?.scope === 'poll', JSON.stringify(leaderboard.body?.scope));
  check('poll-scoped leaderboard counts the vote', leaderboard.body?.totalVotes === 1, JSON.stringify(leaderboard.body?.totalVotes));

  const close = await admin('POST', `/api/admin/polls/${pollId}/status`, { status: 'closed' });
  check('admin can close the poll', close.status === 200 && close.body?.poll?.status === 'closed');

  const afterClose = await admin('POST', `/api/polls/${pollId}/vote`, { optionIds: [optionId] });
  check('closed poll rejects new votes', afterClose.status === 409, `status ${afterClose.status}`);

  const remove = await admin('DELETE', `/api/admin/polls/${pollId}`);
  check('poll with recorded votes cannot be deleted', remove.status === 409, `status ${remove.status}`);

  const closedResults = await member('GET', `/api/polls/${pollId}`);
  check('closed poll results stay visible', closedResults.status === 200 && closedResults.body?.poll?.totalVotes === 1, `status ${closedResults.status}`);

  const votingLine = await member('GET', '/api/vote-line');
  check('single voting-line endpoint is gone', votingLine.status === 404, `status ${votingLine.status}`);

  console.log(failures === 0 ? '\nAll poll checks passed.' : `\n${failures} check(s) failed.`);
  finish(failures === 0 ? 0 : 1);
} catch (err) {
  console.log('FAIL unexpected error', err);
  console.log(serverLog.slice(-2000));
  finish(1);
}
