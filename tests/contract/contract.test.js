// The published contract, run against two server instances that share one database.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { after, before, test } from 'node:test';
import pg from 'pg';
import WebSocket from 'ws';

const DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/krikbuzz_test';
const [A, B] = ['http://localhost:4101', 'http://localhost:4102'];
const admin = { email: 'admin@test.local', password: 'admin-password-1' };
const servers = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, path, { body, token, base = A } = {}) {
  const res = await fetch(base + path, {
    method, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
let n = 0;
async function newFan(name = 'Test Fan') {
  const email = `fan${Date.now()}-${n++}@test.local`;
  const res = await call('POST', '/api/auth/signup', { body: { email, password: 'password-123', name } });
  assert.equal(res.status, 201);
  return { ...res.body, email };
}
function connect(path, base = A) {
  const ws = new WebSocket(base.replace('http', 'ws') + path);
  const messages = [];
  ws.on('message', (raw) => messages.push({ ...JSON.parse(raw), at: performance.now() }));
  return {
    ws, messages, balls: () => messages.filter((m) => m.type === 'ball'),
    opened: new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); }),
  };
}
async function until(check, ms = 8000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (await check()) return;
  assert.fail(`timed out: ${check}`);
}
const contiguous = (balls) => balls.forEach((b, i) => { if (i) assert.equal(b.seq, balls[i - 1].seq + 1); });

before(async () => {
  const db = new pg.Client({ connectionString: DATABASE_URL });
  await db.connect();
  await db.query('drop schema public cascade; create schema public');
  await db.end();
  for (const port of [4101, 4102]) {
    servers.push(spawn('node', ['server/index.js'], {
      stdio: ['ignore', 'ignore', 'inherit'],
      env: { PATH: process.env.PATH, PORT: port, DATABASE_URL, REDIS_URL: process.env.TEST_REDIS_URL ?? '', BALL_INTERVAL_MS: 400,
        ADMIN_EMAIL: admin.email, ADMIN_PASSWORD: admin.password },
    }));
  }
  await until(async () => (await Promise.all([A, B].map((u) => fetch(`${u}/api/health`).then((r) => r.ok, () => false)))).every(Boolean), 15000);
});
after(() => servers.forEach((s) => s.kill()));

test('health', async () => {
  assert.deepEqual(await call('GET', '/api/health'), { status: 200, body: { status: 'ok' } });
});

test('signup, login and bad credentials', async () => {
  const fan = await newFan();
  assert.equal(fan.user.role, 'fan');
  assert.equal(JSON.stringify(fan).includes('hash'), false);
  const login = await call('POST', '/api/auth/login', { body: { email: fan.email, password: 'password-123' } });
  assert.equal(login.status, 200);
  assert.ok(login.body.token);
  assert.equal((await call('POST', '/api/auth/login', { body: { email: fan.email, password: 'wrong-password' } })).status, 401);
  assert.equal((await call('POST', '/api/auth/signup', { body: { email: fan.email, password: 'password-123', name: 'Again' } })).status, 409);
  assert.equal((await call('POST', '/api/auth/signup', { body: { email: 'nope', password: 'password-123', name: 'x' } })).status, 400);
  assert.equal((await call('GET', '/api/auth/me', { token: `${fan.token}x` })).status, 401);
});

test('roles are enforced on the server', async () => {
  const sneaky = await call('POST', '/api/auth/signup', { body: { email: `s${Date.now()}@test.local`, password: 'password-123', name: 'Sneaky', role: 'admin' } });
  assert.equal(sneaky.body.user.role, 'fan');
  assert.equal((await call('POST', '/api/matches/nets/simulate')).status, 401);
  assert.equal((await call('POST', '/api/matches/nets/simulate', { token: sneaky.body.token })).status, 403);
  const boss = (await call('POST', '/api/auth/login', { body: admin })).body;
  assert.equal(boss.user.role, 'admin');
  const res = await call('POST', '/api/matches/nets/simulate', { token: boss.token, body: { balls: 7 } });
  assert.equal(res.status, 200);
  assert.equal(res.body.balls.length, 7);
});

test('matches and balls since a seq', async () => {
  const { body } = await call('GET', '/api/matches');
  assert.ok(body.matches.some((m) => m.id === 'demo' && m.status === 'live'));
  await until(async () => (await call('GET', '/api/matches/demo/balls?since=0')).body.balls.length > 6);
  const all = (await call('GET', '/api/matches/demo/balls?since=0')).body.balls;
  contiguous(all);
  const later = (await call('GET', `/api/matches/demo/balls?since=${all[3].seq}`)).body.balls;
  assert.equal(later[0].seq, all[3].seq + 1);
  assert.ok(all.every((b) => b.type === 'ball' && b.commentary));
  assert.equal((await call('GET', '/api/matches/nope/balls')).status, 404);
  assert.equal((await call('GET', '/api/matches/demo/balls?since=abc')).status, 400);
});

test('50 fans across two instances all get every ball within a second', async () => {
  const fans = Array.from({ length: 50 }, (_, i) => connect('/ws?matchId=demo', i % 2 ? A : B));
  await Promise.all(fans.map((f) => f.opened));
  await until(() => fans.every((f) => f.balls().length));
  const from = Math.max(...fans.map((f) => f.balls()[0].seq));
  await until(() => fans.every((f) => f.balls().at(-1).seq >= from + 10), 15000);
  for (let seq = from; seq <= from + 10; seq++) {
    const times = fans.map((f) => f.balls().filter((b) => b.seq === seq));
    assert.ok(times.every((t) => t.length === 1), `ball ${seq} arrives exactly once`);
    const at = times.map(([b]) => b.at);
    assert.ok(Math.max(...at) - Math.min(...at) < 1000);
  }
  fans.forEach((f) => { contiguous(f.balls()); f.ws.close(); });
});

