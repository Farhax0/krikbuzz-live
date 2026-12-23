import { runRate } from '../shared/cricket.js';

/** "12.3" -> 75 balls. Null when it isn't a real overs figure (12.7 doesn't exist). */
export function ballsFrom(overs) {
  const m = /^(\d{1,3})(?:\.([0-5]))?$/.exec(String(overs).trim());
  return m ? Number(m[1]) * 6 + Number(m[2] ?? 0) : null;
}
const whole = (value) => (/^\d{1,4}$/.test(String(value).trim()) ? Number(value) : null);
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function describeChase({ runs, overs, target, total }) {
  const scored = whole(runs);
  const balls = ballsFrom(overs);
  if (scored === null) return 'Enter the runs scored as a whole number.';
  if (balls === null) return 'Enter overs like 12 or 12.3. The part after the point is balls, from 0 to 5.';
  if (!balls) return 'Enter at least one ball bowled, such as 0.1 overs.';
  const now = `Current run rate ${runRate(scored, balls).toFixed(2)}.`;
  if (!String(target).trim()) return now;
  const goal = whole(target);
  const quota = whole(total);
  if (!goal) return `${now} Enter the target as a whole number to see the required rate.`;
  if (!quota) return `${now} Enter the overs in the innings, such as 20 or 50.`;
  if (scored >= goal) return `${now} Target reached.`;
  const left = quota * 6 - balls;
  if (left <= 0) return `${now} No balls are left, ${count(goal - scored, 'run')} short of the target.`;
  return `${now} Needs ${count(goal - scored, 'run')} from ${count(left, 'ball')}, a required run rate of ${runRate(goal - scored, left).toFixed(2)}.`;
}
