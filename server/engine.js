// The ball simulator. bowl(state, rng) is pure: it returns the next delivery and
// the next state, so it can be tested over thousands of seeded matches.
import { OVERS, oversText, runRate } from '../shared/cricket.js';

// Every team and player here is invented.
export const TEAMS = [
  {
    name: 'Mumbai Mariners', short: 'MUM',
    players: ['Arnav Kelkar', 'Rohan Bhide', 'Veer Salgaonkar', 'Ishaan Tandel', 'Kabir Mhatre', 'Devansh Rane',
      'Parth Gokhale', 'Neel Sawant', 'Yash Khopkar', 'Omkar Dhuri', 'Sahil Pednekar'],
  },
  {
    name: 'Chennai Cyclones', short: 'CHE',
    players: ['Aditya Raghunathan', 'Karthik Selvan', 'Nikhil Murugesan', 'Pranav Iyengar', 'Surya Velan', 'Harish Kannan',
      'Vikram Anbu', 'Ashwin Thiru', 'Gokul Raman', 'Dinesh Perumal', 'Bala Manickam'],
  },
];
const BOWLERS_FROM = 5; // players 6-11 bowl
const FIELDING = ['caught', 'caught', 'caught', 'bowled', 'bowled', 'lbw', 'run out', 'stumped'];

const pick = (rng, list) => list[Math.floor(rng() * list.length)];

export function newInnings(game, innings, target = null) {
  const batting = (game + innings) % 2; // sides alternate batting first from game to game
  return {
    game, innings, target, batting, runs: 0, wickets: 0, legal: 0, overRuns: 0,
    striker: 0, nonStriker: 1, nextBatter: 2, bowler: null, prevBowler: null, spells: {},
    freeHit: false, done: false, gameDone: false,
  };
}

function chooseBowler(state, rng) {
  const options = [];
  for (let i = BOWLERS_FROM; i < 11; i++) {
    const bowled = state.spells[i] ?? 0;
    if (i !== state.prevBowler && bowled < OVERS / 5) options.push({ i, bowled });
  }
  // Prefer bowlers with overs in hand, so the captain never runs out of legal options.
  options.sort((a, b) => a.bowled - b.bowled);
  return pick(rng, options.slice(0, 3)).i;
}

function deliver(state, rng) {
  const x = rng();
  if (x < 0.03) return { extraType: 'wide', extras: rng() < 0.06 ? 5 : 1, batRuns: 0 };
  if (x < 0.036) return { extraType: 'noball', extras: 1, batRuns: pick(rng, [0, 1, 4, 6]) };
  if (x < 0.044) return { extraType: 'bye', extras: pick(rng, [1, 1, 4]), batRuns: 0 };
  if (x < 0.058) return { extraType: 'legbye', extras: 1, batRuns: 0 };
  const y = rng();
  const tail = state.striker >= 7;
  const wicket = tail ? 0.1 : 0.05;
  if (y < wicket) return { wicket: state.freeHit ? 'run out' : pick(rng, FIELDING), extras: 0, batRuns: 0 };
  const table = tail
    ? [[0.5, 0], [0.86, 1], [0.91, 2], [0.97, 4], [1, 6]]
    : [[0.33, 0], [0.7, 1], [0.78, 2], [0.785, 3], [0.93, 4], [1, 6]];
  const z = rng();
  return { extras: 0, batRuns: table.find(([p]) => z < p)[1] };
}

export function bowl(prev, rng = Math.random) {
  const s = structuredClone(
    !prev ? newInnings(1, 1)
      : prev.gameDone ? newInnings(prev.game + 1, 1)
        : prev.done ? newInnings(prev.game, 2, prev.runs + 1)
          : prev,
  );
  const batTeam = TEAMS[s.batting];
  const bowlTeam = TEAMS[1 - s.batting];
  if (s.bowler === null) s.bowler = chooseBowler(s, rng);

  const over = Math.floor(s.legal / 6) + 1;
  const ballInOver = (s.legal % 6) + 1;
  const d = deliver(s, rng);
  const isLegal = d.extraType !== 'wide' && d.extraType !== 'noball';
  const runs = d.batRuns + d.extras;
  const batter = batTeam.players[s.striker];
  const nonStriker = batTeam.players[s.nonStriker];
  const bowler = bowlTeam.players[s.bowler];

  s.runs += runs;
  s.overRuns += runs;
  if (isLegal) s.legal += 1;

  let wicket = null;
  if (d.wicket) {
    const fielder = d.wicket === 'stumped' ? bowlTeam.players[2]
      : pick(rng, bowlTeam.players.filter((p) => p !== bowler));
    const text = {
      caught: `c ${fielder} b ${bowler}`, bowled: `b ${bowler}`, lbw: `lbw b ${bowler}`,
      stumped: `st ${fielder} b ${bowler}`, 'run out': `run out (${fielder})`,
    }[d.wicket];
    wicket = { kind: d.wicket, out: batter, fielder: ['bowled', 'lbw'].includes(d.wicket) ? null : fielder, text };
    s.wickets += 1;
    s.striker = s.nextBatter;
    s.nextBatter += 1;
  }

  // Batters cross on odd runs actually run; the wide and no-ball penalty itself isn't run.
  const run = d.extraType === 'wide' ? 0 : d.extraType === 'noball' ? d.batRuns : runs;
  if (run % 2 === 1) [s.striker, s.nonStriker] = [s.nonStriker, s.striker];
  s.freeHit = d.extraType === 'noball' || (s.freeHit && !isLegal);

  const chased = s.target !== null && s.runs >= s.target;
  s.done = s.wickets === 10 || s.legal === OVERS * 6 || chased;
  s.gameDone = s.done && s.innings === 2;
  const overEnd = s.done || (isLegal && s.legal % 6 === 0);
  const overRuns = s.overRuns;

  let result = null;
  if (s.gameDone) {
    const left = 10 - s.wickets;
    const margin = s.target - 1 - s.runs;
    result = chased ? `${batTeam.name} won by ${left} wicket${left === 1 ? '' : 's'}`
      : margin === 0 ? 'Match tied'
        : `${bowlTeam.name} won by ${margin} run${margin === 1 ? '' : 's'}`;
  }
  if (overEnd && !s.done) {
    s.spells[s.bowler] = (s.spells[s.bowler] ?? 0) + 1;
    s.prevBowler = s.bowler;
    s.bowler = null;
    s.overRuns = 0;
    [s.striker, s.nonStriker] = [s.nonStriker, s.striker];
  }

  const ball = {
    type: 'ball', game: s.game, innings: s.innings, over, ballInOver, label: `${over - 1}.${ballInOver}`,
    battingTeam: batTeam.name, bowlingTeam: bowlTeam.name, batter, nonStriker, bowler,
    runs, batRuns: d.batRuns, extras: d.extras, extraType: d.extraType ?? null,
    isLegal, isWicket: Boolean(wicket), wicket,
    score: {
      runs: s.runs, wickets: s.wickets, legalBalls: s.legal,
      overs: oversText(s.legal), runRate: runRate(s.runs, s.legal),
    },
    target: s.target, overEnd, overRuns: overEnd ? overRuns : null,
    inningsEnd: s.done, gameEnd: s.gameDone, result,
    next: s.done ? null : { striker: batTeam.players[s.striker], nonStriker: batTeam.players[s.nonStriker] },
  };
  return { ball, state: s };
}

/** Small seeded generator for repeatable tests. */
export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
