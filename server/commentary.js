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

// Only what this ball added. The running score is left out on purpose: letting it in would
// also let "third dot in a row" through whenever a 3 happens to be in the score.
const allowedNumbers = (b) => [b.runs, b.batRuns, b.extras];

// One ball's data can't support any claim about the balls before or after it.
const BEYOND_THIS_BALL = /\b(another|again|consecutive|successive|straight|in a row|back[- ]to[- ]back|yet more|still|partnership|momentum|streak|over ends|maiden|first|last|next)\b/i;
const BOWLS = '(bowls?|bowled a|delivers?|sends? down|fires? in|strays?|oversteps?|concedes?)';
const BATS = '(hits?(?! the (?:stumps|pitch|deck))|smashes?|nudges?|drives?|cuts?|pulls?|sweeps?|flicks?|defends?|scoops?|launches?|pushes|punches|clips?|works|steers?|glances?|blocks?|swings?|plays?|scores?|takes? a (single|run))';
const does = (name, verbs, text) => new RegExp(`\\b${surname(name)}(?:'s)?\\s+(?:\\w+ly\\s+)?${verbs}\\b`, 'i').test(text);

// Words that belong to one kind of dismissal. A line may only use its own kind's words.
const DISMISSAL = {
  bowled: /\b(is bowled|bowled him|clean bowled|castled|stumps|timber)\b/i, caught: /\b(caught|catch|catches|holds on)\b/i,
  lbw: /\b(lbw|leg before)\b/i, stumped: /\b(stumped|stumping|bails)\b/i, 'run out': /\brun[- ]?out\b/i,
};
const CLEARS_ROPE = /\b(stands|crowd|soar\w*|over the (rope|boundary)|sails?|out of the (park|ground))\b/i;

/** Reject a line that adds a number, a player, a role or an event the ball didn't have. */
export function acceptLine(line, b) {
  if (typeof line !== 'string') return false;
  const text = line.trim();
  if (text.length < 8 || text.length > 200 || /[\n<>]/.test(text)) return false;
  if (!b.isWicket && /\b(out!|is out|dismissed|wicket falls|departs|has to go|timber)\b/i.test(text)) return false;
  if (b.batRuns !== 6 && /\b(six|maximum)\b/i.test(text)) return false;
  if (b.batRuns !== 4 && b.extras !== 4 && b.extras !== 5 && /\bfour\b/i.test(text)) return false;
  if (b.isWicket && Object.entries(DISMISSAL).some(([kind, words]) => kind !== b.wicket.kind && words.test(text))) return false;
  if (b.batRuns !== 6 && CLEARS_ROPE.test(text)) return false;
  if (does(b.batter, 'keeps? it tight', text)) return false;
  if (BEYOND_THIS_BALL.test(text)) return false;
  if (does(b.batter, BOWLS, text) || does(b.nonStriker, BOWLS, text)) return false;
  if (does(b.bowler, BATS, text) || does(b.nonStriker, BATS, text)) return false;
  const people = [b.batter, b.nonStriker, b.bowler, b.wicket?.fielder].filter(Boolean);
  return isGrounded(text, allowedNumbers(b), people);
}

const SYSTEM = `You write live cricket commentary. For each ball write ONE vivid, varied sentence of 8 to 18 words.
"batter" is batting and "bowler" is bowling. Never swap them.
Each ball stands alone: never mention the score, earlier or later balls, sequences, milestones, records, speeds or other players.
Use only the facts given. Do not invent a field position, a fielder or a number. A four runs along the ground; only a six clears the rope. Describe only the kind of wicket given: an lbw hits the pad, not the stumps.
Example: {"seq":7,"batter":"Rane","bowler":"Anbu","result":"4 runs off the bat"} -> "Rane leans into the drive and it races away off Anbu for four!"
Reply with JSON only: {"lines":[{"seq":<seq>,"text":"..."}]}`;

const describe = (b) => (b.isWicket ? `WICKET: ${b.wicket.kind}${b.wicket.fielder ? `, fielder ${surname(b.wicket.fielder)}` : ''}`
  : b.extraType ? `${b.extraType}, ${b.extras} extra${b.batRuns ? ` plus ${b.batRuns} off the bat` : ''}`
    : b.runs ? `${b.runs} run${b.runs === 1 ? '' : 's'} off the bat` : 'no run');

const lastRun = new Map();
const GAP_MS = Number(process.env.COMMENTARY_GAP_MS ?? 9000); // batches calls to respect free-tier limits

export async function writeCommentary(matchId, onLines) {
  if (!llmStatus().provider) return;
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
  const facts = rows.map(({ data: b }) => ({ seq: b.seq, batter: surname(b.batter), bowler: surname(b.bowler), result: describe(b) }));
  const reply = await askJson(SYSTEM, JSON.stringify(facts), { maxTokens: 1200, timeoutMs: 9000, light: true });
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
