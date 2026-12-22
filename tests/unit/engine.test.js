import assert from 'node:assert/strict';
import test from 'node:test';
import { bowl, seeded } from '../../server/engine.js';
import { scorecard } from '../../shared/cricket.js';

function playGame(seed) {
  const rng = seeded(seed);
  const balls = [];
  let state = null;
  do {
    const next = bowl(state, rng);
    state = next.state;
    balls.push({ ...next.ball, seq: balls.length + 1 });
  } while (!state.gameDone);
  return balls;
}
const games = Array.from({ length: 400 }, (_, i) => playGame(i + 1));

test('the scorecard rebuilt from balls matches the running score on every ball', () => {
  for (const balls of games.slice(0, 15)) {
    for (let n = 1; n <= balls.length; n++) {
      const now = scorecard(balls.slice(0, n)).at(-1);
      const { score } = balls[n - 1];
      assert.deepEqual([now.runs, now.wickets, now.legalBalls, now.overs_text, now.runRate],
        [score.runs, score.wickets, score.legalBalls, score.overs, score.runRate]);
    }
  }
});

test('innings end only when they should', () => {
  for (const balls of games) {
    for (const b of balls) {
      const chased = b.target !== null && b.score.runs >= b.target;
      assert.equal(b.inningsEnd, b.score.wickets === 10 || b.score.legalBalls === 120 || chased);
    }
    assert.equal(balls.filter((b) => b.gameEnd).length, 1);
    assert.ok(balls.at(-1).result);
  }
});

test('wides and no-balls do not count as legal balls; every completed over has six', () => {
  for (const balls of games) {
    const legal = new Map();
    for (const b of balls) {
      assert.equal(b.isLegal, b.extraType !== 'wide' && b.extraType !== 'noball');
      assert.equal(b.runs, b.batRuns + b.extras);
      const key = `${b.innings}.${b.over}`;
      legal.set(key, (legal.get(key) ?? 0) + (b.isLegal ? 1 : 0));
      if (b.overEnd && !b.inningsEnd) assert.equal(legal.get(key), 6);
    }
  }
});

test('no bowler exceeds four overs or bowls two in a row', () => {
  for (const balls of games) {
    for (const inn of scorecard(balls)) {
      for (const p of inn.bowlers) assert.ok(p.legalBalls <= 24, `${p.name} bowled ${p.legalBalls}`);
      inn.overs.forEach((o, i) => { if (i) assert.notEqual(o.bowler, inn.overs[i - 1].bowler); });
    }
  }
});

test('batter, bowler and extras totals all add up', () => {
  for (const balls of games) {
    for (const inn of scorecard(balls)) {
      const sum = (list, key) => list.reduce((n, x) => n + x[key], 0);
      assert.equal(sum(inn.batters, 'runs') + inn.extras.total, inn.runs);
      assert.equal(sum(inn.bowlers, 'runs') + inn.extras.bye + inn.extras.legbye, inn.runs);
      assert.equal(sum(inn.overs, 'runs'), inn.runs);
      assert.equal(inn.fallOfWickets.length, inn.wickets);
      assert.ok(inn.batters.length <= 11);
    }
  }
});

test('the stated result agrees with the two innings', () => {
  for (const balls of games) {
    const [a, b] = scorecard(balls);
    const { result } = balls.at(-1);
    if (b.runs > a.runs) assert.equal(result, `${b.battingTeam} won by ${10 - b.wickets} wicket${b.wickets === 9 ? '' : 's'}`);
    else if (b.runs === a.runs) assert.equal(result, 'Match tied');
    else assert.ok(result.startsWith(`${a.battingTeam} won by ${a.runs - b.runs} run`));
  }
});

test('a wicket off a free hit can only be a run out', () => {
  for (const balls of games) {
    let freeHit = false;
    for (const b of balls) {
      if (freeHit && b.isWicket) assert.equal(b.wicket.kind, 'run out');
      freeHit = !b.inningsEnd && (b.extraType === 'noball' || (freeHit && !b.isLegal));
    }
  }
});
