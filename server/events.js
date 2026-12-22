// Everything that happens because balls were bowled. None of it is awaited by the live feed.
import { waitUntil } from '@vercel/functions';
import { publish } from './bus.js';
import { writeCommentary } from './commentary.js';
import { broadcast, ingest } from './hub.js';
import { leaderboard } from './match.js';
import { pushWicket } from './push.js';
import { writeSummary } from './summary.js';

const background = (promise) =>
  waitUntil(promise.catch((err) => console.error('background job failed:', err.message)));

export async function announce(matchId, message) {
  broadcast(matchId, message);
  await publish(matchId, message);
}

export function afterBalls(matchId, { balls, scored }) {
  if (!balls.length) return;
  background((async () => {
    if (balls.length <= 3) for (const ball of balls) await publish(matchId, ball);
    else await publish(matchId, { type: 'sync', lastSeq: balls.at(-1).seq });
  })());
  background(writeCommentary(matchId, (lines) => announce(matchId, { type: 'commentary', lines })));
  if (scored) {
    background(leaderboard(matchId, 10).then((rows) => announce(matchId, { type: 'leaderboard', leaderboard: rows })));
  }
  for (const ball of balls.filter((b) => b.inningsEnd)) {
    background(writeSummary(matchId, ball).then((summary) => summary && announce(matchId, { type: 'summary', summary })));
  }
  const wicket = balls.findLast((b) => b.isWicket);
  if (wicket && balls.length <= 3) background(pushWicket(matchId, wicket));
}

/** For plain HTTP requests: bowl anything due, then tell everyone. */
export async function publishAdvance(matchId, result) {
  await ingest(matchId, result.balls, result.lastSeq);
  afterBalls(matchId, result);
}
