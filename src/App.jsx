import { useEffect, useMemo, useState } from 'react';
import { scorecard } from '../shared/cricket.js';
import { api, hasToken, setToken } from './api.js';
import { Ask } from './Ask.jsx';
import { AuthDialog } from './AuthDialog.jsx';
import { Chat } from './Chat.jsx';
import { Feed } from './Feed.jsx';
import { Predict } from './Predict.jsx';
import { Scoreboard } from './Scoreboard.jsx';
import { Scorecard } from './Scorecard.jsx';
import { useMatch } from './useMatch.js';
import { WicketAlerts } from './WicketAlerts.jsx';

const TABS = [['live', 'Live'], ['card', 'Scorecard'], ['predict', 'Predict'], ['chat', 'Chat'], ['ask', 'Ask']];
const MAIN = ['live', 'card'];

function Tabs({ ids, active, onPick, label, className }) {
  const tabs = TABS.filter(([id]) => ids.includes(id));
  const onKeyDown = (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    const i = tabs.findIndex(([id]) => id === active);
    const next = tabs[(i + step + tabs.length) % tabs.length][0];
    onPick(next);
    e.currentTarget.querySelector(`[data-tab="${next}"]`).focus();
  };
  return (
    <div role="tablist" aria-label={label} className={`tabs ${className}`} onKeyDown={onKeyDown}>
      {tabs.map(([id, text]) => (
        <button key={id} role="tab" data-tab={id} aria-selected={active === id} aria-controls={`panel-${id}`}
          tabIndex={active === id ? 0 : -1} onClick={() => onPick(id)}>{text}</button>
      ))}
    </div>
  );
}

export function App() {
  const match = useMatch('demo');
  const [user, setUser] = useState(null);
  const [asking, setAsking] = useState(null); // the reason we are asking someone to log in
  // Phones show one panel; wide screens show one from each side.
  const [tab, setTab] = useState('live');
  const [main, setMain] = useState('live');
  const [side, setSide] = useState('predict');
  const pick = (id) => {
    setTab(id);
    if (MAIN.includes(id)) setMain(id);
    else setSide(id);
  };

  useEffect(() => {
    if (hasToken()) api('/auth/me').then((r) => setUser(r.user)).catch(() => {});
    const out = () => setUser(null);
    window.addEventListener('signed-out', out);
    return () => window.removeEventListener('signed-out', out);
  }, []);

  const innings = useMemo(() => scorecard(match.balls), [match.balls]);
  const last = match.balls.at(-1);
  const needLogin = (why) => setAsking(why);
  const panel = (id, children) => {
    const chosen = MAIN.includes(id) ? main === id : side === id;
    return (
      <section key={id} id={`panel-${id}`} role="tabpanel" aria-label={TABS.find(([t]) => t === id)[1]}
        className={`panel ${chosen ? '' : 'off-wide'} ${tab === id ? '' : 'off-phone'}`}>{children}</section>
    );
  };

  return (
    <>
      <header className="top">
        <div className="bar">
          <h1>Krikbuzz <span>Live</span></h1>
          <WicketAlerts />
          {user ? (
            <button className="quiet" onClick={() => { setToken(null); setUser(null); }} title={`Signed in as ${user.name}`}>Log out</button>
          ) : <button className="quiet" onClick={() => needLogin('Log in to predict and chat.')}>Log in</button>}
        </div>
        <Scoreboard match={match} innings={innings} last={last} />
      </header>

      {match.phase === 'error' ? (
        <main className="message">
          <h2>The match didn't load</h2>
          <p>{match.error}</p>
          <button className="primary" onClick={match.retry}>Try again</button>
        </main>
      ) : (
        <main>
          <Tabs ids={TABS.map(([id]) => id)} active={tab} onPick={pick} label="Match sections" className="phone" />
          <div className="columns">
            <div className="column">
              <Tabs ids={MAIN} active={main} onPick={pick} label="Match" className="wide" />
              {panel('live', <Feed match={match} />)}
              {panel('card', <Scorecard innings={innings} loading={match.phase === 'loading'} />)}
            </div>
            <div className="column">
              <Tabs ids={['predict', 'chat', 'ask']} active={side} onPick={pick} label="Take part" className="wide" />
              {panel('predict', <Predict last={last} user={user} leaderboard={match.leaderboard} needLogin={needLogin} />)}
              {panel('chat', <Chat messages={match.chat} user={user} needLogin={needLogin} />)}
              {panel('ask', <Ask />)}
            </div>
          </div>
        </main>
      )}
      {asking && <AuthDialog reason={asking} onClose={() => setAsking(null)} onUser={(u) => { setUser(u); setAsking(null); }} />}
    </>
  );
}
