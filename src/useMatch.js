import { useCallback, useEffect, useReducer, useRef } from 'react';
import { api, store } from './api.js';

const initial = { phase: 'loading', link: 'connecting', balls: [], summaries: [], chat: [], leaderboard: null, lastResult: null, error: null };

function addBalls(state, incoming) {
  const last = state.balls.at(-1)?.seq ?? 0;
  const fresh = incoming.filter((b) => b.seq > last);
  if (!fresh.length) return state;
  let { balls, summaries, lastResult } = state;
  for (const ball of fresh) {
    if (balls.length && balls.at(-1).game !== ball.game) {
      lastResult = balls.at(-1).result ?? lastResult;
      balls = [];
      summaries = [];
    }
    balls = [...balls, ball];
  }
  return { ...state, balls, summaries, lastResult };
}

function reducer(state, a) {
  switch (a.type) {
    case 'loaded': return addBalls({ ...state, phase: 'ready', error: null, summaries: a.summaries, balls: [] }, a.balls);
    case 'offline': return { ...state, phase: 'ready', link: 'offline', balls: a.saved.balls, summaries: a.saved.summaries };
    case 'failed': return { ...state, phase: 'error', error: a.error };
    case 'retry': return { ...state, phase: 'loading', error: null };
    case 'link': return { ...state, link: a.link };
    case 'balls': return addBalls(state, a.balls);
    case 'commentary': {
      const lines = new Map(a.lines.map((l) => [l.seq, l.text]));
      return { ...state, balls: state.balls.map((b) => (lines.has(b.seq) ? { ...b, commentary: lines.get(b.seq), commentarySource: 'ai' } : b)) };
    }
    case 'summary': return state.balls.at(-1)?.game !== a.summary.game ? state
      : { ...state, summaries: [...state.summaries.filter((s) => s.innings !== a.summary.innings), a.summary] };
    case 'chat': return state.chat.some((m) => m.id === a.message.id) ? state : { ...state, chat: [...state.chat, a.message].slice(-100) };
    case 'chatLoaded': return { ...state, chat: a.messages };
    case 'leaderboard': return { ...state, leaderboard: a.leaderboard };
    default: return state;
  }
}

/** Loads a match, then follows it live. Every reconnect resumes from the last seq held. */
export function useMatch(id) {
  const [state, dispatch] = useReducer(reducer, initial);
  const seq = useRef(0);
  const key = `krikbuzz.match.${id}`;

  const load = useCallback(async () => {
    try {
      const { match, summaries } = await api(`/matches/${id}`);
      const { balls } = await api(`/matches/${id}/balls?since=${Math.max(0, match.gameStartSeq - 1)}`);
      seq.current = balls.at(-1)?.seq ?? 0;
      dispatch({ type: 'loaded', balls, summaries });
      return true;
    } catch (err) {
      const saved = store.get(key);
      if (saved?.balls?.length) {
        seq.current = saved.balls.at(-1).seq;
        dispatch({ type: 'offline', saved });
        return true;
      }
      dispatch({ type: 'failed', error: err.message });
      return false;
    }
  }, [id, key]);

  const loadSide = useCallback(() => {
    api(`/matches/${id}/chat`).then((r) => dispatch({ type: 'chatLoaded', messages: r.messages })).catch(() => {});
    api(`/matches/${id}/leaderboard`).then((r) => dispatch({ type: 'leaderboard', leaderboard: r.leaderboard })).catch(() => {});
  }, [id]);

  const attempt = useRef(0);
  const start = useRef(() => {});
  useEffect(() => {
    let ws;
    let timer;
    let watchdog;
    let ended = false;

    const heard = () => {
      clearTimeout(watchdog);
      // A demo ball is due every few seconds, so silence means a dead connection.
      if (id === 'demo') watchdog = setTimeout(() => ws?.close(), 12_000);
    };
    const connect = () => {
      clearTimeout(timer);
      if (ended) return;
      const base = location.origin.replace(/^http/, 'ws');
      const mine = new WebSocket(`${base}/ws?matchId=${id}&since=${seq.current}`);
      ws = mine;
      mine.onopen = () => { heard(); loadSide(); };
      mine.onmessage = (event) => {
        heard();
        const m = JSON.parse(event.data);
        if (m.type === 'ball') {
          seq.current = Math.max(seq.current, m.seq);
          dispatch({ type: 'balls', balls: [m] });
        } else if (m.type === 'replayed') {
          attempt.current = 0;
          dispatch({ type: 'link', link: 'live' });
        } else dispatch(m);
      };
      mine.onclose = (event) => {
        clearTimeout(watchdog);
        if (ended || ws !== mine) return;
        // 1012 is the server's planned handover; come straight back without alarming anyone.
        if (event.code !== 1012) dispatch({ type: 'link', link: navigator.onLine ? 'reconnecting' : 'offline' });
        const wait = event.code === 1012 ? 0 : Math.min(8000, 400 * 2 ** attempt.current) * (0.7 + Math.random() * 0.6);
        attempt.current += 1;
        timer = setTimeout(connect, wait);
      };
    };
    start.current = async () => {
      dispatch({ type: 'retry' });
      if ((await load()) && !ended) connect();
    };
    const online = () => { attempt.current = 0; if (ws && ws.readyState > 1) connect(); };
    const offline = () => { dispatch({ type: 'link', link: 'offline' }); ws?.close(); };
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    start.current();
    return () => {
      ended = true;
      clearTimeout(timer);
      clearTimeout(watchdog);
      ws?.close();
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
    };
  }, [id, load, loadSide]);

  // Keep the current scorecard on the phone for offline use, refreshed at each over or wicket.
  const last = state.balls.at(-1);
  useEffect(() => {
    if (last && state.link === 'live' && (last.overEnd || last.isWicket)) store.set(key, { balls: state.balls, summaries: state.summaries });
  }, [last?.seq, state.link]); // eslint-disable-line

  return { ...state, retry: () => start.current() };
}
