import { describe, expect, it } from 'vitest';
import { createGame } from '../sim/game';
import { BALLS, GRAVITY, PLAYER } from '../sim/tuning';
import { NO_INPUT } from '../sim/types';
import { predictBall, predictLocal, PREDICT_MAX_S } from './predict';

describe('online prediction (slice 2c)', () => {
  it('moves a live ball along its velocity with its own gravity', () => {
    const s = createGame({ seed: 1, teamSize: 1 });
    const b = s.balls[0]!;
    Object.assign(b, { state: 'live', pos: { x: 0, y: 2, z: 0 }, vel: { x: 12, y: 0, z: 0 } });
    const p = predictBall(b, 0.03)!;
    expect(p.x).toBeCloseTo(0.36, 5);
    expect(p.y).toBeCloseTo(2 - 0.5 * GRAVITY * BALLS[b.type].gravityScale * 0.03 * 0.03, 5);
  });

  it('leaves a resting or held ball to normal interpolation', () => {
    const s = createGame({ seed: 1, teamSize: 1 });
    expect(predictBall(s.balls[0]!, 0.03)).toBeUndefined();
  });

  it('caps the prediction time so a stalled connection does not fling the ball', () => {
    const s = createGame({ seed: 1, teamSize: 1 });
    const b = s.balls[0]!;
    Object.assign(b, { state: 'live', pos: { x: 0, y: 5, z: 0 }, vel: { x: 10, y: 0, z: 0 } });
    expect(predictBall(b, 5)!.x).toBeCloseTo(10 * PREDICT_MAX_S, 5);
  });

  it('moves the local player toward its input at run speed', () => {
    const s = createGame({ seed: 1, teamSize: 1 });
    const me = s.players[0]!;
    me.pos = { x: -3, y: 0, z: 0 };
    me.vel = { x: 0, y: 0, z: 0 };
    me.onGround = true;
    // yaw 0 faces +x in the sim's convention (viewDir).
    const p = predictLocal(me, { ...NO_INPUT, moveZ: 1, yaw: 0 }, 0.02)!;
    expect(p.x).toBeCloseTo(-3 + PLAYER.runSpeed * 0.02, 5);
    expect(p.z).toBeCloseTo(0, 5);
  });

  it('does not predict a tripped or knocked-out player', () => {
    const s = createGame({ seed: 1, teamSize: 1 });
    const me = s.players[0]!;
    me.life = 'tripped';
    expect(predictLocal(me, { ...NO_INPUT, moveZ: 1 }, 0.02)).toBeUndefined();
  });
});
