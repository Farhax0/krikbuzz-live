// The match clock. There is no always-on simulator process: a match row says when
// the next ball is due, and whichever instance notices first bowls it while holding
// the row lock. Two instances can never bowl the same ball, and none has to be leader.
import { BUCKETS, isOverLocked, pointsFor } from '../shared/cricket.js';
import { templateLine } from './commentary.js';
import { query, tx } from './db.js';
import { bowl } from './engine.js';
import { HttpError } from './errors.js';

const MAX_CATCH_UP = 60; // balls bowled at once after a quiet spell
const GAMES_KEPT = 6; // finished demo games kept for replay

const shape = (row) => ({
  ...row.data, seq: row.seq, commentary: row.commentary, commentarySource: row.commentary_source,
});

export async function getMatch(id) {
  const { rows } = await query('select * from matches where id = $1', [id]);
  if (!rows[0]) throw new HttpError(404, 'Match not found');
  return rows[0];
}

export async function ballsSince(id, since, client = { query }) {
  const { rows } = await client.query(
    'select seq, data, commentary, commentary_source from balls where match_id = $1 and seq > $2 order by seq', [id, since]);
  return rows.map(shape);
}

export const currentGameBalls = async (id) => {
  const match = await getMatch(id);
  return ballsSince(id, match.game_start_seq - 1);
};

/**
 * Bowl whatever is due. `force` bowls that many balls immediately (admin only).
 * Returns the new balls plus when the next one is due.
 */
export async function advance(id, { force = 0 } = {}) {
  return tx(async (c) => {
    const { rows } = await c.query(
      `select *, extract(epoch from (clock_timestamp() - next_due)) * 1000 as late_ms
       from matches where id = $1 for update`, [id]);
    const match = rows[0];
    if (!match) throw new HttpError(404, 'Match not found');

    const late = Number(match.late_ms);
    const due = match.auto && late >= 0 ? Math.floor(late / match.interval_ms) + 1 : 0;
    const count = force || Math.min(due, MAX_CATCH_UP);
    const dueInMs = match.auto ? Math.max(0, -late) : null;
    if (!count) return { balls: [], lastSeq: match.last_seq, dueInMs };

    let { state, last_seq: seq, game_start_seq: gameStart } = match;
    const now = Date.now();
    const balls = [];
    let newGame = null;
    for (let i = 0; i < count; i++) {
      const next = bowl(state);
      state = next.state;
      seq += 1;
      if (next.ball.game !== match.last_ball?.game && next.ball.innings === 1 && next.ball.label === '0.1'
        && next.ball.game !== newGame) {
        newGame = next.ball.game;
        gameStart = seq;
      }
      const ts = new Date(now - (count - 1 - i) * (force ? 0 : match.interval_ms)).toISOString();
      const ball = { ...next.ball, matchId: id, seq, ts };
      balls.push({ ...ball, commentary: templateLine(ball), commentarySource: 'template' });
    }

    await c.query(
      `insert into balls (match_id, seq, game, data, commentary)
       select $1, x.seq, x.game, x.data, x.commentary
       from jsonb_to_recordset($2::jsonb) as x(seq int, game int, data jsonb, commentary text)`,
      [id, JSON.stringify(balls.map(({ commentary, commentarySource, ...data }) =>
        ({ seq: data.seq, game: data.game, data, commentary })))]);

    let scored = false;
    for (const ball of balls) {
      if (ball.overEnd) scored = (await scoreOver(c, id, ball)) || scored;
    }

    // After a short backlog keep the rhythm; after a long one restart the clock from now.
    await c.query(
      `update matches set state = $2, last_ball = $3, last_seq = $4, game_start_seq = $5,
         next_due = case when $6 then next_due + make_interval(secs => $7)
                         else clock_timestamp() + make_interval(secs => $8) end
       where id = $1`,
      [id, state, balls.at(-1), seq, gameStart, !force && due <= MAX_CATCH_UP,
        (count * match.interval_ms) / 1000, match.interval_ms / 1000]);

    if (newGame && match.auto) {
      await c.query('delete from balls where match_id = $1 and game <= $2', [id, newGame - GAMES_KEPT]);
      await c.query("delete from rate_hits where at < now() - interval '1 hour'");
      await c.query('delete from summaries where match_id = $1 and game <= $2', [id, newGame - GAMES_KEPT]);
    }
    return { balls, lastSeq: seq, dueInMs: match.interval_ms, scored };
  });
}

async function scoreOver(c, id, ball) {
  const points = BUCKETS.map((b) => pointsFor(b, ball.overRuns));
  const { rowCount } = await c.query(
    `update predictions set status = 'scored', runs = $5,
       points = case bucket when '0-5' then $6::int when '6-10' then $7::int else $8::int end
     where match_id = $1 and game = $2 and innings = $3 and over = $4 and status = 'open'`,
    [id, ball.game, ball.innings, ball.over, ball.overRuns, ...points]);
  let voided = 0;
  if (ball.inningsEnd) {
    // Overs that were never bowled can't be scored.
    voided = (await c.query(
      `update predictions set status = 'void'
       where match_id = $1 and game = $2 and innings <= $3 and status = 'open'`, [id, ball.game, ball.innings])).rowCount;
  }
  return rowCount + voided > 0;
}

export async function predict(id, userId, { innings, over, bucket }) {
  if (![1, 2].includes(innings)) throw new HttpError(400, 'innings must be 1 or 2');
  if (!Number.isInteger(over) || over < 1 || over > 20) throw new HttpError(400, 'over must be a whole number from 1 to 20');
  if (!BUCKETS.includes(bucket)) throw new HttpError(400, 'bucket must be 0-5, 6-10 or 11+');
  return tx(async (c) => {
    // Sharing the row lock with advance() means an over can't start while we decide.
    const { rows } = await c.query('select last_ball from matches where id = $1 for share', [id]);
    if (!rows[0]) throw new HttpError(404, 'Match not found');
    const last = rows[0].last_ball;
    if (isOverLocked(last, innings, over)) throw new HttpError(409, 'That over has already started, so predictions are locked');
    const game = !last ? 1 : last.gameEnd ? last.game + 1 : last.game;
    const saved = await c.query(
      `insert into predictions (match_id, user_id, game, innings, over, bucket) values ($1,$2,$3,$4,$5,$6)
       on conflict do nothing returning id, game, innings, over, bucket, status, points`,
      [id, userId, game, innings, over, bucket]);
    if (!saved.rowCount) throw new HttpError(409, 'You have already predicted this over');
    return saved.rows[0];
  });
}

export async function myPredictions(id, userId) {
  const { rows } = await query(
    `select id, game, innings, over, bucket, status, runs, points from predictions
     where match_id = $1 and user_id = $2 order by id desc limit 30`, [id, userId]);
  return rows;
}

export async function leaderboard(id, limit = 20) {
  const { rows } = await query(
    `select rank() over (order by sum(p.points) desc)::int as rank, u.id as "userId", u.name,
            sum(p.points)::int as points,
            count(*) filter (where p.points = 10)::int as correct,
            count(*)::int as predictions
     from predictions p join users u on u.id = p.user_id
     where p.match_id = $1 and p.status = 'scored'
     group by u.id, u.name order by points desc, correct desc, u.name limit $2`, [id, limit]);
  return rows;
}

export async function summaries(id, game) {
  const { rows } = await query(
    'select game, innings, data from summaries where match_id = $1 and game = $2 order by innings', [id, game]);
  return rows.map((r) => ({ game: r.game, innings: r.innings, ...r.data }));
}
