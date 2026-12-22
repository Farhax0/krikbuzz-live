// One line per ball. A template line is stored with the ball itself, so the feed never
// waits; a model then rewrites it in the background, and only a grounded line replaces it.
import { query } from './db.js';
import { isGrounded } from './grounding.js';
import { askJson, llmStatus } from './llm.js';

const surname = (name) => name.split(' ').at(-1);
const choose = (ball, lines) => lines[ball.seq % lines.length];

export function templateLine(b) {
  const bat = surname(b.batter);
  const bowl = surname(b.bowler);
  const run = (n) => `${n} run${n === 1 ? '' : 's'}`;
  if (b.isWicket) {
    return {
      caught: `${bat} hits it in the air and ${b.wicket.fielder} holds the catch. ${bowl} strikes!`,
      bowled: `Through the gate! ${bowl} hits the stumps and ${bat} has to go.`,
      lbw: `Struck in front, and up goes the finger. ${bat} is lbw to ${bowl}.`,
      stumped: `${bat} is out of the crease and ${b.wicket.fielder} whips the bails off. Stumped!`,
      'run out': `Mix-up in the middle! ${bat} is short of the crease, run out by ${b.wicket.fielder}.`,
    }[b.wicket.kind];
  }
  if (b.extraType === 'wide') return b.runs > 1 ? `Wide down the leg side and away to the rope: ${b.runs} wides.` : `${bowl} strays too wide, and the umpire signals it.`;
  if (b.extraType === 'noball') return b.batRuns ? `No-ball, and ${bat} takes ${b.batRuns} off it. Free hit to come.` : `${bowl} oversteps. No-ball, free hit to come.`;
  if (b.extraType === 'bye') return `Past everyone, and they pick up ${b.extras} in byes.`;
  if (b.extraType === 'legbye') return `Off the pads, and they scamper a leg bye.`;
  if (b.batRuns === 6) return choose(b, [`${bat} launches ${bowl} over the rope for SIX!`, `Clean as a whistle. ${bat} sends ${bowl} into the stands for SIX!`, `Up, up and away! SIX for ${bat}.`]);
  if (b.batRuns === 4) return choose(b, [`${bat} finds the gap and it races away for FOUR.`, `Cracked through the field! FOUR to ${bat}.`, `${bowl} offers width and ${bat} puts it away for FOUR.`]);
  if (b.batRuns === 0) return choose(b, [`${bowl} keeps it tight. No run.`, `Defended by ${bat}, no run.`, `${bat} swings and misses. Dot ball.`]);
  return choose(b, [`${bat} works it into the gap for ${run(b.batRuns)}.`, `Pushed away by ${bat}, and they take ${run(b.batRuns)}.`]);
}

const allowedNumbers = (b) => [b.runs, b.batRuns, b.extras, b.score.runs, b.score.wickets, b.over, b.score.overs, b.label,
  ...(b.target ? [b.target, Math.max(0, b.target - b.score.runs)] : [])];

/** Reject a line that adds a number, a player, or an event the ball didn't have. */
export function acceptLine(line, b) {
  if (typeof line !== 'string') return false;
  const text = line.trim();
  if (text.length < 8 || text.length > 200 || /[\n<>]/.test(text)) return false;
  if (!b.isWicket && /\b(out!|is out|dismissed|wicket falls|departs|has to go|timber)\b/i.test(text)) return false;
  if (b.batRuns !== 6 && /\b(six|maximum)\b/i.test(text)) return false;
  if (b.batRuns !== 4 && b.extras !== 4 && b.extras !== 5 && /\bfour\b/i.test(text)) return false;
  const people = [b.batter, b.nonStriker, b.bowler, b.wicket?.fielder].filter(Boolean);
  return isGrounded(text, allowedNumbers(b), people);
}

const SYSTEM = `You write live cricket commentary. For each ball in the JSON input write ONE vivid sentence of at most 20 words.
Use only facts in that ball's data. Never state a number that is not in it, never mention milestones, averages, records, speeds or other players, and never predict.
Reply with JSON only: {"lines":[{"seq":<seq>,"text":"..."}]}`;

const lastRun = new Map();
const GAP_MS = Number(process.env.COMMENTARY_GAP_MS ?? 4500); // batches calls to respect free-tier limits

export async function writeCommentary(matchId, onLines) {
  if (!llmStatus().available) return;
  if (Date.now() - (lastRun.get(matchId) ?? 0) < GAP_MS) return;
  lastRun.set(matchId, Date.now());
  // Claiming rows keeps two instances from paying for the same ball.
  const { rows } = await query(
    `update balls set claimed_at = clock_timestamp() where match_id = $1 and seq in (
       select seq from balls where match_id = $1 and commentary_source = 'template'
         and seq > (select last_seq from matches where id = $1) - 40
         and (claimed_at is null or claimed_at < clock_timestamp() - interval '30 seconds')
       order by seq desc limit 6 for update skip locked)
     returning seq, data`, [matchId]);
  if (!rows.length) return;
  const facts = rows.map(({ data: b }) => ({
    seq: b.seq, over: b.label, batter: b.batter, bowler: b.bowler, runsOffBat: b.batRuns, extras: b.extras,
    extraType: b.extraType, wicket: b.wicket && { kind: b.wicket.kind, fielder: b.wicket.fielder },
    score: `${b.score.runs}/${b.score.wickets}`, target: b.target,
  }));
  const reply = await askJson(SYSTEM, JSON.stringify(facts), { maxTokens: 1200, timeoutMs: 9000 });
  const lines = [];
  for (const line of Array.isArray(reply?.lines) ? reply.lines : []) {
    const ball = rows.find((r) => r.seq === line?.seq)?.data;
    if (ball && acceptLine(line.text, ball)) lines.push({ seq: ball.seq, text: line.text.trim() });
  }
  if (!lines.length) return;
  await query(
    `update balls b set commentary = x.text, commentary_source = 'ai'
     from jsonb_to_recordset($2::jsonb) as x(seq int, text text) where b.match_id = $1 and b.seq = x.seq`,
    [matchId, JSON.stringify(lines)]);
  await onLines(lines);
}
