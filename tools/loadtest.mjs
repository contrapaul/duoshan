#!/usr/bin/env node
/* global performance, clearInterval */
/**
 * Load test for the online rooms (PROJECT_PLAN.md §15.2, Phase 2).
 *
 *   node tools/loadtest.mjs <baseUrl> --rooms R --players P --seconds S
 *
 * Creates R rooms, joins P WebSocket clients per room (staggered 50 ms),
 * and has each client send a valid 12-byte input packet every 16 ms with
 * simple changing movement for S seconds. Measures per client:
 * snapshots per second, snapshot-gap percentiles, tick advance per second
 * (snapshot header) and disconnects. Exits non-zero if any room's tick rate
 * falls below 55/s or p99 snapshot gap exceeds 100 ms.
 *
 * Plain Node 20+, global WebSocket and fetch, no dependencies.
 */

const args = process.argv.slice(2);
const base = args.find((a) => !a.startsWith('--'));
if (!base) { console.error('usage: node tools/loadtest.mjs <baseUrl> --rooms R --players P --seconds S'); process.exit(2); }
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? Number(args[i + 1]) : d; };
const ROOMS = opt('rooms', 1), PLAYERS = opt('players', 2), SECONDS = opt('seconds', 10);

const wsBase = base.replace(/^http/, 'ws');
const deadline = (ms) => new Promise((r) => setTimeout(r, ms));

function encodeInput(seq, yaw, moveX, moveZ, sprint) {
  const buf = new ArrayBuffer(12);
  const v = new DataView(buf);
  v.setUint8(0, 2);
  v.setUint32(1, seq, true);
  v.setInt8(5, moveX);
  v.setInt8(6, moveZ);
  v.setUint16(7, Math.round(((yaw % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) / (2 * Math.PI) * 65535), true);
  v.setInt16(9, 0, true);
  v.setUint8(11, sprint ? 1 : 0);
  return buf;
}

const pct = (arr, q) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * q))];
};

// 1. create rooms
const rooms = [];
for (let i = 0; i < ROOMS; i++) {
  const r = await fetch(`${base}/api/rooms`, { method: 'POST', body: JSON.stringify({ teamSize: 3 }) }).then((x) => x.json());
  if (!r.code) { console.error(`room ${i + 1}: create failed: ${JSON.stringify(r)}`); process.exit(2); }
  rooms.push({ code: r.code, clients: [] });
}
console.log(`created ${ROOMS} room(s): ${rooms.map((r) => r.code).join(', ')}`);

// 2. join clients, staggered 50 ms
const clients = [];
for (const room of rooms) {
  for (let i = 0; i < PLAYERS; i++) {
    const state = { room: room.code, name: `loadtest-${room.code}-${i}`, snaps: 0, gaps: [], firstTick: null, lastTick: null, firstTs: 0, lastTs: 0, lastSnapTs: 0, welcome: false, closed: false, sendTimer: undefined, measureStart: 0 };
    setTimeout(() => {
      const ws = new WebSocket(`${wsBase}/rt/room?code=${room.code}`);
      ws.binaryType = 'arraybuffer';
      state.unexpectedClose = false;
      state.ws = ws;
      ws.onmessage = (ev) => {
        if (typeof ev.data === 'string') {
          const msg = JSON.parse(ev.data);
          if (msg.t === 'welcome') {
            state.welcome = true;
            state.measureStart = performance.now();
            let seq = 0;
            state.sendTimer = setInterval(() => {
              if (ws.readyState !== 1) return;
              const t = (performance.now() - state.measureStart) / 1000;
              // simple changing movement: circle the court, sprint half the time
              const yaw = t * 0.9 + i;
              const moveZ = 60 + Math.round(60 * Math.sin(t * 2 + i));
              ws.send(encodeInput(seq++, yaw, 0, moveZ, Math.floor(t) % 2 === 0));
            }, 16);
          }
          return;
        }
        const v = new DataView(ev.data);
        const tick = v.getUint32(1, true);
        const now = performance.now();
        if (state.firstTs === 0) state.firstTs = now;
        if (state.lastSnapTs) state.gaps.push(now - state.lastSnapTs);
        state.lastSnapTs = now;
        state.lastTs = now;
        if (state.firstTick === null) state.firstTick = tick;
        state.lastTick = tick;
        state.snaps++;
      };
      ws.onclose = () => { if (!state.closing) state.unexpectedClose = true; state.closed = true; };
      ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', name: state.name }));
      ws.onerror = () => {};
    }, i * 50);
    clients.push(state);
  }
}

