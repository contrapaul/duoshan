/**
 * Online movement check over a real connection.
 *
 *   npx vite-node tools/net-check.ts [base] [seconds=20] [classic|ffa|ctf]
 *   (base defaults to http://127.0.0.1:8788; use https://duoshan.contrapaul.com for live)
 *
 * Joins a fresh room as one player and strafes left and right using the same
 * client code as the game (CommandClock, LocalPredictor), then reports:
 *   fix        how far each snapshot pulled your predicted position (the "skate")
 *   input lag  time from sending a command to the referee's answer to it
 *   snap gap   time between snapshots (30 Hz = 33 ms)
 * In ctf it plays the flag instead of strafing: runs to it, then home, and must take it once.
 * Fails if the referee never applies an input or the p90 fix is 2 cm or more.
 */
import { CommandClock } from '../src/net/commands';
import { LocalPredictor } from '../src/net/predict';
import { encodeInput, type RoomSetup } from '../src/net/protocol';
import { applySnapshot, decodeSnapshot } from '../src/net/snapshot';
import { CLASSIC_GYM, type ArenaDef } from '../src/sim/arena';
import { carriedFlag, createGame } from '../src/sim/game';
import { mapFromArena } from '../src/sim/map';
import { DT } from '../src/sim/tuning';
import { NO_INPUT, type GameState, type Mode, type PlayerInput, type SimEvent } from '../src/sim/types';

const base = process.argv[2] ?? 'http://127.0.0.1:8788';
const seconds = Number(process.argv[3] ?? 20);

const mode = (process.argv[4] ?? 'classic') as Mode;
const OPEN: ArenaDef = {
  id: 'check.open', name: 'Open', open: true, bare: true,
  court: { halfLength: 14, halfWidth: 8 }, bounds: { minX: -15, maxX: 15, minZ: -10, maxZ: 10, height: 30 },
  boxes: [{ kind: 'obstacle', min: { x: -1, y: 0, z: 3 }, max: { x: 1, y: 2, z: 5 } }],
  flags: [{ team: 0, x: -11, z: 0 }, { team: 1, x: 11, z: 0 }],
};

const { code } = (await fetch(`${base}/api/rooms`, { method: 'POST', body: JSON.stringify({ teamSize: 2, ...(mode !== 'classic' && { mode, map: mapFromArena(OPEN) }) }) }).then((r) => r.json())) as { code: string };
const ws = new WebSocket(`${base.replace('http', 'ws')}/rt/room?code=${code}`);
ws.binaryType = 'arraybuffer';

let latest: GameState | undefined;
let myId = -1;
let seq = 0;
const predictor = new LocalPredictor();
const clock = new CommandClock();
const sentAt = new Map<number, number>();
const fixes: number[] = [];
const lags: number[] = [];
const gaps: number[] = [];
let lastSnap = 0;
let maxAck = -1;
const seen: SimEvent[] = [];
let carryTicks = 0;
const t0 = performance.now();

ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', name: 'net-check' }));
ws.onmessage = (ev) => {
  const now = performance.now();
  if (typeof ev.data === 'string') {
    const msg = JSON.parse(ev.data) as RoomSetup & { t: string; playerId: number; seed: number; teamSize: number; e: SimEvent[] };
    if (msg.t === 'welcome') {
      myId = msg.playerId;
      latest = createGame({ seed: msg.seed, teamSize: msg.teamSize, humans: [myId], mode: msg.mode, arena: msg.arena ?? CLASSIC_GYM });
    }
    if (msg.t === 'events') seen.push(...msg.e);
    return;
  }
  if (!latest) return;
  const snap = decodeSnapshot(ev.data as ArrayBuffer);
  if (lastSnap) gaps.push(now - lastSnap);
  lastSnap = now;
  applySnapshot(latest, snap);
  const ack = snap.acks.find((a) => a.id === myId);
  if (!ack && predictor.player) return;
  predictor.reconcile(latest, latest.players[myId]!, ack ? ack.seq : -1);
  if (!ack) return;
  maxAck = Math.max(maxAck, ack.seq);
  // Skip the first 3 s (countdown, cushion settling).
  if (now - t0 > 3000 && latest.phase === 'play') fixes.push(predictor.lastCorrection);
  const t = sentAt.get(ack.seq);
  if (t !== undefined) lags.push(now - t);
  for (const k of sentAt.keys()) { if (k > ack.seq) break; sentAt.delete(k); }
};

let last = performance.now();
const timer = setInterval(() => {
  const now = performance.now();
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (!latest || ws.readyState !== WebSocket.OPEN) return;
  const input: PlayerInput = { ...NO_INPUT, moveX: Math.floor((now - t0) / 500) % 2 ? 1 : -1, yaw: latest.players[myId]!.yaw };
  if (mode === 'ctf') {
    const me = predictor.player ?? latest.players[myId]!;
    const carrying = carriedFlag(latest, me);
    if (carrying) carryTicks++;
    const goal = latest.flags[me.team]!.home;
    const at = carrying ? goal : latest.flags[1 - me.team]!.pos;
    Object.assign(input, { moveX: 0, moveZ: 1, sprint: true, yaw: Math.atan2(me.pos.z - at.z, at.x - me.pos.x) });
  }
  for (const cmd of clock.frame(dt, input)) {
    ws.send(encodeInput(seq, cmd));
    predictor.advance(latest, seq, cmd, DT);
    sentAt.set(seq++, now);
  }
}, 1000 / 60);

await new Promise((r) => setTimeout(r, seconds * 1000));
clearInterval(timer);
ws.close();

const q = (xs: number[], f: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(f * (s.length - 1))]! : NaN;
};
const row = (name: string, xs: number[], unit: string, scale = 1) =>
  console.log(`${name.padEnd(10)} p50 ${(q(xs, 0.5) * scale).toFixed(1)} ${unit}  p90 ${(q(xs, 0.9) * scale).toFixed(1)} ${unit}  max ${(q(xs, 1) * scale).toFixed(1)} ${unit}  (${xs.length})`);
console.log(`room ${code} at ${base}, ${seconds} s, ${seq} commands sent, newest ack ${maxAck}`);
row('fix', fixes, 'cm', 100);
row('input lag', lags, 'ms');
row('snap gap', gaps, 'ms');
const n = (t: SimEvent['t']) => seen.filter((e) => e.t === t && (!('player' in e) || e.player === myId)).length;
if (mode === 'ctf') console.log(`flag: took it ${n('flag_take')}, carried it for ${carryTicks} frames, captures ${n('capture')}`);
const ok = maxAck > 0 && latest?.mode === mode && (mode !== 'ctf' || (n('flag_take') > 0 && carryTicks > 0)) && q(fixes, 0.9) < 0.02;
console.log(ok ? 'NET CHECK: OK' : 'NET CHECK: FAIL');
process.exit(ok ? 0 : 1);
