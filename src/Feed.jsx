import { useState } from 'react';
import { symbol } from '../shared/cricket.js';
import { BallChip } from './Scoreboard.jsx';

function Summary({ summary }) {
  return (
    <li className="summary">
      <h3>{summary.innings === 1 ? 'First innings' : 'Second innings'} summary</h3>
      <p>{summary.headline}</p>
      <ul>{summary.highlights.map((h) => <li key={h}>{h}</li>)}</ul>
    </li>
  );
}

export function Feed({ match }) {
  const [shown, setShown] = useState(30);
  if (match.phase === 'loading') {
    return <ul className="feed" aria-label="Loading commentary">{Array.from({ length: 6 }, (_, i) => <li key={i} className="skeleton" />)}</ul>;
  }
  if (!match.balls.length) return <p className="empty">No ball has been bowled yet. Commentary starts with the first one.</p>;
  const recent = match.balls.slice(-shown).reverse();
  return (
    <>
      <ol className="feed" aria-label="Ball by ball, newest first">
        {recent.map((b) => (
          <FeedItem key={b.seq} ball={b} summary={b.inningsEnd && match.summaries.find((s) => s.innings === b.innings)} />
        ))}
      </ol>
      {match.balls.length > shown && <button className="more" onClick={() => setShown(shown + 60)}>Show earlier balls</button>}
    </>
  );
}

function FeedItem({ ball: b, summary }) {
  return (
    <>
      {summary && <Summary summary={summary} />}
      {b.overEnd && (
        <li className="over-end">
          <b>End of over {b.over}</b><span>{b.overRuns} runs</span><span>{b.battingTeam} {b.score.runs}/{b.score.wickets}</span>
        </li>
      )}
      <li className={`ball ${b.isWicket ? 'is-wicket' : ''}`}>
        <span className="when">{b.label}</span>
        <BallChip s={symbol(b)} />
        <div>
          <p className="who">{b.bowler} to {b.batter}</p>
          <p>{b.commentary}</p>
        </div>
      </li>
    </>
  );
}
