// Pure cricket maths. Shared by the server, the web client and the tests, so
// every scorecard anywhere is derived from the same ball log by the same code.

export const OVERS = 20;
export const BUCKETS = ['0-5', '6-10', '11+'];

export const oversText = (legalBalls) => `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;

export const runRate = (runs, legalBalls) =>
  legalBalls ? Math.round((runs * 600) / legalBalls) / 100 : 0;

export const bucketOf = (runs) => (runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+');

/** 10 for the right bucket, 3 for the neighbouring one, 0 otherwise. */
export function pointsFor(bucket, runs) {
  const distance = Math.abs(BUCKETS.indexOf(bucket) - BUCKETS.indexOf(bucketOf(runs)));
  return distance === 0 ? 10 : distance === 1 ? 3 : 0;
}

/** The next over a fan may predict, given the latest ball. Null when there is none. */
export function nextOver(last) {
  if (!last || last.gameEnd) return { game: (last?.game ?? 0) + 1, innings: 1, over: 1 };
  if (last.inningsEnd) return { game: last.game, innings: 2, over: 1 };
  if (last.over < OVERS) return { game: last.game, innings: last.innings, over: last.over + 1 };
  return last.innings === 1 ? { game: last.game, innings: 2, over: 1 } : null;
}

/** Has this over already started (or can it no longer happen)? */
export function isOverLocked(last, innings, over) {
  if (!last || last.gameEnd) return innings !== 1;
  if (innings !== last.innings) return innings < last.innings;
  return last.inningsEnd || over <= last.over;
}

/** One- or two-character symbol for a delivery, as on a scorer's sheet. */
export function symbol(ball) {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'wide') return ball.runs > 1 ? `${ball.runs}wd` : 'wd';
  if (ball.extraType === 'noball') return ball.batRuns ? `${ball.batRuns}nb` : 'nb';
  if (ball.extraType === 'bye') return `${ball.extras}b`;
  if (ball.extraType === 'legbye') return `${ball.extras}lb`;
  return ball.runs === 0 ? '•' : String(ball.runs);
}

const strikeRate = (r, b) => (b ? Math.round((r * 1000) / b) / 10 : 0);

/** Build full innings scorecards from an ordered list of balls of ONE game. */
export function scorecard(balls) {
  const innings = [];
  for (const b of balls) {
    let inn = innings.find((i) => i.innings === b.innings);
    if (!inn) {
      inn = {
        innings: b.innings, battingTeam: b.battingTeam, bowlingTeam: b.bowlingTeam,
        target: b.target ?? null, runs: 0, wickets: 0, legalBalls: 0,
        extras: { total: 0, wide: 0, noball: 0, bye: 0, legbye: 0 },
        batters: [], bowlers: [], fallOfWickets: [], overs: [],
        partnership: { runs: 0, balls: 0 }, ended: false,
      };
      innings.push(inn);
    }
    const batter = (name) => {
      let p = inn.batters.find((x) => x.name === name);
      if (!p) inn.batters.push((p = { name, runs: 0, balls: 0, fours: 0, sixes: 0, out: null }));
      return p;
    };
    const striker = batter(b.batter);
    batter(b.nonStriker);
    let bowler = inn.bowlers.find((x) => x.name === b.bowler);
    if (!bowler) {
      inn.bowlers.push((bowler = { name: b.bowler, legalBalls: 0, runs: 0, wickets: 0, dots: 0 }));
    }
    let over = inn.overs.find((o) => o.over === b.over);
    if (!over) inn.overs.push((over = { over: b.over, bowler: b.bowler, runs: 0, wickets: 0, balls: [] }));

    inn.runs += b.runs;
    over.runs += b.runs;
    over.balls.push(symbol(b));
    inn.partnership.runs += b.runs;
    striker.runs += b.batRuns;
    if (b.extraType !== 'wide') {
      striker.balls += 1;
      inn.partnership.balls += 1;
    }
    if (b.batRuns === 4) striker.fours += 1;
    if (b.batRuns === 6) striker.sixes += 1;
    if (b.extras) {
      inn.extras.total += b.extras;
      inn.extras[b.extraType] += b.extras;
    }
    if (b.isLegal) {
      inn.legalBalls += 1;
      bowler.legalBalls += 1;
      if (b.runs === 0) bowler.dots += 1;
    }
    // Byes and leg byes are not charged to the bowler.
    bowler.runs += b.extraType === 'bye' || b.extraType === 'legbye' ? 0 : b.runs;

    if (b.isWicket) {
      inn.wickets += 1;
      over.wickets += 1;
      if (b.wicket.kind !== 'run out') bowler.wickets += 1;
      batter(b.wicket.out).out = b.wicket.text;
      inn.fallOfWickets.push({
        wicket: inn.wickets, runs: inn.runs, overs: oversText(inn.legalBalls), batter: b.wicket.out,
      });
      inn.partnership = { runs: 0, balls: 0 };
    }
    inn.striker = b.next?.striker ?? null;
    inn.nonStriker = b.next?.nonStriker ?? null;
    inn.bowler = b.bowler;
    if (inn.striker) batter(inn.striker);
    if (inn.nonStriker) batter(inn.nonStriker);
    if (b.inningsEnd) inn.ended = true;
    if (b.result) inn.result = b.result;
  }
  for (const inn of innings) {
    inn.overs_text = oversText(inn.legalBalls);
    inn.runRate = runRate(inn.runs, inn.legalBalls);
    for (const p of inn.batters) p.strikeRate = strikeRate(p.runs, p.balls);
    for (const p of inn.bowlers) {
      p.overs = oversText(p.legalBalls);
      p.economy = runRate(p.runs, p.legalBalls);
    }
  }
  return innings;
}
