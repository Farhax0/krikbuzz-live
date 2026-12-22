# Architecture

```
 browser ──HTTP──┐
         ──WS────┤   Vercel Function instance(s)        Postgres
                 ├─► API + hub ── row lock, append ───► balls, matches, predictions, chat
                 │        ▲                                │
                 │        └── LISTEN/NOTIFY or Redis ◄─────┘
                 └─► commentary, summary, push (background) ──► LLM
```

## The clock

There is no simulator process, because Vercel stops a function after 5 minutes. The `matches` row holds the engine state and `next_due`. Every instance with fans connected sets a timer for that moment, locks the row, and bowls only if the ball is still due. The first one wins; the rest see that it's done. Nobody has to be leader.

When nobody is watching, nothing runs. The next visitor's request bowls the backlog, up to 60 balls, and the match goes on from there.

## How a reconnecting fan gets missed balls

1. Balls are an append-only log with primary key `(match_id, seq)`. `seq` is assigned under the row lock, so it has no gaps or duplicates.
2. The client remembers its last `seq` and reconnects with `?since=<seq>`.
3. The hub keeps a cursor per fan. It sends balls from memory or Postgres until that cursor reaches the room's cursor, and only then marks the fan live. Both happen in the same turn of the event loop, so no ball can fall between replay and live.
4. A ball at or below the cursor is never sent again.

The bus is only a hint. If a notification is lost, the next tick sees that `last_seq` is ahead of the room and reads the gap from the log. Vercel's 5-minute limit is handled the same way: the server closes the socket at 285 seconds with code 1012 and the client resumes at once.

The demo match keeps its last 6 games. Older balls are deleted, so `since=0` returns from the oldest kept ball.

## How the AI is stopped from inventing stats

- **Ask the match.** The model never sees the statistics and never writes the answer. It chooses one of about 20 named queries and its arguments. The server validates that choice, runs the query on the stored balls and writes the sentence. The worst a bad model or prompt injection can do is choose the wrong true fact. Anything outside the list is refused.
- **Commentary.** The model gets only that ball's data. Its line is dropped if it contains a number, player or event the ball doesn't have, swaps the batter and bowler, or says anything about other balls ("another", "in a row"), and the template line stays.
- **Innings summary.** Facts are computed first. The model may rephrase each sentence, and each is checked against its own source.
- **No model, no problem.** Every AI call has a timeout and a fallback, and none is on the path of a ball.

These checks catch invented numbers and names, not every misleading phrase. A model could still call a mistimed single "elegant".

## Predictions

Saving a prediction takes a shared lock on the match row, and bowling takes an exclusive one, so an over can't start halfway through a save. A unique constraint on `(match, user, game, innings, over)` prevents doubles. Scoring runs in the same transaction as the ball that ends the over. Overs that are never bowled are marked void.

## Security

Passwords use scrypt with a per-user salt. Signup ignores any `role` sent to it, and the role is read from the database on every request. Rate limits live in Postgres, so they hold across instances. The server only posts push messages to known browser push services.

## What breaks first at 100,000 fans

1. **Fan-out per instance.** A Vercel instance has 1,024 file descriptors, so 100,000 sockets need more than 100 instances. Each ball is then 100,000 sends of about 700 bytes every 2.5 seconds, which is roughly 28 MB/s and a serious bandwidth bill. The fix is long-running socket servers or a managed realtime provider, with smaller messages.
2. **Postgres, next.** Each instance ticks, holds a `LISTEN` connection and a small pool. Over 100 instances would exhaust connections and queue on the row lock. The fix is one simulator worker, with instances subscribing to Redis only.
3. **The reconnect stampede.** Losing an instance sends about 1,000 fans back at once. Client jitter and the in-memory ball buffer help, but replay should come from Redis or a CDN-cached balls endpoint.
4. **The leaderboard.** It is summed from predictions after each over. At this size it belongs in a Redis sorted set.

The 50-client test passes comfortably; none of the larger numbers above have been load-tested.
