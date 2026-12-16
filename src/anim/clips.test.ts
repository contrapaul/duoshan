import { describe, expect, it } from 'vitest';
import { computePose } from './clips';
import { footPath, lowestPoint, stride } from './gait';
import { newAnimState, type AnimInput, type AnimState } from './pose';

const IDLE: AnimInput = {
  body: 'masc', dt: 1 / 60, speed: 0, forward: 1, strafe: 0, pitch: 0, crouching: false, sliding: false,
  sprinting: false, airborne: false, dashT: -1, dashSide: 0, diveT: -1, diveDir: 0, holding: false, action: 'none', actionT: 0,
  windup: 0.5, sitting: false,
};

function poseAngles(pose: ReturnType<typeof computePose>): number[] {
  const out: number[] = [pose.pelvisY];
  for (const r of Object.values(pose.rot)) out.push(r[0], r[1], r[2]);
  return out;
}

describe('computePose acceptance', () => {
  it('throw arm goes back during aim and forward after release', () => {
    // Aim: arm cocks back.
    const st = newAnimState();
    for (let i = 0; i < 60; i++) computePose(st, { ...IDLE, holding: true, action: 'aim', actionT: i / 60, windup: 0.5 });
    // Compute once with actionT = windup to avoid mutation mismatch.
    const aimPose = computePose(st, { ...IDLE, holding: true, action: 'aim', actionT: 0.5, windup: 0.5 });
    expect(aimPose.rot.upperArmR[2]).toBeLessThan(-1.5);

    // Release: arm swings forward.
    const st2 = newAnimState();
    st2.throwT = 0.45;
    let passesTop = false;
    let across = false;
    for (let i = 0; i < 40; i++) {
      const whip = computePose(st2, { ...IDLE, holding: false });
      if (whip.rot.upperArmR[2] < -Math.PI) passesTop = true;
      const t = 1 - st2.throwT / 0.45;
      // The arm went over the top, so its angle is a full turn lower.
      const arm = whip.rot.upperArmR[2] + 2 * Math.PI;
      if (t > 0.18 && t < 0.5 && arm < 0.5 && arm > -0.2) across = true;
    }
    expect(passesTop).toBe(true);
    expect(across).toBe(true);
  });

  it('run is periodic and symmetric (left mirrors right half a cycle later)', () => {
    const makePose = (phase: number) => {
      const st = newAnimState();
      st.walkPhase = phase;
      return computePose(st, { ...IDLE, speed: 4.5 });
    };
    const a = makePose(0.7);
    const b = makePose(0.7 + Math.PI);
    expect(a.rot.thighR[2]).toBeCloseTo(b.rot.thighL[2], 1);
    expect(a.rot.thighL[2]).toBeCloseTo(b.rot.thighR[2], 1);
    expect(a.pelvisY).toBeCloseTo(b.pelvisY, 1);
  });

  it('returns finite numbers for every input except none', () => {
    const st = newAnimState();
    const cases: Array<Partial<AnimInput>> = [
      {},
      { crouching: true }, { sliding: true, speed: 8 }, { airborne: true }, { sitting: true },
      { sprinting: true, speed: 7 },
      { action: 'aim', actionT: 0.3, holding: true },
      { action: 'catch', actionT: 0.2 },
      { action: 'block', actionT: 0.3, holding: true },
      { action: 'pickup', actionT: 0.15, holding: true },
      { dashT: 0.1, dashSide: 1, speed: 12 },
      { strafe: 1, speed: 5 },
      { speed: 3, forward: 1, strafe: -0.5 },
    ];
    for (const c of cases) {
      const p = computePose(st, { ...IDLE, ...c });
      for (const v of poseAngles(p)) expect(Number.isFinite(v)).toBe(true);
    }
  });

  it('poses never snap at 60 fps: under 0.35 rad per frame, 0.45 for the knees, for every input except the release whip', () => {
    const inputs: Array<Partial<AnimInput>> = [
      {},
      { speed: 4.5 },
      { speed: 7, sprinting: true },
      { crouching: true, speed: 2.2 },
      { sliding: true, speed: 8 },
      { airborne: true },
      { sitting: true },
      { holding: true, action: 'aim', windup: 0.5 },
      { holding: true, action: 'block' },
      { action: 'catch' },
      { action: 'pickup' },
      { dashT: 0.1, dashSide: 1, speed: 12 },
      { strafe: 1, speed: 5 },
    ];
    // poseAngles: pelvisY, then x, y, z per part.
    const knees = new Set(PART_NAMES.flatMap((n, i) => (n.startsWith('shin') ? [3 + 3 * i] : [])));
    for (const c of inputs) {
      const st = newAnimState();
      // Warm both smoothing channels and phase in.
      let prev: number[] | null = null;
      let maxDelta = 0;
      for (let i = 0; i < 240; i++) {
        const p = { ...IDLE, ...c, dt: 1 / 60, actionT: i / 60 + (c.actionT ?? 0) };
        const pose = computePose(st, p);
        const vals = poseAngles(pose);
        if (prev) {
          // A running knee really does swing this fast (about 24 rad/s).
          for (let j = 0; j < vals.length; j++) maxDelta = Math.max(maxDelta, Math.abs(vals[j]! - prev[j]!) * (knees.has(j) ? 0.35 / 0.45 : 1));
        }
        prev = vals;
      }
      expect(maxDelta, JSON.stringify(c)).toBeLessThan(0.35);
    }
  });

  it('smoothing eases rather than snaps', () => {
    const st = newAnimState();
    let stand = computePose(st, IDLE);
    for (let i = 0; i < 30; i++) stand = computePose(st, IDLE);
    const p = computePose(st, { ...IDLE, crouching: true });
    expect(st.crouch).toBeLessThan(0.3);
    const a = poseAngles(stand);
    poseAngles(p).forEach((v, i) => expect(Math.abs(v - a[i]!)).toBeLessThan(0.15));
  });
});

