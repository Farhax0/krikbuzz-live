import * as webpush from 'web-push';
import { query, setting } from './db.js';
import { HttpError } from './errors.js';

// Only real push services: the server posts to this URL, so it must not be arbitrary.
const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)$/;

export async function vapidKeys() {
  const existing = await setting('vapid');
  if (existing) return existing;
  await query(`insert into settings (key, value) values ('vapid', $1) on conflict do nothing`,
    [JSON.stringify(webpush.generateVAPIDKeys())]);
  return setting('vapid');
}

export async function subscribe(matchId, subscription) {
  let url;
  try { url = new URL(subscription?.endpoint); } catch { /* handled below */ }
  if (!url || url.protocol !== 'https:' || !PUSH_HOSTS.test(url.hostname)
    || typeof subscription.keys?.p256dh !== 'string' || typeof subscription.keys?.auth !== 'string') {
    throw new HttpError(400, 'That is not a valid push subscription');
  }
  const clean = { endpoint: url.href, keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth } };
  await query(`insert into push_subscriptions (endpoint, match_id, subscription) values ($1,$2,$3)
    on conflict (endpoint) do update set match_id = excluded.match_id, subscription = excluded.subscription`,
  [clean.endpoint, matchId, clean]);
}

export const unsubscribe = (endpoint) => query('delete from push_subscriptions where endpoint = $1', [String(endpoint)]);

export async function pushWicket(matchId, ball) {
  const { rows } = await query('select endpoint, subscription from push_subscriptions where match_id = $1 limit 500', [matchId]);
  if (!rows.length) return;
  const { publicKey, privateKey } = await vapidKeys();
  const payload = JSON.stringify({
    title: `Wicket! ${ball.battingTeam} ${ball.score.runs}/${ball.score.wickets}`,
    body: `${ball.batter} ${ball.wicket.text} (${ball.score.overs} overs)`,
  });
  await Promise.allSettled(rows.map(({ endpoint, subscription }) =>
    webpush.sendNotification(subscription, payload, {
      TTL: 60, vapidDetails: { subject: 'https://github.com/Farhax0/krikbuzz-live', publicKey, privateKey },
    }).catch((err) => {
      if (err.statusCode === 404 || err.statusCode === 410) return unsubscribe(endpoint);
      throw err;
    })));
}
