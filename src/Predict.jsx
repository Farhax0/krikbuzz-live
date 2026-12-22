import { useCallback, useEffect, useState } from 'react';
import { BUCKETS, nextOver } from '../shared/cricket.js';
import { api } from './api.js';

export function Predict({ last, user, leaderboard, needLogin }) {
  const [mine, setMine] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const next = last ? nextOver(last) : null;
  const key = next && `${next.game}.${next.innings}.${next.over}`;

  const load = useCallback(() => {
    if (user) api('/matches/demo/predictions').then((r) => setMine(r.predictions)).catch(() => {});
    else setMine([]);
  }, [user]);
  useEffect(load, [load, key]);
  useEffect(() => setError(null), [key]);

  const chosen = next && mine.find((p) => p.game === next.game && p.innings === next.innings && p.over === next.over);
  const ballsLeft = !last || last.overEnd ? 0 : 6 - (last.score.legalBalls % 6);

  async function choose(bucket) {
    if (!user) return needLogin('Log in to predict the next over.');
    setBusy(true);
    setError(null);
    try {
      const { prediction } = await api('/matches/demo/predictions', { method: 'POST', body: { innings: next.innings, over: next.over, bucket } });
      setMine((all) => [prediction, ...all]);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {!last ? <p className="empty">Predictions open when the match loads.</p> : !next ? (
        <p className="empty">This is the last over. Predictions open again with the next match.</p>
      ) : (
        <div className="predict">
          <h2>Runs in over {next.over}{next.innings !== last.innings ? ' of the next innings' : ''}?</h2>
          <p className="hint">{chosen ? `You said ${chosen.bucket}. Points come when the over ends.`
            : ballsLeft ? `Locks in ${ballsLeft} ${ballsLeft === 1 ? 'ball' : 'balls'}. 10 points for the right range, 3 for the one beside it.` : 'Locks on the next ball.'}</p>
          <div className="buckets" role="group" aria-label={`Runs in over ${next.over}`}>
            {BUCKETS.map((b) => (
              <button key={b} disabled={busy || Boolean(chosen)} aria-pressed={chosen?.bucket === b} onClick={() => choose(b)}>
                <b>{b.replace('-', '–')}</b><span>runs</span>
              </button>
            ))}
          </div>
          {error && <p className="error" role="alert">{error}</p>}
        </div>
      )}
      {mine.length > 0 && (
        <>
          <h3>Your predictions</h3>
          <ul className="mine">
            {mine.slice(0, 5).map((p) => (
              <li key={p.id}>
                <span>Innings {p.innings}, over {p.over}</span><span>{p.bucket.replace('-', '–')}</span>
                <b>{p.status === 'open' ? 'Waiting' : p.status === 'void' ? 'Not bowled' : `${p.runs} runs, +${p.points}`}</b>
              </li>
            ))}
          </ul>
        </>
      )}
      <h3>Leaderboard</h3>
      {!leaderboard ? <p className="empty">Loading the leaderboard…</p> : !leaderboard.length ? (
        <p className="empty">Nobody has scored yet. Predict the next over to go top.</p>
      ) : (
        <ol className="leaders">
          {leaderboard.map((r) => (
            <li key={r.userId} className={r.userId === user?.id ? 'me' : ''}>
              <span>{r.rank}</span><span>{r.name}{r.userId === user?.id ? ' (you)' : ''}</span><span>{r.correct} of {r.predictions} right</span><b>{r.points}</b>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
