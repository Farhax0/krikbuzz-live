// A stand-in model that lies on purpose, to prove its lies never reach a fan.
import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, test } from 'node:test';

let reply = {};
const mock = http.createServer((req, res) => {
  req.resume();
  req.on('end', () => res.end(JSON.stringify({ choices: [{ message: { content: `Sure! ${JSON.stringify(reply)}` } }] })));
});
let answer; let moderate; let balls;
before(async () => {
  await new Promise((r) => mock.listen(0, r));
  process.env.LLM_BASE_URL = `http://localhost:${mock.address().port}`;
  process.env.LLM_API_KEY = 'test';
  ({ answer } = await import('../../server/ask.js'));
  ({ moderate } = await import('../../server/moderation.js'));
  const { bowl, seeded } = await import('../../server/engine.js');
  const rng = seeded(3);
  balls = [];
  for (let state = null, i = 0; i < 40; i++) {
    const next = bowl(state, rng);
    state = next.state;
    balls.push({ ...next.ball, seq: i + 1 });
  }
});
after(() => mock.close());

test('ask: the model picks the query, the server supplies the number', async () => {
  reply = { query: 'score', answer: 'The score is 999/0', innings: null };
  const res = await answer('kitna score hua bhai?', balls);
  assert.equal(res.routedBy, 'ai');
  const { runs, wickets } = balls.at(-1).score;
  assert.ok(res.answer.includes(`${runs}/${wickets}`));
  assert.ok(!res.answer.includes('999'));
});

test('ask: an unknown query or player from the model is never used', async () => {
  reply = { query: 'constructor' };
  assert.equal((await answer('what is the score?', balls)).routedBy, 'rules');
  reply = { query: 'player', player: 'Sachin Tendulkar' };
  assert.equal((await answer('how is Sachin doing?', balls)).grounded, false);
});

test('moderation: the model can block, but cannot unblock the filter', async () => {
  reply = { block: true };
  assert.deepEqual(await moderate('subtle insult'), { blocked: true, by: 'ai' });
  reply = { block: false };
  assert.equal((await moderate('you idiot')).blocked, true);
  assert.equal((await moderate('great shot')).blocked, false);
});
