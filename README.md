# Krikbuzz Live

1. A mobile-first cricket match centre where a simulated T20 never stops, and every ball reaches every connected fan over WebSockets with nothing missed after a reconnect.
2. Fans predict the runs in the next over for points on a live leaderboard, and talk in a rate-limited, moderated chat.
3. AI writes the commentary and understands questions, but every number a fan sees comes from the stored balls, never from the model.

**Live:** https://krikbuzz-live-pi.vercel.app

**Stack:** React + Vite, Node + Express + `ws`, Postgres, optional Redis, any OpenAI-compatible LLM. It deploys to Vercel as one project.

## Run it

```bash
docker compose up -d        # Postgres and Redis
cp .env.example .env        # then fill in what you want
npm install
npm run build
node --env-file=.env server/index.js     # http://localhost:3000
```

For frontend work, use `npm run dev`. Tables and the demo match are created on first start.

## Test it

```bash
createdb krikbuzz_test      # the contract tests WIPE this database
npm run test:unit           # engine rules over 400 seeded matches, scoring, AI guardrails
npm run test:contract       # the full API contract against two server instances
npm run test:load -- https://krikbuzz-live-pi.vercel.app 50 30
```

## Deploy to Vercel

1. Import the repository. `vercel.json` already sets the build, routes and region (US East).
2. Under Storage, add a Neon Postgres database in the same region and connect it. It sets `DATABASE_URL` and `DATABASE_URL_UNPOOLED`.
3. Add `ADMIN_EMAIL`, `ADMIN_PASSWORD` and an LLM key such as `GROQ_API_KEY`, then redeploy.

On a custom domain, also set `SITE_URL` (such as `https://example.com`). Canonical links, share previews, `robots.txt` and `sitemap.xml` are built from it.

`GET /api/status` shows the database region and speed, the bus and the LLM provider in use.

## API

| Method and path | Who | Notes |
| --- | --- | --- |
| `GET /api/health` | anyone | `{ "status": "ok" }` |
| `POST /api/auth/signup`, `/api/auth/login` | anyone | `{ token, user }`, 7-day bearer token |
| `GET /api/matches`, `/api/matches/:id` | anyone | `demo` is always live; `nets` moves only when an admin simulates |
| `GET /api/matches/:id/balls?since=<seq>` | anyone | every ball after `seq` |
| `WS /ws?matchId=<id>&since=<seq>` | anyone | replays after `seq`, then goes live |
| `POST /api/matches/:id/predictions` | fan | `{ innings, over, bucket }`; 409 if locked or already predicted |
| `GET /api/matches/:id/leaderboard` | anyone | |
| `POST /api/matches/:id/chat` | fan | `{ text }`; 422 if abusive, 429 over 5 per 10 s |
| `POST /api/matches/:id/ask` | anyone | `{ question }` → `{ answer, grounded, query }` |
| `POST /api/matches/:id/simulate` | admin | `{ balls: 1-120 }` |

`over` counts from 1 in both balls and predictions, so the over after a ball with `over: 7` is `8`.

How it works, and where it stops working: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