test('a reconnecting fan gets every missed ball, in order, before live ones', async () => {
  const first = connect('/ws?matchId=demo');
  await until(() => first.balls().length >= 2);
  const lastSeen = first.balls().at(-1).seq;
  first.ws.terminate();
  await sleep(2000);
  const again = connect(`/ws?matchId=demo&since=${lastSeen}`, B); // and on the other instance
  await until(() => again.balls().length >= 9);
  assert.equal(again.balls()[0].seq, lastSeen + 1);
  contiguous(again.balls());
  again.ws.close();
});

test('a fan gets every ball bowled after the socket opens', async () => {
  const boss = (await call('POST', '/api/auth/login', { body: admin })).body;
  const fan = connect('/ws?matchId=nets', B);
  await fan.opened;
  const { balls } = (await call('POST', '/api/matches/nets/simulate', { token: boss.token, body: { balls: 1 } })).body;
  await until(() => fan.balls().some((b) => b.seq === balls[0].seq));
  fan.ws.close();
  const lost = connect('/ws?matchId=nope');
  assert.equal(await new Promise((r) => lost.ws.on('close', r)), 4404);
});

test('the clock catches up after nobody was watching', async () => {
  const before = (await call('GET', '/api/matches/demo')).body.match.lastSeq;
  await sleep(1700);
  const after = (await call('GET', '/api/matches/demo')).body.match.lastSeq;
  assert.ok(after - before >= 3 && after - before <= 6, `bowled ${after - before}`);
});

test('predictions: lock, one per over, scoring and leaderboard', async () => {
  const fan = await newFan('Oracle');
  const boss = (await call('POST', '/api/auth/login', { body: admin })).body;
  const post = (body, token = fan.token) => call('POST', '/api/matches/nets/predictions', { token, body });
  const { match } = (await call('GET', '/api/matches/nets')).body;
  const { innings, over } = match.nextOver;
  assert.equal((await call('POST', '/api/matches/nets/predictions', { body: { innings, over, bucket: '0-5' } })).status, 401);
  assert.equal((await post({ innings, over, bucket: '7' })).status, 400);
  assert.equal((await post({ innings, over: over - 1, bucket: '0-5' })).status, 409);
  const twice = await Promise.all([post({ innings, over, bucket: '6-10' }), post({ innings, over, bucket: '11+' })]);
  assert.deepEqual(twice.map((r) => r.status).sort(), [201, 409]);
  const { bucket } = twice.find((r) => r.status === 201).body.prediction;

  const bowled = [];
  while (!bowled.some((b) => b.over === over && b.overEnd)) {
    bowled.push(...(await call('POST', '/api/matches/nets/simulate', { token: boss.token, body: { balls: 1 } })).body.balls);
  }
  const runs = bowled.filter((b) => b.over === over && b.innings === innings).reduce((t, b) => t + b.runs, 0);
  const index = (x) => ['0-5', '6-10', '11+'].indexOf(x);
  const points = [10, 3, 0][Math.abs(index(bucket) - index(runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+'))];
  const mine = (await call('GET', '/api/matches/nets/predictions', { token: fan.token })).body.predictions[0];
  assert.deepEqual([mine.status, mine.runs, mine.points], ['scored', runs, points]);
  const row = (await call('GET', '/api/matches/nets/leaderboard')).body.leaderboard.find((r) => r.name === 'Oracle');
  assert.equal(row.points, points);
});

test('chat: realtime across instances, moderation and rate limit', async () => {
  const fan = await newFan();
  const watcher = connect('/ws?matchId=demo', B);
  await until(() => watcher.messages.some((m) => m.type === 'replayed'));
  const say = (text, token = fan.token) => call('POST', '/api/matches/demo/chat', { token, body: { text } });
  assert.equal((await say('hello', null)).status, 401);
  assert.equal((await say('What a cover drive!')).status, 201);
  await until(() => watcher.messages.some((m) => m.type === 'chat' && m.message.text === 'What a cover drive!'));
  watcher.ws.close();
  assert.equal((await say('you are a chutiya')).status, 422);
  assert.equal((await say('')).status, 400);
  const other = await newFan();
  const burst = await Promise.all(Array.from({ length: 7 }, (_, i) => say(`message ${i}`, other.token)));
  assert.equal(burst.filter((r) => r.status === 201).length, 5);
  assert.equal(burst.filter((r) => r.status === 429).length, 2);
});

test('ask: grounded answer, refusal, validation', async () => {
  const ask = (question) => call('POST', '/api/matches/demo/ask', { body: { question } });
  const top = (await ask('Who is the top scorer?')).body;
  assert.match(top.answer, /top scorer with \d+ off \d+/);
  assert.equal((await ask('Who won the 2011 World Cup?')).body.grounded, false);
  assert.equal((await ask('')).status, 400);
});

test('an innings summary has three highlights', async () => {
  const boss = (await call('POST', '/api/auth/login', { body: admin })).body;
  for (let i = 0; i < 12; i++) {
    const { balls } = (await call('POST', '/api/matches/nets/simulate', { token: boss.token, body: { balls: 20 } })).body;
    if (balls.some((b) => b.inningsEnd)) break;
  }
  let found;
  await until(async () => { found = (await call('GET', '/api/matches/nets')).body.summaries[0]; return found; });
  assert.equal(found.highlights.length, 3);
});

test('push subscriptions only accept real push services', async () => {
  assert.ok((await call('GET', '/api/push/key')).body.key);
  const res = await call('POST', '/api/push/subscribe', { body: { subscription: { endpoint: 'https://localhost/x', keys: { p256dh: 'a', auth: 'b' } } } });
  assert.equal(res.status, 400);
});
