const env = process.env;

export const config = {
  port: Number(env.PORT ?? 3000),
  databaseUrl: env.DATABASE_URL ?? env.POSTGRES_URL ?? 'postgres://postgres:postgres@localhost:5432/krikbuzz',
  // LISTEN needs a session, so it must bypass a transaction pooler such as Neon's.
  directUrl: env.DATABASE_URL_UNPOOLED ?? env.POSTGRES_URL_NON_POOLING ?? env.DATABASE_URL ?? env.POSTGRES_URL
    ?? 'postgres://postgres:postgres@localhost:5432/krikbuzz',
  redisUrl: env.REDIS_URL ?? null,
  ballMs: Number(env.BALL_INTERVAL_MS ?? 2500),
  onVercel: Boolean(env.VERCEL),
  // Vercel cuts a socket at 300 s; close it cleanly first so the client resumes at once.
  socketMaxMs: env.VERCEL ? 285_000 : Infinity,
};
