import http from 'node:http';
import express from 'express';
import { WebSocketServer } from 'ws';
import { nextOver } from '../shared/cricket.js';
import { answer } from './ask.js';
import { login, requireAdmin, requireUser, signup, userFrom } from './auth.js';
import { config } from './config.js';
import { allowHit, init, query } from './db.js';
import { TEAMS } from './engine.js';
import { HttpError } from './errors.js';
import { announce, publishAdvance } from './events.js';
import { isLive, join, prepare } from './hub.js';
import { llmStatus, rememberOidc } from './llm.js';
import {
  advance, ballsSince, currentGameBalls, getMatch, leaderboard, myPredictions, predict, summaries,
} from './match.js';
import { moderate } from './moderation.js';
import { subscribe, unsubscribe, vapidKeys } from './push.js';

// Only the region part of the host, to check that the server runs beside its database.
const databaseRegion = new URL(config.databaseUrl).hostname.match(/\b[a-z]{2}-[a-z]+-\d\b/)?.[0] ?? 'unknown';
const clientIp = (req) => req.headers['x-real-ip'] ?? req.socket.remoteAddress ?? 'unknown';
const seqParam = (value, fallback) => {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) throw new HttpError(400, 'since must be a whole number of 0 or more');
  return n;
};
const textParam = (value, field, max) => {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new HttpError(400, `${field} is required`);
  if (text.length > max) throw new HttpError(400, `${field} must be at most ${max} characters`);
  return text;
};

/** Without a socket open here nothing ticks, so a plain request moves the clock itself. */
async function catchUp(id) {
  if (!isLive(id)) await publishAdvance(id, await advance(id));
}

const matchView = (m) => ({
  id: m.id, title: m.title, status: m.auto || (m.last_ball && !m.last_ball.gameEnd) ? 'live' : m.last_ball ? 'finished' : 'upcoming',
  teams: TEAMS.map(({ name, short }) => ({ name, short })), lastSeq: m.last_seq, gameStartSeq: m.game_start_seq,
  game: m.last_ball?.game ?? null, innings: m.last_ball?.innings ?? null, battingTeam: m.last_ball?.battingTeam ?? null,
  score: m.last_ball?.score ?? null, target: m.last_ball?.target ?? null, result: m.last_ball?.result ?? null,
  nextOver: nextOver(m.last_ball),
});

export const app = express();
app.disable('x-powered-by');
app.set('etag', false);
app.use((req, res, next) => {
  rememberOidc(req.headers['x-vercel-oidc-token']);
  if (req.path.startsWith('/api')) res.set({ 'cache-control': 'no-store', 'x-robots-tag': 'noindex' });
  res.set('x-content-type-options', 'nosniff');
  next();
});
app.use(express.json({ limit: '10kb' }));

app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));

const api = express.Router();
api.use(async (_req, _res, next) => { await init(); next(); });

api.get('/status', async (_req, res) => {
  await query('select 1');
  const started = performance.now();
  await query('select 1');
  res.json({ database: 'ok', databaseMs: Math.round((performance.now() - started) * 10) / 10, databaseRegion, serverRegion: process.env.VERCEL_REGION ?? 'local', llm: llmStatus().provider ?? 'none', bus: process.env.REDIS_URL ? 'redis' : 'postgres' });
});
api.post('/auth/signup', async (req, res) => res.status(201).json(await signup(req.body)));
api.post('/auth/login', async (req, res) => res.json(await login(req.body)));
api.get('/auth/me', requireUser, (req, res) => res.json({ user: req.user }));

api.get('/matches', async (_req, res) => {
  await catchUp('demo');
  const { rows } = await query('select * from matches order by auto desc, id');
  res.json({ matches: rows.map(matchView) });
});
api.get('/matches/:id', async (req, res) => {
  await catchUp(req.params.id);
  const match = await getMatch(req.params.id);
  res.json({ match: matchView(match), summaries: match.last_ball ? await summaries(match.id, match.last_ball.game) : [] });
});
api.get('/matches/:id/balls', async (req, res) => {
  const since = seqParam(req.query.since, 0);
  await catchUp(req.params.id);
  res.json({ balls: await ballsSince(req.params.id, since) });
});

