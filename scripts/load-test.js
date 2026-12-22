// Usage: npm run test:load -- https://your-app.vercel.app [clients] [seconds]
// Connects many fans, then checks every ball reached every fan within a second,
// and that a reconnecting fan is replayed everything it missed.
import WebSocket from 'ws';

const [base = 'http://localhost:3000', clients = '50', seconds = '30'] = process.argv.slice(2);
const url = `${base.replace(/^http/, 'ws')}/ws?matchId=demo`;
const seen = new Map();
let drops = 0;
let stopping = false;
const sockets = Array.from({ length: Number(clients) }, (_, i) => {
  const ws = new WebSocket(url);
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.type !== 'ball') return;
    if (!seen.has(m.seq)) seen.set(m.seq, new Map());
    seen.get(m.seq).set(i, performance.now());
  });
  ws.on('error', (e) => console.error(`client ${i}: ${e.message}`));
  ws.on('close', () => { if (!stopping) drops += 1; });
  return ws;
});
await Promise.all(sockets.map((ws) => new Promise((r) => { ws.once('open', r); ws.once('error', r); })));
await new Promise((r) => setTimeout(r, 3000));
const start = Math.max(0, ...seen.keys());
await new Promise((r) => setTimeout(r, seconds * 1000));
const end = Math.max(...seen.keys());
stopping = true;
sockets.forEach((ws) => ws.close());

let missing = 0;
const spreads = [];
for (let seq = start + 1; seq < end; seq++) {
  const got = seen.get(seq) ?? new Map();
  missing += clients - got.size;
  spreads.push(Math.max(...got.values()) - Math.min(...got.values()));
}
spreads.sort((a, b) => a - b);

const replay = await new Promise((resolve) => {
  const got = [];
  const ws = new WebSocket(`${url}&since=${end - 5}`);
  ws.on('message', (raw) => { const m = JSON.parse(raw); if (m.type === 'ball') got.push(m.seq); });
  setTimeout(() => { ws.close(); resolve(got); }, 5000);
});
const replayOk = replay[0] === end - 4 && replay.every((s, i) => !i || s === replay[i - 1] + 1);
const worst = spreads.at(-1);
console.log({ clients: Number(clients), balls: spreads.length, missing, drops, medianSpreadMs: Math.round(spreads[Math.floor(spreads.length / 2)]), worstSpreadMs: Math.round(worst), replayOk });
process.exit(missing || drops || !replayOk || !(worst < 1000) || !spreads.length ? 1 : 0);
