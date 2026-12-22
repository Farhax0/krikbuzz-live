// Checks that text written by a model contains no number or player the data doesn't have.
import { TEAMS } from './engine.js';

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const SPECIAL = {
  thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, century: 100,
  fifties: 50, fours: 4, sixes: 6, first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8,
  ninth: 9, tenth: 10, double: 2, twice: 2, triple: 3, hat: 3, duck: 0, single: 1, couple: 2, dozen: 12,
};
const ALL_PLAYERS = TEAMS.flatMap((t) => t.players);

export function numbersIn(text) {
  const found = new Set((text.match(/\d+(?:\.\d+)?/g) ?? []).map(Number));
  for (const word of text.toLowerCase().match(/[a-z]+/g) ?? []) {
    const i = WORDS.indexOf(word);
    // "one" is usually a pronoun ("this one"), so it isn't treated as a statistic.
    if (i >= 0 && i !== 1) found.add(i);
    else if (word in SPECIAL) found.add(SPECIAL[word]);
  }
  return found;
}

export function playersIn(text) {
  const lower = text.toLowerCase();
  return ALL_PLAYERS.filter((name) =>
    name.toLowerCase().split(' ').some((part) => new RegExp(`\\b${part}\\b`).test(lower)));
}

export function isGrounded(text, allowedNumbers, allowedPlayers) {
  const numbers = new Set([...allowedNumbers].map(Number));
  return [...numbersIn(text)].every((n) => numbers.has(n))
    && playersIn(text).every((name) => allowedPlayers.includes(name));
}
