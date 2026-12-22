// Carries events between instances: Redis pub/sub when REDIS_URL is set, otherwise
// Postgres LISTEN/NOTIFY. The bus is only a nudge. The ball log in Postgres is the
// truth, so a lost message is repaired by the hub's next look at last_seq.
import crypto from 'node:crypto';
import Redis from 'ioredis';
import pg from 'pg';
import { config } from './config.js';
import { query } from './db.js';

const CHANNEL = 'krikbuzz';
const ORIGIN = crypto.randomUUID();
let handler = null;
let stopListening = null;
let publisher = null;

const receive = (raw) => {
  const { origin, matchId, message } = JSON.parse(raw);
  if (origin !== ORIGIN) handler?.(matchId, message);
};

export async function publish(matchId, message) {
  const raw = JSON.stringify({ origin: ORIGIN, matchId, message });
  try {
    if (config.redisUrl) {
      publisher ??= redis();
      await publisher.publish(CHANNEL, raw);
    } else if (Buffer.byteLength(raw) < 7900) { // NOTIFY payloads stop at 8000 bytes
      await query('select pg_notify($1, $2)', [CHANNEL, raw]);
    }
  } catch (err) {
    console.error('bus publish failed:', err.message);
  }
}

function redis() {
  const client = new Redis(config.redisUrl, { maxRetriesPerRequest: 2 });
  client.on('error', (err) => console.error('redis:', err.message));
  return client;
}

/** Start listening while this instance has fans connected. Returns once subscribed. */
export async function listen(onMessage) {
  handler = onMessage;
  if (stopListening) return;
  if (config.redisUrl) {
    const sub = redis();
    stopListening = () => sub.disconnect();
    sub.on('message', (_channel, raw) => receive(raw));
    await sub.subscribe(CHANNEL);
    return;
  }
  let stopped = false;
  let client;
  stopListening = () => {
    stopped = true;
    client?.end().catch(() => {});
  };
  const connect = async () => {
    client = new pg.Client({ connectionString: config.directUrl, keepAlive: true });
    let retried = false;
    const retry = () => {
      if (stopped || retried) return;
      retried = true;
      setTimeout(() => connect().catch(() => {}), 500);
    };
    client.on('error', retry);
    client.on('end', retry);
    client.on('notification', (n) => receive(n.payload));
    try {
      await client.connect();
      await client.query(`listen ${CHANNEL}`);
    } catch (err) {
      console.error('bus listen failed:', err.message);
      retry();
    }
  };
  await connect();
}

export function unlisten() {
  stopListening?.();
  stopListening = null;
}