// wait for welcomes (or 8 s cap)
const welcomeStart = Date.now();
while (clients.some((c) => !c.welcome) && Date.now() - welcomeStart < 8000) await deadline(100);
const joined = clients.filter((c) => c.welcome);
console.log(`joined ${joined.length}/${PLAYERS * ROOMS} clients; running ${SECONDS} s of inputs`);

await deadline(SECONDS * 1000);

// stop inputs, close, collect disconnects
for (const c of clients) {
  c.closing = true;
  clearInterval(c.sendTimer);
  try { c.ws?.close(); } catch { /* already closed */ }
}
await deadline(1500);

// 3. report
const rows = [];
for (const room of rooms) {
  const rc = clients.filter((c) => c.room === room.code);
  const ok = rc.filter((c) => c.welcome);
  const snapsPerSec = ok.map((c) => {
    const secs = (c.lastTs - c.firstTs) / 1000;
    return secs > 0 ? c.snaps / secs : 0;
  });
  const tickRates = ok.map((c) => {
    const secs = (c.lastTs - c.firstTs) / 1000;
    return secs > 0 && c.lastTick > c.firstTick ? (c.lastTick - c.firstTick) / secs : 0;
  });
  const gapsAll = ok.flatMap((c) => c.gaps);
  const weird = rc.filter((c) => c.unexpectedClose).length;
  rows.push({
    code: room.code,
    welcome: ok.length, total: rc.length,
    snapsPerSec: snapsPerSec.length ? snapsPerSec.reduce((a, b) => a + b, 0) / snapsPerSec.length : 0,
    p50: pct(gapsAll, 0.5), p95: pct(gapsAll, 0.95), p99: pct(gapsAll, 0.99), max: gapsAll.length ? Math.max(...gapsAll) : 0,
    tickRate: tickRates.length ? Math.min(...tickRates) : 0,
    tickRateAvg: tickRates.length ? tickRates.reduce((a, b) => a + b, 0) / tickRates.length : 0,
    disconnects: weird,
  });
}

console.log('');
console.log('room    welcome  snaps/s  gap p50  gap p95  gap p99  gap max  ticks/s  disconnects');
for (const r of rows) {
  console.log(`${r.code}   ${r.welcome}/${r.total}    ${r.snapsPerSec.toFixed(1).padStart(7)}  ${r.p50.toFixed(1).padStart(6)}  ${r.p95.toFixed(1).padStart(6)}  ${r.p99.toFixed(1).padStart(6)}  ${r.max.toFixed(1).padStart(7)}  ${r.tickRate.toFixed(1).padStart(7)}   ${r.disconnects}`);
}
console.log('');

let failed = false;
for (const r of rows) {
  const badRate = r.tickRate < 55;
  const badGap = r.p99 > 100;
  if (badRate || badGap) failed = true;
  console.log(`${r.code}: ${badRate ? `tick rate ${r.tickRate.toFixed(1)} < 55` : ''}${badRate && badGap ? '; ' : ''}${badGap ? `p99 gap ${r.p99.toFixed(1)} ms > 100 ms` : ''}${!badRate && !badGap ? 'OK' : ''}`);
}
console.log(failed ? 'LOADTEST: FAIL' : 'LOADTEST: OK');
process.exit(failed ? 1 : 0);
