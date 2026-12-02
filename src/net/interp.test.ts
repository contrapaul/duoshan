import { describe, expect, it } from 'vitest';
import { botInputs, createBrain } from '../bots/bot';
import { createGame, step } from '../sim/game';
import { NO_INPUT, type SimEvent } from '../sim/types';
import { decodeSnapshot, encodeSnapshot, type Snapshot } from './snapshot';
import { EventQueue, MAX_DELAY_MS, placePlayers, SnapBuffer } from './interp';

const TICK_MS = 1000 / 60;

function snapAt(tick: number, x: number): Snapshot {
  const s = createGame({ seed: 1, teamSize: 2 });
  s.tick = tick;
  s.players[1]!.pos = { x, y: 0, z: 0 };
  return decodeSnapshot(encodeSnapshot(s));
}

/** Feed 30 Hz snapshots of a player walking +x at 4.5 m/s, with arrival times from `late(i)` (ms). */
function walk(late: (i: number) => number, n = 90) {
  const buf = new SnapBuffer();
  const arrivals: { at: number; snap: Snapshot }[] = [];
  for (let i = 0; i < n; i++) {
    const tick = 2 * i;
    // A WebSocket runs over TCP, so a late snapshot holds up the ones behind it.
    const at = Math.max(40 + tick * TICK_MS + late(i), arrivals[i - 1]?.at ?? 0);
    arrivals.push({ at, snap: snapAt(tick, 4.5 * tick / 60) });
  }
  return { buf, arrivals };
}

/** Render at 60 fps; return the drawn x of player 1 each frame. */
function render(buf: SnapBuffer, arrivals: { at: number; snap: Snapshot }[], until: number): number[] {
  const xs: number[] = [];
  let k = 0;
  for (let now = 0; now < until; now += TICK_MS) {
    while (k < arrivals.length && arrivals[k]!.at <= now) buf.push(arrivals[k++]!.snap, arrivals[k - 1]!.at);
    const f = buf.frame(now, TICK_MS);
    if (f) xs.push(placePlayers(f)[1]!.x);
  }
  return xs;
}

describe('SnapBuffer', () => {
  it('draws smooth motion from evenly spaced snapshots', () => {
    const { buf, arrivals } = walk(() => 0);
    const xs = render(buf, arrivals, 1400).slice(20);
    for (let i = 1; i < xs.length; i++) {
      const step = xs[i]! - xs[i - 1]!;
      expect(step).toBeGreaterThan(0.05); // 4.5 m/s / 60 fps = 0.075 m per frame
      expect(step).toBeLessThan(0.1);
    }
  });

  it('stays smooth when snapshots arrive late and in bursts', () => {
    // Every 8th snapshot is held back 150 ms, so it arrives with the next few at once.
    const { buf, arrivals } = walk((i) => (i % 8 === 0 ? 150 : i % 8 < 4 ? 150 - (i % 8) * 33 : 0), 150);
    const xs = render(buf, arrivals, 2400).slice(80);
    let frozen = 0;
    for (let i = 1; i < xs.length; i++) {
      const step = xs[i]! - xs[i - 1]!;
      if (step < 0.02) frozen++;
      expect(step).toBeLessThan(0.2); // never a visible jump
    }
    expect(frozen).toBeLessThanOrEqual(2);
    expect(buf.delayMs).toBeLessThanOrEqual(MAX_DELAY_MS);
  });

  it('ignores duplicate and out-of-order snapshots', () => {
    const buf = new SnapBuffer();
    buf.push(snapAt(10, 1), 0);
    buf.push(snapAt(8, 0), 5);
    buf.push(snapAt(10, 1), 6);
    expect(buf.newest!.tick).toBe(10);
  });
});

describe('EventQueue', () => {
  it('plays a knockout only once the drawn snapshot shows the player out', () => {
    // A real bot match, sent the way the referee sends it: events every tick, a snapshot every 2.
    const s = createGame({ seed: 4, teamSize: 2 });
    const brains = new Map(s.players.map((p) => [p.id, createBrain(p, 'medium', 4)]));
    const wire: { at: number; snap?: Snapshot; events?: SimEvent[] }[] = [];
    let at = 0;
    for (let t = 0; t < 60 * 60; t++) {
      const inputs = s.players.map(() => NO_INPUT);
      botInputs(s, brains, inputs);
      step(s, inputs);
      at = Math.max(at, 40 + s.tick * TICK_MS + (t % 7 === 0 ? 120 : 0)); // in order, sometimes late
      if (s.events.length > 0) { wire.push({ at, events: [...s.events] }); s.events.length = 0; }
      if (s.tick % 2 === 0) wire.push({ at, snap: decodeSnapshot(encodeSnapshot(s)) });
    }
    const buf = new SnapBuffer();
    const q = new EventQueue<SimEvent>();
    let k = 0;
    let kos = 0;
    for (let now = 0; k < wire.length; now += TICK_MS) {
      while (k < wire.length && wire[k]!.at <= now) {
        const m = wire[k++]!;
        if (m.snap) buf.push(m.snap, m.at);
        else q.push(buf.newest?.tick ?? 0, m.events!);
      }
      const f = buf.frame(now, TICK_MS);
      if (!f) continue;
      for (const events of q.due(f.a.tick)) {
        for (const e of events) {
          if (e.t !== 'ko') continue;
          kos++;
          expect(f.a.players[e.player]!.life).toBe('out');
        }
      }
    }
    expect(kos).toBeGreaterThan(0);
  });
});
