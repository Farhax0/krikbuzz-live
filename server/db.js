import crypto from 'node:crypto';
import pg from 'pg';
import { config } from './config.js';

pg.types.setTypeParser(20, Number); // int8 -> number; our counts stay far below 2^53

export const pool = new pg.Pool({
  connectionString: config.databaseUrl, max: 8, idleTimeoutMillis: 20_000, connectionTimeoutMillis: 8_000,
});
pool.on('error', (err) => console.error('idle database client failed:', err.message));

export const query = (text, params) => pool.query(text, params);

export async function tx(work) {
  const client = await pool.connect();
  let failed;
  try {
    await client.query('begin');
    const result = await work(client);
    await client.query('commit');
    return result;
  } catch (err) {
    failed = err;
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release(failed && !failed.status ? failed : undefined);
  }
}

const SCHEMA = `
create table if not exists settings (key text primary key, value jsonb not null);
create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  name text not null,
  password_hash text not null,
  role text not null default 'fan' check (role in ('fan','admin')),
  created_at timestamptz not null default now()
);
create table if not exists matches (
  id text primary key,
  title text not null,
  auto boolean not null default false,
  interval_ms int not null,
  state jsonb,
  last_ball jsonb,
  last_seq int not null default 0,
  game_start_seq int not null default 1,
  next_due timestamptz not null default now()
);
create table if not exists balls (
  match_id text not null references matches(id),
  seq int not null,
  game int not null,
  data jsonb not null,
  commentary text not null,
  commentary_source text not null default 'template',
  claimed_at timestamptz,
  primary key (match_id, seq)
);
create table if not exists predictions (
  id bigserial primary key,
  match_id text not null references matches(id),
  user_id uuid not null references users(id) on delete cascade,
  game int not null,
  innings int not null,
  over int not null,
  bucket text not null check (bucket in ('0-5','6-10','11+')),
  status text not null default 'open' check (status in ('open','scored','void')),
  runs int,
  points int not null default 0,
  created_at timestamptz not null default now(),
  unique (match_id, user_id, game, innings, over)
);
create index if not exists predictions_open on predictions (match_id, game, innings, over) where status = 'open';
create table if not exists chat (
  id bigserial primary key,
  match_id text not null references matches(id),
  user_id uuid not null references users(id) on delete cascade,
  text text not null,
  created_at timestamptz not null default now()
);
create index if not exists chat_recent on chat (match_id, id desc);
create table if not exists summaries (
  match_id text not null references matches(id),
  game int not null,
  innings int not null,
  data jsonb not null,
  primary key (match_id, game, innings)
);
create table if not exists rate_hits (key text not null, at timestamptz not null default clock_timestamp());
create index if not exists rate_hits_key on rate_hits (key, at);
create table if not exists push_subscriptions (
  endpoint text primary key,
  match_id text not null references matches(id),
  subscription jsonb not null,
  created_at timestamptz not null default now()
);`;

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, key) =>
      err ? reject(err) : resolve(`${salt.toString('base64')}:${key.toString('base64')}`));
  });
}

let ready;
/** Create the schema and seed rows once per process. Safe when many instances start together. */
export function init() {
  ready ??= migrate().catch((err) => {
    ready = undefined; // let the next request try again
    throw err;
  });
  return ready;
}

async function migrate() {
  await tx(async (c) => {
    await c.query('select pg_advisory_xact_lock(727274)');
    await c.query(SCHEMA);
    await c.query(
      `insert into matches (id, title, auto, interval_ms) values
         ('demo', 'Krikbuzz T20: always live', true, $1),
         ('nets', 'Practice match: bowled by the admin', false, $1)
       on conflict (id) do update set interval_ms = excluded.interval_ms`, [config.ballMs]);
    await c.query(`insert into settings (key, value) values ('jwt_secret', $1) on conflict do nothing`,
      [JSON.stringify(crypto.randomBytes(48).toString('base64url'))]);
    const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
    if (ADMIN_EMAIL && ADMIN_PASSWORD) {
      const email = ADMIN_EMAIL.trim().toLowerCase();
      const found = await c.query(`select 1 from users where email = $1 and role = 'admin'`, [email]);
      if (!found.rowCount) {
        // Also takes the account back if someone registered this address first.
        await c.query(
          `insert into users (email, name, password_hash, role) values ($1, 'Match admin', $2, 'admin')
           on conflict (email) do update set role = 'admin', password_hash = excluded.password_hash`,
          [email, await hashPassword(ADMIN_PASSWORD)]);
      }
    }
  });
}

export async function setting(key) {
  const { rows } = await query('select value from settings where key = $1', [key]);
  return rows[0]?.value;
}

/** Sliding-window limit that holds across instances. Returns true when the hit is allowed. */
export function allowHit(key, limit, windowSeconds) {
  return tx(async (c) => {
    await c.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [key]);
    await c.query(`delete from rate_hits where key = $1 and at < clock_timestamp() - make_interval(secs => $2)`,
      [key, windowSeconds]);
    const { rows } = await c.query('select count(*) as n from rate_hits where key = $1', [key]);
    if (rows[0].n >= limit) return false;
    await c.query('insert into rate_hits (key) values ($1)', [key]);
    return true;
  });
}