api.get('/matches/:id/leaderboard', async (req, res) => {
  await getMatch(req.params.id);
  res.json({ leaderboard: await leaderboard(req.params.id) });
});
api.get('/matches/:id/predictions', requireUser, async (req, res) =>
  res.json({ predictions: await myPredictions(req.params.id, req.user.id) }));
api.post('/matches/:id/predictions', requireUser, async (req, res) => {
  await catchUp(req.params.id);
  res.status(201).json({ prediction: await predict(req.params.id, req.user.id, req.body ?? {}) });
});

const chatView = (r) => ({ id: r.id, text: r.text, user: { id: r.user_id, name: r.name }, createdAt: r.created_at });
api.get('/matches/:id/chat', async (req, res) => {
  await getMatch(req.params.id);
  const { rows } = await query(
    `select c.*, u.name from chat c join users u on u.id = c.user_id where match_id = $1 order by c.id desc limit 50`, [req.params.id]);
  res.json({ messages: rows.reverse().map(chatView) });
});
api.post('/matches/:id/chat', requireUser, async (req, res) => {
  const text = textParam(req.body?.text, 'text', 300);
  await getMatch(req.params.id);
  if (!(await allowHit(`chat:${req.user.id}`, 5, 10))) {
    res.set('retry-after', '10');
    throw new HttpError(429, 'Slow down: you can send 5 messages every 10 seconds');
  }
  if ((await moderate(text)).blocked) throw new HttpError(422, 'That message looks abusive, so it was not sent');
  const { rows } = await query('insert into chat (match_id, user_id, text) values ($1,$2,$3) returning *',
    [req.params.id, req.user.id, text]);
  const message = chatView({ ...rows[0], name: req.user.name });
  await announce(req.params.id, { type: 'chat', message });
  res.status(201).json({ message });
});

api.post('/matches/:id/ask', async (req, res) => {
  const question = textParam(req.body?.question, 'question', 300);
  const user = await userFrom(req);
  if (!(await allowHit(`ask:${user?.id ?? clientIp(req)}`, 20, 60))) throw new HttpError(429, 'That is a lot of questions. Try again in a minute');
  await catchUp(req.params.id);
  res.json(await answer(question, await currentGameBalls(req.params.id)));
});

api.post('/matches/:id/simulate', requireUser, requireAdmin, async (req, res) => {
  const count = req.body?.balls ?? 1;
  if (!Number.isInteger(count) || count < 1 || count > 120) throw new HttpError(400, 'balls must be a whole number from 1 to 120');
  const result = await advance(req.params.id, { force: count });
  await publishAdvance(req.params.id, result);
  res.json({ balls: result.balls, lastSeq: result.lastSeq });
});

api.get('/push/key', async (_req, res) => res.json({ key: (await vapidKeys()).publicKey }));
api.post('/push/subscribe', async (req, res) => {
  const matchId = req.body?.matchId ?? 'demo';
  await getMatch(matchId);
  await subscribe(matchId, req.body?.subscription);
  res.status(201).json({ subscribed: true });
});
api.post('/push/unsubscribe', async (req, res) => {
  await unsubscribe(req.body?.endpoint);
  res.json({ subscribed: false });
});

app.use('/api', api);
app.use('/api', () => { throw new HttpError(404, 'No such endpoint'); });

export function useErrors() {
  app.use((err, _req, res, _next) => {
    const status = err.status ?? 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? 'Something went wrong on our side' : err.message });
  });
}

export const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });

server.on('upgrade', async (req, socket, head) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname !== '/ws' && url.pathname !== '/api/ws') {
    socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
    return;
  }
  rememberOidc(req.headers['x-vercel-oidc-token']);
  const matchId = url.searchParams.get('matchId') ?? 'demo';
  const gone = () => socket.destroy();
  socket.on('error', gone);
  let since;
  let failure;
  try {
    since = seqParam(url.searchParams.get('since'), null);
    await init();
    await prepare(matchId);
  } catch (err) {
    failure = err;
  }
  if (socket.destroyed) return;
  socket.off('error', gone);
  wss.handleUpgrade(req, socket, head, async (ws) => {
    try {
      if (failure) throw failure;
      await join(ws, matchId, since);
    } catch (err) {
      if (!err.status) console.error('socket failed:', err);
      ws.close(err.status ? 4000 + err.status : 1011, err.status ? err.message : 'server error');
    }
  });
});
