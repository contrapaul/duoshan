/**
 * Online movement over a fake network: client prediction against the
 * referee's tick loop, with the same command code both ends use. Measures how
 * far the referee's answer pulls you from where the client predicted you (the
 * "skate"). Ping and jitter are estimates; the live snapshot gaps measured on
 * 2026-12-01 (p90 70 ms, p99 159 ms) are in the same range.
 */
import { describe, expect, it } from 'vitest';
import { createGame, step } from '../sim/game';
import { NO_INPUT, type PlayerInput } from '../sim/types';
import { CommandClock, CommandQueue } from './commands';
import { LocalPredictor } from './predict';
import { applySnapshot, decodeSnapshot, encodeSnapshot } from './snapshot';
import { DT } from '../sim/tuning';

const TICK_MS = 1000 / 60;

function playing() {
  const s = createGame({ seed: 3, teamSize: 2, humans: [0] });
  s.phase = 'play';
  return s;
}

/** Deterministic PRNG for jitter. */
function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

interface Net { fps: number; pingMs: number; jitterMs: number; timerLateMs: number }

/** Run 8 s of strafing left and right; corrections (metres) and the referee's queue depth after the first 2 s. */
function play(net: Net): { corrections: number[]; depth: number } {
  const r = rng(7);
  const server = playing();
  const latest = playing();
  const pr = new LocalPredictor();
  pr.reconcile(latest, latest.players[0]!, -1);
  const clock = new CommandClock();
  const queue = new CommandQueue();
  const toServer: { at: number; seq: number; input: PlayerInput }[] = [];
  const toClient: { at: number; bytes: ReturnType<typeof encodeSnapshot> }[] = [];
  let lastUp = 0, lastDown = 0, seq = 0, ticks = 0, nextTimer = 0, nextFrame = 0;
  const corrections: number[] = [];
  let depthSum = 0, depthN = 0;
  const frameMs = 1000 / net.fps;
  for (let now = 0; now < 8000; now += 0.5) {
    if (now >= nextFrame) {
      nextFrame += frameMs;
      const input: PlayerInput = { ...NO_INPUT, moveX: Math.floor(now / 500) % 2 ? 1 : -1, yaw: 0 };
      for (const cmd of clock.frame(frameMs / 1000, input)) {
        // A WebSocket runs over TCP, so a late packet holds up the ones behind it.
        lastUp = Math.max(now + net.pingMs / 2 + r() * net.jitterMs, lastUp);
        toServer.push({ at: lastUp, seq, input: cmd });
        pr.advance(latest, seq++, cmd, DT);
      }
    }
    while (toServer.length && toServer[0]!.at <= now) {
      const m = toServer.shift()!;
      queue.push(m.seq, m.input);
    }
    // Referee timer; a Durable Object timer can fire late and then catch up.
    if (now >= nextTimer) {
      const due = Math.floor(now / TICK_MS);
      while (ticks < due) {
        const inputs = server.players.map(() => NO_INPUT);
        inputs[0] = queue.next();
        if (now > 2000) { depthSum += queue.depth; depthN++; }
        step(server, inputs);
        ticks++;
        if (ticks % 2 === 0) {
          lastDown = Math.max(now + net.pingMs / 2 + r() * net.jitterMs, lastDown);
          toClient.push({ at: lastDown, bytes: encodeSnapshot(server, [{ id: 0, seq: queue.applied }]) });
        }
      }
      nextTimer = now + TICK_MS + r() * net.timerLateMs;
    }
    while (toClient.length && toClient[0]!.at <= now) {
      const snap = decodeSnapshot(toClient.shift()!.bytes);
      applySnapshot(latest, snap);
      const before = pr.display!;
      pr.reconcile(latest, latest.players[0]!, snap.acks[0]!.seq);
      const p = pr.player!.pos;
      if (now > 2000) corrections.push(Math.hypot(before.x - p.x, before.z - p.z));
    }
  }
  return { corrections, depth: depthSum / depthN };
}

function p90(c: number[]): number {
  const s = [...c].sort((a, b) => a - b);
  return s[Math.floor(0.9 * (s.length - 1))]!;
}

describe('online movement over a fake network', () => {
  it.each<[string, Net]>([
    ['LAN, 60 fps', { fps: 60, pingMs: 10, jitterMs: 0, timerLateMs: 0 }],
    ['LAN, 120 fps', { fps: 120, pingMs: 10, jitterMs: 0, timerLateMs: 0 }],
    ['LAN, 50 fps', { fps: 50, pingMs: 10, jitterMs: 0, timerLateMs: 0 }],
    ['LAN, 30 fps', { fps: 30, pingMs: 10, jitterMs: 0, timerLateMs: 0 }],
    ['far away, 40 ms jitter', { fps: 60, pingMs: 180, jitterMs: 40, timerLateMs: 0 }],
    ['far away, 120 fps, 40 ms jitter', { fps: 120, pingMs: 180, jitterMs: 40, timerLateMs: 0 }],
    ['far away, jitter, late referee timer', { fps: 60, pingMs: 180, jitterMs: 40, timerLateMs: 30 }],
    ['VPN, 300 ms ping, 150 ms jitter', { fps: 60, pingMs: 300, jitterMs: 150, timerLateMs: 0 }],
  ])('%s: the referee agrees with the prediction', (_name, net) => {
    const { corrections: c, depth } = play(net);
    const max = Math.max(...c);
    console.log(`${_name.padEnd(38)} p90 ${p90(c).toFixed(3)} m  max ${max.toFixed(3)} m  queue ${depth.toFixed(1)}`);
    expect(p90(c)).toBeLessThan(0.01);
    // Each queued command is 16.7 ms of input lag: 40 ms of jitter needs about 3.
    expect(depth).toBeLessThan(net.jitterMs + net.timerLateMs > 0 ? 5 : 2);
  });
});
