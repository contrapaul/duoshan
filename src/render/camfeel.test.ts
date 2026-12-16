import { describe, expect, it } from 'vitest';
import { cameraFeel, newFeelState, type FeelInput, type FeelState } from './camfeel';

function input(over: Partial<FeelInput> = {}): FeelInput {
  return {
    dt: 1 / 60, speed: 0, forward: 0, strafe: 0, vy: 0,
    onGround: true, sprinting: false, crouching: false, sliding: false,
    dashT: -1, dashSide: 0, thirdPerson: false, ...over,
  };
}

function run(st: FeelState, p: FeelInput, seconds: number): ReturnType<typeof cameraFeel> {
  let o = cameraFeel(st, p);
  const frames = Math.round(seconds / p.dt);
  for (let i = 0; i < frames; i++) o = cameraFeel(st, p);
  return o;
}

function runDt(st: FeelState, over: Partial<FeelInput>, seconds: number, dt: number): ReturnType<typeof cameraFeel> {
  const inp = input({ dt, ...over });
  let o = cameraFeel(st, inp);
  const frames = Math.round(seconds / dt);
  for (let i = 0; i < frames; i++) o = cameraFeel(st, inp);
  return o;
}

describe('cameraFeel', () => {
  it('standing still gives all zeros after settling', () => {
    const st = newFeelState();
    const o = run(st, input(), 1.0);
    expect(o.y).toBeCloseTo(0, 3);
    expect(o.side).toBeCloseTo(0, 3);
    expect(o.roll).toBeCloseTo(0, 3);
    expect(o.pitch).toBeCloseTo(0, 3);
    expect(o.fov).toBeCloseTo(0, 3);
  });

  it('sprinting settles near fov +8 within 0.5 s at 60 fps and 30 fps', () => {
    const st60 = newFeelState();
    const o60 = runDt(st60, { speed: 7, forward: 7, sprinting: true }, 0.5, 1 / 60);
    const st30 = newFeelState();
    const o30 = runDt(st30, { speed: 7, forward: 7, sprinting: true }, 0.5, 1 / 30);
    expect(o60.fov).toBeGreaterThan(9);
    expect(o60.fov).toBeLessThanOrEqual(12);
    expect(Math.abs(o60.fov - o30.fov) / o60.fov).toBeLessThan(0.1);
  });

  it('landing from vy = -6 dips then returns to 0 within 0.4 s', () => {
    const st = newFeelState();
    // Airborne a moment with vy = -6.
    run(st, input({ onGround: false, vy: -6 }), 0.2);
    // Land this frame.
    const landing = cameraFeel(st, input({ onGround: true, vy: -6 }));
    expect(landing.y).toBeLessThan(-0.05); // dipped down
    const after = run(st, input({ onGround: true, vy: 0 }), 0.4);
    expect(Math.abs(after.y)).toBeLessThan(0.02);
  });

  it('bobs twice per stride in first person and not at all in third', () => {
    const turns = (thirdPerson: boolean) => {
      const st = newFeelState();
      const inp = input({ speed: 7, forward: 7, sprinting: true, thirdPerson });
      run(st, inp, 2);
      let n = 0, a = cameraFeel(st, inp).y, b = cameraFeel(st, inp).y;
      for (let i = 0; i < 120; i++) { const c = cameraFeel(st, inp).y; if (b > a + 1e-6 && b > c + 1e-6) n++; a = b; b = c; }
      return n / 2; // peaks per second
    };
    expect(turns(false)).toBeGreaterThan(2.5);
    expect(turns(false)).toBeLessThan(4);
    expect(turns(true)).toBe(0);
  });

  it('bob is zero in the air', () => {
    const st = newFeelState();
    run(st, input({ speed: 4.5, forward: 4.5 }), 1.0); // settle bob
    const o = run(st, input({ onGround: false, vy: 2, speed: 4.5, forward: 4.5 }), 0.5);
    expect(o.side).toBeLessThan(0.005);
    expect(o.y).toBeLessThan(0.02);
  });

  it('caps hold under extreme inputs', () => {
    const st = newFeelState();
    const o = runDt(st, {
      speed: 10, forward: 10, strafe: 10, sprinting: true, sliding: true,
      dashT: 0.1, dashSide: 1, onGround: true, vy: 0,
    }, 0.4, 1 / 60);
    expect(Math.abs(o.y)).toBeLessThanOrEqual(0.15 + 1e-6);
    expect(Math.abs(o.side)).toBeLessThanOrEqual(0.03 + 1e-6);
    expect(Math.abs(o.roll)).toBeLessThanOrEqual(0.08 + 1e-6);
    expect(o.fov).toBeGreaterThanOrEqual(0);
    expect(o.fov).toBeLessThanOrEqual(12 + 1e-6);
  });
});