import * as THREE from 'three';
import { PART_NAMES, partSpecs } from './skeleton';

/** World positions of a named part's pivot under a pose, like applyPose. */
function worldPivots(pose: ReturnType<typeof computePose>, body: 'masc' | 'fem' = 'masc'): Record<string, THREE.Vector3> {
  const root = Object.fromEntries(partSpecs(body).map((s) => [s.name, new THREE.Object3D()])) as Record<string, THREE.Object3D>;
  for (const s of partSpecs(body)) {
    const o = root[s.name]!;
    const r = pose.rot[s.name as keyof typeof pose.rot];
    o.rotation.set(r[0], r[1], r[2], 'XYZ');
    if (s.parent) o.position.set(s.pivot[0], s.pivot[1], s.pivot[2]);
    else o.position.set(pose.pelvisX, pose.pelvisY, pose.pelvisZ);
  }
  for (const s of partSpecs(body)) {
    const o = root[s.name]!;
    if (s.parent) root[s.parent]!.add(o);
  }
  root.pelvis!.updateMatrixWorld(true);
  const out: Record<string, THREE.Vector3> = {};
  for (const s of partSpecs(body)) out[s.name] = root[s.name]!.getWorldPosition(new THREE.Vector3());
  return out;
}

function headPivotY(pose: ReturnType<typeof computePose>, body: 'masc' | 'fem' = 'masc'): number {
  return worldPivots(pose, body).head!.y;
}

describe('full wind-up geometry', () => {
  it('the right hand is higher than the head pivot', () => {
    const st = newAnimState();
    const pose = computePose(st, { ...IDLE, holding: true, action: 'aim', actionT: 0.5, windup: 0.5 });
    const handY = worldPivots(pose).handR!.y;
    const headY = headPivotY(pose);
    expect(handY).toBeGreaterThan(headY);
  });

  it('whip: hand stays at the shoulder or above until the arm passes -PI', () => {
    const st = newAnimState();
    st.throwT = 0.45;
    let passedTop = false;
    for (let i = 0; i < 20; i++) {
      const pose = computePose(st, { ...IDLE, holding: false });
      if (pose.rot.upperArmR[2] < -Math.PI) passedTop = true;
      const shoulderY = worldPivots(pose).upperArmR!.y;
      const handY = worldPivots(pose).handR!.y;
      if (passedTop) continue; // past the top, the arm may go anywhere
      expect(handY, `frame ${i}`).toBeGreaterThanOrEqual(shoulderY - 0.02);
    }
    expect(passedTop).toBe(true);
  });
});

