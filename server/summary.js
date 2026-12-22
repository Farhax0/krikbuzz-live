// Innings summary with three highlights. Facts are computed; a model may only rephrase them.
import { scorecard } from '../shared/cricket.js';
import { query } from './db.js';
import { isGrounded, numbersIn, playersIn } from './grounding.js';
import { askJson } from './llm.js';

export function summaryFacts(inn) {
  const bat = [...inn.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
  const bowl = [...inn.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  const over = [...inn.overs].sort((a, b) => b.runs - a.runs)[0];
  return {
    headline: `${inn.battingTeam} finish on ${inn.runs}/${inn.wickets} in ${inn.overs_text} overs.${inn.result ? ` ${inn.result}.` : ''}`,
    highlights: [
      `${bat.name} top-scored with ${bat.runs} off ${bat.balls} balls, with ${bat.fours} fours and ${bat.sixes} sixes.`,
      `${bowl.name} led the bowling with ${bowl.wickets}/${bowl.runs} from ${bowl.overs} overs.`,
      `Over ${over.over}, bowled by ${over.bowler}, was the most expensive at ${over.runs} runs.`,
    ],
  };
}

const SYSTEM = `Rewrite this cricket innings summary with more energy. Keep every fact and number exactly as given and add none.
Reply with JSON only: {"headline":"...","highlights":["...","...","..."]}, each item one sentence, in the same order.`;

export async function writeSummary(matchId, ball) {
  const { rows } = await query(
    `select data from balls where match_id = $1 and game = $2 and seq <= $3 and (data->>'innings')::int = $4 order by seq`,
    [matchId, ball.game, ball.seq, ball.innings]);
  const inn = scorecard(rows.map((r) => r.data))[0];
  if (!inn) return null;
  const facts = summaryFacts(inn);
  const reply = await askJson(SYSTEM, JSON.stringify(facts));
  // Each sentence is checked against its own source sentence, not the summary as a whole.
  const same = (text, source) => typeof text === 'string' && text.length < 260
    && isGrounded(text, numbersIn(source), playersIn(source));
  const good = same(reply?.headline, facts.headline) && Array.isArray(reply.highlights) && reply.highlights.length === 3
    && reply.highlights.every((h, i) => same(h, facts.highlights[i]));
  const data = good
    ? { headline: reply.headline, highlights: reply.highlights, source: 'ai' }
    : { ...facts, source: 'template' };
  await query(`insert into summaries (match_id, game, innings, data) values ($1,$2,$3,$4)
    on conflict (match_id, game, innings) do update set data = excluded.data`, [matchId, ball.game, ball.innings, data]);
  return { game: ball.game, innings: ball.innings, ...data };
}
