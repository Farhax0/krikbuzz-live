// WebSocket fan-out. Each match has a room with a cursor (the last seq broadcast) and
// each fan has their own cursor (`sent`). Balls only ever move a cursor forward by
// reading the log in order, so replay and live delivery can't overlap or leave a gap.
import { listen, unlisten } from './bus.js';
import { config } from './config.js';
import { afterBalls } from './events.js';
import { advance, ballsSince, getMatch } from './match.js';

const MEMORY = 300; // recent balls kept per room, so most reconnects skip the database
const MAX_BUFFERED = 1_000_000; // a fan this far behind is dropped and resumes by seq
const rooms = new Map();

const isOpen = (ws) => ws.readyState === 1;

function sendBall(fan, ball) {
  if (ball.seq <= fan.sent) return;
  fan.ws.send(JSON.stringify(ball));
  fan.sent = ball.seq;
}

/** Send any non-ball message to every fan on this instance. */
export function broadcast(matchId, message) {
  const room = rooms.get(matchId);
  if (!room) return;
  if (message.type === 'commentary') {
    for (const line of message.lines) {
      const ball = room.recent.find((b) => b.seq === line.seq);
      if (ball) Object.assign(ball, { commentary: line.text, commentarySource: 'ai' });
    }
  }
  const raw = JSON.stringify(message);
  for (const fan of room.fans) if (isOpen(fan.ws)) fan.ws.send(raw);
}

function deliver(room, balls) {
  for (const ball of balls) {
    if (ball.seq <= room.cursor) continue;
    room.cursor = ball.seq;
    room.recent.push(ball);
    if (room.recent.length > MEMORY) room.recent.shift();
    const raw = JSON.stringify(ball);
    for (const fan of room.fans) {
      if (!fan.live || !isOpen(fan.ws) || ball.seq <= fan.sent) continue;
      if (fan.ws.bufferedAmount > MAX_BUFFERED) {
        fan.ws.terminate();
        continue;
      }
      fan.ws.send(raw);
      fan.sent = ball.seq;
    }
  }
}

/** Accept balls from this instance or the bus. Any gap is filled from the log first. */
export function ingest(matchId, balls, lastSeq = balls.at(-1)?.seq ?? 0) {
  const room = rooms.get(matchId);
  if (!room) return Promise.resolve();
  room.queue = room.queue.then(async () => {
    if (lastSeq <= room.cursor) return;
    const contiguous = balls.length && balls[0].seq <= room.cursor + 1;
    deliver(room, contiguous ? balls : await ballsSince(matchId, room.cursor));
  }).catch((err) => console.error('ingest failed:', err.message));
  return room.queue;
}

function onBus(matchId, message) {
  if (message.type === 'ball') ingest(matchId, [message]);
  else if (message.type === 'sync') ingest(matchId, [], message.lastSeq);
  else broadcast(matchId, message);
}

async function tick(room) {
  if (!room.fans.size && Date.now() - room.openedAt > 10_000) return closeRoom(room);
  let wait = 500;
  try {
    const result = await advance(room.id);
    await ingest(room.id, result.balls, result.lastSeq);
    afterBalls(room.id, result);
    wait = result.dueInMs === null ? 5000 : Math.max(5, result.dueInMs);
  } catch (err) {
    console.error('tick failed:', err.message);
  }
  // A little jitter keeps instances from all reaching for the row lock at once.
  if (rooms.get(room.id) === room) room.timer = setTimeout(tick, wait + Math.random() * 25, room);
}

async function openRoom(id) {
  let room = rooms.get(id);
  if (!room) {
    room = { id, fans: new Set(), recent: [], cursor: 0, queue: Promise.resolve(), timer: null, openedAt: Date.now() };
    rooms.set(id, room);
    room.ready = (async () => {
      await listen(onBus);
      const first = await advance(id);
      room.cursor = first.lastSeq;
      room.recent = await ballsSince(id, Math.max(0, first.lastSeq - MEMORY));
      afterBalls(id, first);
      room.timer = setTimeout(tick, Math.max(5, first.dueInMs ?? 5000), room);
    })();
    room.ready.catch(() => rooms.delete(id));
  }
  await room.ready;
  return room;
}

function leave(room, fan) {
  room.fans.delete(fan);
  if (!room.fans.size) closeRoom(room);
}

function closeRoom(room) {
  if (rooms.get(room.id) !== room) return;
  clearTimeout(room.timer);
  rooms.delete(room.id);
  if (!rooms.size) unlisten();
}

/** Get a match ready to serve. Run before accepting a socket, so "open" already means "live". */
export async function prepare(matchId) {
  await getMatch(matchId);
  await openRoom(matchId);
}

export async function join(ws, matchId, since) {
  const fan = { ws, sent: 0, live: false, alive: true };
  const early = [];
  ws.on('pong', () => { fan.alive = true; });
  ws.on('error', () => ws.terminate());
  ws.on('close', () => early.forEach((undo) => undo()));

  const room = await openRoom(matchId);
  if (!isOpen(ws)) {
    leave(room, fan);
    return;
  }
  room.fans.add(fan);
  early.push(() => leave(room, fan));

  // A client ahead of the log (say, after a database reset) simply starts from live.
  fan.sent = since === null ? room.cursor : Math.min(since, room.cursor);
  ws.send(JSON.stringify({ type: 'hello', matchId, lastSeq: room.cursor, resumedFrom: fan.sent }));
  while (fan.sent < room.cursor) {
    const inMemory = room.recent.length && room.recent[0].seq <= fan.sent + 1;
    const missed = inMemory ? room.recent : await ballsSince(matchId, fan.sent);
    if (!isOpen(ws)) return;
    const before = fan.sent;
    for (const ball of missed) sendBall(fan, ball);
    if (fan.sent === before) break;
  }
  fan.live = true; // same turn as the last cursor check, so nothing can slip between
  ws.send(JSON.stringify({ type: 'replayed', lastSeq: fan.sent }));

  if (Number.isFinite(config.socketMaxMs)) {
    const bye = setTimeout(() => ws.close(1012, 'reconnect'), config.socketMaxMs);
    early.push(() => clearTimeout(bye));
  }
}

export const isLive = (matchId) => rooms.has(matchId);

setInterval(() => {
  for (const room of rooms.values()) {
    for (const fan of room.fans) {
      if (!fan.alive) fan.ws.terminate();
      else {
        fan.alive = false;
        fan.ws.ping();
      }
    }
  }
}, 25_000).unref();
