import { describe, expect, it } from 'vitest';
import { botInputs, createBrain, type BotBrain } from '../bots/bot';
import type { ArenaDef, Box } from './arena';
import { createGame, step } from './game';
import { v3 } from './math';
import { NO_INPUT, type GameState, type PlayerInput } from './types';

const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Box =>
  ({ kind: 'obstacle', min: { x: x0, y: y0, z: z0 }, max: { x: x1, y: y1, z: z1 } });

/** Bare ground, no walls, no centerline. */
const OPEN: ArenaDef = {
  id: 'test.open', name: 'Open', open: true, bare: true,
  court: { halfLength: 14, halfWidth: 8 },
  bounds: { minX: -15, maxX: 15, minZ: -10, maxZ: 10, height: 30 },
  boxes: [],
};

const idle = (s: GameState): PlayerInput[] => s.players.map((p) => ({ ...NO_INPUT, yaw: p.yaw, pitch: p.pitch }));
function playing(arena: ArenaDef, teamSize = 1): GameState {
  const s = createGame({ seed: 1, teamSize, humans: [0], arena });
  while (s.phase !== 'play') step(s, idle(s));
  return s;
}

describe('open arenas (no centerline)', () => {
  it('nobody is out for going anywhere on the ground', () => {
    const s = playing(OPEN);
    s.players[0]!.pos = v3(12, 0, 3);
    s.players[1]!.pos = v3(-12, 0, -3);
    step(s, idle(s));
    expect(s.players.map((p) => p.life)).toEqual(['active', 'active']);
  });

  it('overtime does not shrink the arena', () => {
    const s = playing(OPEN);
    s.roundT = 400;
    step(s, idle(s));
    expect(s.backLine).toBe(OPEN.court.halfLength);
  });

  it('uses team points first, and "anyone" points for a team with none', () => {
    const spawns = [{ team: 0 as const, x: -5, z: 2, yaw: 0 }, { team: 2 as const, x: 3, y: 2, z: 3, yaw: 1 }];
    const s = createGame({ seed: 1, teamSize: 1, arena: { ...OPEN, spawns } });
    expect(s.players[0]!.pos).toEqual(v3(-5, 0, 2));
    expect(s.players[1]!.pos).toEqual(v3(3, 2, 3));
  });

  it('a court ignores "anyone" points: they could be on the wrong side of the line', () => {
    const s = createGame({ seed: 1, teamSize: 1, arena: { ...OPEN, open: false, spawns: [{ team: 2, x: -5, z: 0, yaw: 0 }] } });
    expect(s.players[1]!.pos.x).toBeGreaterThan(0);
  });

  it('balls start on the ball starts, at their height, and extras do not overlap', () => {
    const s = createGame({ seed: 1, teamSize: 1, ballTypes: ['standard', 'standard', 'standard'], arena: { ...OPEN, ballSpawns: [{ x: 4, y: 1, z: 4 }, { x: -4, z: -4 }] } });
    expect(s.balls[0]!.pos).toMatchObject({ x: 4, z: 4 });
    expect(s.balls[0]!.pos.y).toBeGreaterThan(1);
    expect(s.balls[1]!.pos).toMatchObject({ x: -4, z: -4 });
    expect(Math.hypot(s.balls[2]!.pos.x - 4, s.balls[2]!.pos.z - 4)).toBeGreaterThan(0.4);
  });
});

describe('ground with no walls', () => {
  it('holds players in at the edge', () => {
    const s = playing(OPEN);
    const p = s.players[0]!;
    for (let i = 0; i < 600; i++) step(s, s.players.map((q) => ({ ...NO_INPUT, yaw: 0, moveZ: q === p ? 1 : 0, sprint: q === p })));
    expect(p.pos.x).toBeGreaterThan(14);
    expect(p.pos.x).toBeLessThan(15);
  });

  it('a hard throw at the edge bounces back instead of leaving', () => {
    const s = playing(OPEN);
    const b = s.balls[0]!;
    b.state = 'live'; b.pos = v3(13, 5, 8); b.vel = v3(40, 0, 30);
    for (let i = 0; i < 300; i++) {
      step(s, idle(s));
      expect(Math.abs(b.pos.x)).toBeLessThan(15);
      expect(Math.abs(b.pos.z)).toBeLessThan(10);
    }
  });

  it('jumping under a bridge bumps your head and leaves you where you were', () => {
    const s = playing({ ...OPEN, boxes: [box(-8, 2.1, -3, -2, 2.5, 3)] });
    const p = s.players[0]!;
    p.pos = v3(-5, 0, 0);
    for (let i = 0; i < 40; i++) {
      step(s, s.players.map((q) => ({ ...NO_INPUT, yaw: q.yaw, jump: q === p && i === 1 })));
      expect(p.pos.x).toBeCloseTo(-5);
      expect(p.pos.y).toBeLessThan(0.5);
    }
  });

  it('stairs of quarter-metre steps can be walked up', () => {
    const boxes = Array.from({ length: 8 }, (_, i) => box(-5 + i * 0.5, 0, -2, -4.5 + i * 0.5, (i + 1) * 0.25, 2));
    const s = playing({ ...OPEN, boxes: [...boxes, box(-1, 0, -2, 3, 2, 2)] });
    const p = s.players[0]!;
    p.pos = v3(-7, 0, 0);
    let top = 0;
    for (let i = 0; i < 120; i++) { step(s, s.players.map((q) => ({ ...NO_INPUT, yaw: 0, moveZ: q === p ? 1 : 0 }))); top = Math.max(top, p.pos.y); }
    expect(top).toBeCloseTo(2);
  });
});

/** Bot matches on an open arena with cover and a platform: the longest spell with no throw, in seconds. */
function longestLull(arena: ArenaDef, seed: number, teamSize: number, seconds: number): { lull: number; kos: number; line: number } {
  const s = createGame({ seed, teamSize, arena, humans: [] });
  const brains = new Map<number, BotBrain>(s.players.map((p) => [p.id, createBrain(p, 'medium', seed + p.id)]));
  const inputs = idle(s);
  let last = 0, lull = 0, kos = 0, line = 0;
  for (let i = 0; i < seconds * 60; i++) {
    botInputs(s, brains, inputs);
    for (const e of step(s, inputs)) {
      if (e.t === 'throw') { lull = Math.max(lull, i - last); last = i; }
      if (e.t === 'ko') { kos++; if (e.cause === 'line') line++; }
    }
  }
  return { lull: Math.max(lull, seconds * 60 - last) / 60, kos, line };
}

describe('bots on open arenas', () => {
  it('keep playing, and are never out for crossing the middle', () => {
    const cover = [box(-6, 0, -4, -4, 1.2, 4), box(4, 0, -4, 6, 1.2, 4), box(-2, 0, -1, 2, 0.25, 1)];
    const runs = [1, 2, 3, 4, 5, 6].map((seed) => longestLull({ ...OPEN, boxes: cover }, seed, 3, 120));
    for (const r of runs) { expect(r.kos).toBeGreaterThan(3); expect(r.line).toBe(0); expect(r.lull).toBeLessThan(40); }
  });
});