describe('strafing', () => {
  it('|pelvisZ| never exceeds 0.04', () => {
    const st = newAnimState();
    for (let i = 0; i < 90; i++) {
      const p = computePose(st, { ...IDLE, speed: 4.5, forward: 0, strafe: 1 });
      expect(Math.abs(p.pelvisZ)).toBeLessThanOrEqual(0.04);
    }
  });

  it('the legs scissor along the direction of travel, wide apart then crossing', () => {
    const st = newAnimState();
    let apart = 0, crossed = 0;
    for (let i = 0; i < 120; i++) {
      const feet = worldPivots(computePose(st, { ...IDLE, speed: 4.5, forward: 0, strafe: 1 }));
      const gap = feet.footR!.z - feet.footL!.z;
      apart = Math.max(apart, gap);
      crossed = Math.min(crossed, gap);
    }
    expect(apart).toBeGreaterThan(0.6);
    expect(crossed).toBeLessThan(-0.3);
  });
});

const RUNS: Array<[string, Partial<AnimInput>]> = [
  ['run', { speed: 5 }],
  ['sprint', { speed: 7, sprinting: true }],
  ['run backward', { speed: 5, forward: -1 }],
  ['strafe', { speed: 5, forward: 0, strafe: 1 }],
  ['diagonal', { speed: 5, forward: Math.SQRT1_2, strafe: Math.SQRT1_2 }],
];

describe('running', () => {
  it.each(RUNS)('%s: a planted foot moves back at travel speed, so it does not skate', (_name, c) => {
    const inp = { ...IDLE, ...c };
    const st = newAnimState();
    for (let i = 0; i < 90; i++) computePose(st, inp);
    let last = worldPivots(computePose(st, inp)).footR!;
    const gait = stride(inp.speed, false);
    let planted = 0, slip = 0;
    for (let i = 0; i < 120; i++) {
      const before = footPath(st.walkPhase / (2 * Math.PI), gait.length, gait.duty, 1).planted;
      const now = worldPivots(computePose(st, inp)).footR!;
      if (before && footPath(st.walkPhase / (2 * Math.PI), gait.length, gait.duty, 1).planted) {
        // Ground speed of the foot: its motion under the body plus the body's own travel.
        const slipX = (now.x - last.x) * 60 + inp.speed * inp.forward;
        const slipZ = (now.z - last.z) * 60 + inp.speed * inp.strafe;
        slip += Math.hypot(slipX, slipZ);
        planted++;
      }
      last = now;
    }
    expect(planted).toBeGreaterThan(10);
    expect(slip / planted).toBeLessThan(inp.speed * 0.12);
  });

  it.each(RUNS.slice(0, 2))('%s: the legs split well ahead of and behind the hips', (_name, c) => {
    const st = newAnimState();
    let front = 0, back = 0;
    for (let i = 0; i < 120; i++) {
      const feet = worldPivots(computePose(st, { ...IDLE, ...c }));
      front = Math.max(front, feet.footR!.x - feet.pelvis!.x);
      back = Math.min(back, feet.footR!.x - feet.pelvis!.x);
    }
    expect(front).toBeGreaterThan(0.35);
    expect(back).toBeLessThan(-0.4);
  });

  it('sprinting leans further than running, deepest at the launch', () => {
    const lean = (st: AnimState, c: Partial<AnimInput>, frames: number) => {
      let v = 0;
      for (let i = 0; i < frames; i++) {
        const w = worldPivots(computePose(st, { ...IDLE, ...c }));
        v = Math.atan2(w.head!.x - w.pelvis!.x, w.head!.y - w.pelvis!.y);
      }
      return v;
    };
    const st = newAnimState();
    const run = lean(st, { speed: 5 }, 90);
    const launch = lean(st, { speed: 6, sprinting: true }, 15);
    const sprint = lean(st, { speed: 7, sprinting: true }, 120);
    expect(sprint).toBeGreaterThan(run + 0.2);
    expect(launch).toBeGreaterThan(sprint + 0.05);
  });
});

describe('tumble dodge', () => {
  it.each(['masc', 'fem'] as const)('%s: turns over once and never goes through the floor', (body) => {
    const st = newAnimState();
    for (let i = 0; i < 60; i++) computePose(st, { ...IDLE, body, speed: 5 });
    let upsideDown = false;
    for (let i = 0; i <= 70; i++) {
      const pose = computePose(st, { ...IDLE, body, speed: 5, diveT: i <= 45 ? i / 45 : -1 });
      const w = worldPivots(pose, body);
      if (w.head!.y < w.pelvis!.y - 0.2) upsideDown = true;
      expect(lowestPoint(pose, body), `frame ${i}`).toBeGreaterThan(-0.03);
    }
    expect(upsideDown).toBe(true);
    const end = worldPivots(computePose(st, { ...IDLE, body, speed: 5 }), body);
    expect(end.head!.y).toBeGreaterThan(end.pelvis!.y + 0.5);
  });
});
