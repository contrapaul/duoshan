import { describe, expect, it } from 'vitest';
import { createGame, step } from '../sim/game';
import { DT, PLAYER } from '../sim/tuning';
import { CommandClock } from './commands';
import { NO_INPUT, type PlayerInput } from '../sim/types';
import { LocalPredictor } from './predict';
import { applySnapshot, decodeSnapshot, encodeSnapshot } from './snapshot';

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

  it('predicts a tumble dodge through the wire format without a correction', () => {
    const server = playing();
    const client = playing();
    const pr = new LocalPredictor();
    pr.reconcile(client, client.players[0]!, -1);
    const inputs: PlayerInput[] = [];
    for (let i = 0; i < 90; i++) inputs.push({ ...NO_INPUT, moveX: 1, moveZ: i > 30 ? -1 : 0, yaw: 0, dodge: i >= 10 && i < 14 });
    const LAG = 18;
    let worst = 0, dived = false;
    inputs.forEach((inp, i) => {
      pr.advance(client, i, inp, DT);
      dived ||= pr.player!.diveT > 0;
      if (i < LAG) return;
      const all = server.players.map(() => NO_INPUT);
      all[0] = inputs[i - LAG]!;
      step(server, all);
      if (i % 2) return;
      applySnapshot(client, decodeSnapshot(encodeSnapshot(server)));
      pr.reconcile(client, client.players[0]!, i - LAG);
      worst = Math.max(worst, pr.lastCorrection);
    });
    expect(dived).toBe(true);
    expect(worst).toBeLessThan(0.03);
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

describe('LocalPredictor actions', () => {
  function withBall(s: ReturnType<typeof playing>) {
    const me = s.players[0]!;
    const b = s.balls[0]!;
    b.state = 'held'; b.holder = 0; me.held = 0;
    return s;
  }
  const aimInput = (primary: boolean): PlayerInput => ({ ...NO_INPUT, primary, yaw: 0 });

  it('charges a throw at once, tick by tick', () => {
    const s = withBall(playing());
    const pr = new LocalPredictor();
    pr.reconcile(s, s.players[0]!, -1);
    for (let i = 0; i < 20; i++) pr.advance(s, i, aimInput(true), DT);
    const a = pr.player!.action;
    expect(a.kind).toBe('aim');
    expect(a.kind === 'aim' && a.t).toBeCloseTo(20 * DT, 5);
  });

  it('matches the referee charge exactly after replay', () => {
    const server = withBall(playing());
    const client = withBall(playing());
    const pr = new LocalPredictor();
    pr.reconcile(client, client.players[0]!, -1);
    for (let i = 0; i < 30; i++) pr.advance(client, i, aimInput(true), DT);
    for (let i = 0; i < 12; i++) {
      const all = server.players.map(() => NO_INPUT);
      all[0] = aimInput(true);
      step(server, all);
    }
    pr.reconcile(client, server.players[0]!, 11);
    const a = pr.player!.action;
    expect(a.kind === 'aim' && a.t).toBeCloseTo(30 * DT, 5);
  });

  it('predicts a pickup without touching the shared balls, and holds the aim after a throw until the referee throws', () => {
    const s = playing();
    const me = s.players[0]!;
    const b = s.balls[0]!;
    b.state = 'rest'; b.pos = { x: me.pos.x, y: 0.15, z: me.pos.z + 0.3 }; b.vel = { x: 0, y: 0, z: 0 };
    const pr = new LocalPredictor();
    pr.reconcile(s, me, -1);
    let seq = 0;
    pr.advance(s, seq++, { ...NO_INPUT, use: true, yaw: 0 }, DT);
    for (let i = 0; i < 60 && pr.player!.held < 0; i++) pr.advance(s, seq++, { ...NO_INPUT, yaw: 0 }, DT);
    expect(pr.player!.held).toBe(0);
    expect(b.state).toBe('rest'); // the referee's ball is untouched
    // Aim, release: the prediction throws, the aim is remembered.
    for (let i = 0; i < 40; i++) pr.advance(s, seq++, aimInput(true), DT);
    for (let i = 0; i < 10; i++) pr.advance(s, seq++, aimInput(false), DT);
    expect(pr.player!.held).toBe(-1);
    expect(pr.thrownFrom?.kind).toBe('aim');
    expect(b.state).toBe('rest');
  });

  it('walking over a ball picks it up once, on the same tick as the referee, through the wire format', () => {
    const server = playing();
    const client = playing();
    for (const s of [server, client]) {
      const me = s.players[0]!;
      Object.assign(s.balls[0]!, { state: 'rest', pos: { x: me.pos.x + 2, y: 0.15, z: me.pos.z }, vel: { x: 0, y: 0, z: 0 } });
    }
    const pr = new LocalPredictor();
    pr.reconcile(client, client.players[0]!, -1);
    const go: PlayerInput = { ...NO_INPUT, moveZ: 1, yaw: 0 };
    const LAG = 18;
    const predicted: number[] = [], real: number[] = [];
    for (let i = 0; i < 70; i++) {
      pr.advance(client, i, go, DT);
      predicted.push(pr.player!.held);
      if (i < LAG) continue;
      const all = server.players.map(() => NO_INPUT);
      all[0] = go;
      step(server, all);
      real.push(server.players[0]!.held);
      if (i % 2) continue;
      applySnapshot(client, decodeSnapshot(encodeSnapshot(server)));
      pr.reconcile(client, client.players[0]!, i - LAG);
    }
    expect(real.indexOf(0)).toBeGreaterThan(0);
    expect(predicted.indexOf(0)).toBe(real.indexOf(0));
    expect(predicted.slice(predicted.indexOf(0)).every((h) => h === 0)).toBe(true); // never flickers
  });

  it('draws evenly between ticks, whatever the frame rate', () => {
    const s = playing();
    const pr = new LocalPredictor();
    pr.reconcile(s, s.players[0]!, -1);
    const clock = new CommandClock();
    const go: PlayerInput = { ...NO_INPUT, moveZ: 1, yaw: 0 };
    let seq = 0, last = 0;
    const steps: number[] = [];
    for (let f = 0; f < 200; f++) {
      for (const c of clock.frame(1 / 144, go)) pr.advance(s, seq++, c, DT);
      const x = pr.displayAt(clock.alpha)!.x;
      if (f > 60) steps.push(x - last);
      last = x;
    }
    for (const d of steps) expect(d).toBeCloseTo(PLAYER.runSpeed / 144, 4);
  });
});
