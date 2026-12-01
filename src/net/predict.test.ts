import { describe, expect, it } from 'vitest';
import { createGame, step } from '../sim/game';
import { DT } from '../sim/tuning';
import { NO_INPUT, type PlayerInput } from '../sim/types';
import { LocalPredictor } from './predict';

function playing() {
  const s = createGame({ seed: 3, teamSize: 2, humans: [0] });
  s.phase = 'play';
  return s;
}

describe('LocalPredictor', () => {
  it('moves you at once, before the referee has seen the input', () => {
    const s = playing();
    const me = s.players[0]!;
    const pr = new LocalPredictor();
    pr.reconcile(s, me, -1);
    const start = { ...me.pos };
    const fwd: PlayerInput = { ...NO_INPUT, moveZ: 1, yaw: me.yaw };
    for (let i = 0; i < 30; i++) pr.advance(s, i, fwd, DT);
    const d = pr.display!;
    expect(Math.hypot(d.x - start.x, d.z - start.z)).toBeGreaterThan(1.5); // 0.5 s at run speed
  });

  it('matches the referee exactly when the referee applied the same inputs', () => {
    const server = playing();
    const client = playing();
    const pr = new LocalPredictor();
    pr.reconcile(client, client.players[0]!, -1);
    const inputs: PlayerInput[] = [];
    for (let i = 0; i < 40; i++) inputs.push({ ...NO_INPUT, moveZ: 1, moveX: i > 20 ? 1 : 0, yaw: 0.3, sprint: i > 10 });
    // Client predicts all 40; the referee has only applied the first 25 so far.
    inputs.forEach((inp, i) => pr.advance(client, i, inp, DT));
    const ahead = pr.display!;
    for (let i = 0; i < 25; i++) {
      const all = server.players.map(() => NO_INPUT);
      all[0] = inputs[i]!;
      step(server, all);
    }
    pr.reconcile(client, server.players[0]!, 24);
    const after = pr.display!;
    // Replaying 25..39 from the referee's state lands where we already were.
    expect(Math.hypot(after.x - ahead.x, after.z - ahead.z)).toBeLessThan(0.01);
  });

  it('fades a correction out instead of jumping', () => {
    const s = playing();
    const me = s.players[0]!;
    const pr = new LocalPredictor();
    pr.reconcile(s, me, -1);
    pr.advance(s, 0, NO_INPUT, DT);
    const shifted = structuredClone(me);
    shifted.pos.x += 0.5; // the referee disagrees by 0.5 m
    const before = pr.display!;
    pr.reconcile(s, shifted, 0);
    expect(pr.display!.x).toBeCloseTo(before.x, 5); // no visible jump
    for (let i = 1; i < 30; i++) pr.advance(s, i, NO_INPUT, DT);
    expect(Math.abs(pr.display!.x - shifted.pos.x)).toBeLessThan(0.01); // settled on the referee
  });

  it('snaps on a teleport (respawn, round reset)', () => {
    const s = playing();
    const me = s.players[0]!;
    const pr = new LocalPredictor();
    pr.reconcile(s, me, -1);
    pr.advance(s, 0, NO_INPUT, DT);
    const moved = structuredClone(me);
    moved.pos.x += 8;
    pr.reconcile(s, moved, 0);
    expect(pr.display!.x).toBeCloseTo(moved.pos.x, 5);
  });
});
