import assert from 'node:assert/strict';
import test from 'node:test';
import { bucketOf, isOverLocked, nextOver, oversText, pointsFor, runRate } from '../../shared/cricket.js';

test('buckets split at 5/6 and 10/11', () => {
  assert.deepEqual([0, 5, 6, 10, 11, 36].map(bucketOf), ['0-5', '0-5', '6-10', '6-10', '11+', '11+']);
});

test('10 for the right bucket, 3 for the neighbour, 0 for two away', () => {
  assert.deepEqual(['0-5', '6-10', '11+'].map((b) => pointsFor(b, 4)), [10, 3, 0]);
  assert.deepEqual(['0-5', '6-10', '11+'].map((b) => pointsFor(b, 8)), [3, 10, 3]);
  assert.deepEqual(['0-5', '6-10', '11+'].map((b) => pointsFor(b, 15)), [0, 3, 10]);
});

test('an over locks the moment its first ball is bowled', () => {
  const last = { game: 1, innings: 1, over: 4 };
  assert.equal(isOverLocked(last, 1, 3), true);
  assert.equal(isOverLocked(last, 1, 4), true);
  assert.equal(isOverLocked(last, 1, 5), false);
  assert.equal(isOverLocked(last, 2, 1), false);
  assert.equal(isOverLocked({ game: 1, innings: 2, over: 1 }, 1, 20), true);
  assert.equal(isOverLocked({ game: 1, innings: 1, over: 15, inningsEnd: true }, 1, 16), true);
});

test('next over moves through the innings and into the next match', () => {
  assert.deepEqual(nextOver(null), { game: 1, innings: 1, over: 1 });
  assert.deepEqual(nextOver({ game: 1, innings: 1, over: 20 }), { game: 1, innings: 2, over: 1 });
  assert.equal(nextOver({ game: 1, innings: 2, over: 20 }), null);
  assert.deepEqual(nextOver({ game: 1, innings: 2, over: 20, inningsEnd: true, gameEnd: true }), { game: 2, innings: 1, over: 1 });
});

test('overs and run rate count legal balls', () => {
  assert.equal(oversText(75), '12.3');
  assert.equal(runRate(100, 75), 8);
  assert.equal(runRate(5, 0), 0);
});
