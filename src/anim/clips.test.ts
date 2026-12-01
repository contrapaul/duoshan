import { describe, expect, it } from 'vitest';
import { computePose } from './clips';
import { newAnimState, type AnimInput } from './pose';

const IDLE: AnimInput = {
  body: 'masc', dt: 1 / 60, speed: 0, forward: 1, strafe: 0, pitch: 0, crouching: false, sliding: false,
  sprinting: false, airborne: false, dashT: -1, dashSide: 0, holding: false, action: 'none', actionT: 0,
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
      if (t > 0.18 && t < 0.5 && whip.rot.upperArmR[2] < 0.5 && whip.rot.upperArmR[2] > -0.2) across = true;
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

  it('poses change by less than 0.35 rad per frame at 60 fps for every input except the release whip', () => {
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
          for (let j = 0; j < vals.length; j++) maxDelta = Math.max(maxDelta, Math.abs(vals[j]! - prev[j]!));
        }
        prev = vals;
      }
      expect(maxDelta, JSON.stringify(c)).toBeLessThan(0.35);
    }
  });

  it('smoothing eases rather than snaps', () => {
    const st = newAnimState();
    const p = computePose(st, { ...IDLE, crouching: true, dt: 1 / 60 });
    expect(st.crouch).toBeLessThan(0.3);
    expect(p.rot.upperArmR[2]).toBeCloseTo(0, 1);
  });
});

import * as THREE from 'three';
import { partSpecs } from './skeleton';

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

  it('feet stay within 2 cm of the floor at the stance phase (out <= 0)', () => {
    const st = newAnimState();
    let checked = 0;
    for (let i = 0; i < 120; i++) {
      const p = computePose(st, { ...IDLE, speed: 4.5, forward: 0, strafe: 1 });
      const s = Math.sin(st.walkPhase);
      if (s > 0) continue; // reach phase only
      const feet = worldPivots(p);
      const floor = 0;
      expect(feet.footR!.y - floor, `frame ${i} (footR)`).toBeLessThanOrEqual(0.02);
      expect(feet.footL!.y - floor, `frame ${i} (footL)`).toBeLessThanOrEqual(0.02);
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('lead and trail thigh x have opposite signs at the reach peak', () => {
    const st = newAnimState();
    let found = false;
    for (let i = 0; i < 90; i++) {
      const p = computePose(st, { ...IDLE, speed: 4.5, forward: 0, strafe: 1 });
      const s = Math.sin(st.walkPhase);
      if (s < 0.9) continue;
      expect(Math.sign(p.rot.thighR[0])).not.toBe(Math.sign(p.rot.thighL[0]));
      found = true;
    }
    expect(found).toBe(true);
  });
});
