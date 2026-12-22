import { OVERS } from '../shared/cricket.js';

const LINK = { live: 'Live', connecting: 'Connecting', reconnecting: 'Reconnecting', offline: 'Offline' };
export const kind = (s) => (s === 'W' ? 'wicket' : /^[46]$/.test(s) ? 'boundary' : s === '•' ? 'dot' : /[a-z]/.test(s) ? 'extra' : 'run');

export const BallChip = ({ s }) => <span className={`chip ${kind(s)}`}>{s}</span>;

export function Scoreboard({ match, innings, last }) {
  if (!last) {
    return (
      <div className="board" aria-busy={match.phase === 'loading'}>
        <p className="board-empty">{match.phase === 'loading' ? 'Fetching the score…' : match.phase === 'error' ? 'No score to show' : 'Waiting for the first ball'}</p>
      </div>
    );
  }
  const now = innings.at(-1);
  const over = now.overs.at(-1);
  const striker = now.batters.find((p) => p.name === (now.striker ?? last.batter));
  const other = now.batters.find((p) => p.name === now.nonStriker);
  const bowler = now.bowlers.find((p) => p.name === now.bowler);
  const left = OVERS * 6 - now.legalBalls;
  const need = now.target ? now.target - now.runs : null;
  const chase = last.result ? last.result
    : last.inningsEnd ? `${now.bowlingTeam} need ${now.runs + 1} to win`
      : need ? `Need ${need} from ${left} balls, ${((need * 6) / left).toFixed(2)} an over`
        : match.lastResult ? `Last match: ${match.lastResult}` : `First innings of match ${last.game}`;
  const important = last.isWicket || last.overEnd;

  return (
    <div className="board">
      <div className="board-main">
        <div>
          <p className="team">{now.battingTeam}</p>
          <p className="score"><b key={`${now.runs}/${now.wickets}`}>{now.runs}<i>/</i>{now.wickets}</b><span>{now.overs_text}<small> ov</small></span></p>
        </div>
        <dl className="rates">
          <div><dt>Run rate</dt><dd>{now.runRate.toFixed(2)}</dd></div>
          <div><dt>{now.target ? 'Target' : 'Extras'}</dt><dd>{now.target ?? now.extras.total}</dd></div>
        </dl>
      </div>
      <p className="chase">{chase}</p>
      <div className="crease">
        <p>{striker && <><b>{striker.name}*</b> {striker.runs} ({striker.balls})</>}</p>
        <p>{other && <><b>{other.name}</b> {other.runs} ({other.balls})</>}</p>
        <p>{bowler && <><b>{bowler.name}</b> {bowler.wickets}/{bowler.runs} ({bowler.overs})</>}</p>
      </div>
      <div className="over">
        <span className={`link ${match.link}`}>{LINK[match.link]}</span>
        <ol aria-label={`Over ${over.over} so far`}>
          {over.balls.map((s, i) => <li key={`${over.over}-${i}`}><BallChip s={s} /></li>)}
        </ol>
        <span className="over-total">Over {over.over}: <b>{over.runs}</b></span>
      </div>
      {match.link === 'offline' && <p className="offline-note">You're offline. This is the last score saved on this device, at {now.overs_text} overs.</p>}
      {/* Screen readers hear wickets and the end of each over, not every ball. */}
      <p className="sr" aria-live="polite">{important ? `${last.isWicket ? `Wicket. ${last.wicket.out} ${last.wicket.text}. ` : ''}${now.battingTeam} ${now.runs} for ${now.wickets} after ${now.overs_text} overs.` : ''}</p>
    </div>
  );
}
