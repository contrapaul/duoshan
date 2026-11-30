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
    let maxArm = -99;
    for (let i = 0; i < 5; i++) {
      const whip = computePose(st2, { ...IDLE, holding: false });
      maxArm = Math.max(maxArm, whip.rot.upperArmR[2]);
    }
    expect(maxArm).toBeGreaterThan(1.1);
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

/** Where a world point lands under a pose, mirroring src/render/character.ts's applyPose. */
function worldPoint(pose: ReturnType<typeof computePose>, partName: string, body: 'masc' | 'fem' = 'masc'): THREE.Vector3 {
  const root = Object.fromEntries(partSpecs(body).map((s) => [s.name, new THREE.Object3D()])) as Record<string, THREE.Object3D>;
  for (const s of partSpecs(body)) {
    const o = root[s.name]!;
    const r = pose.rot[s.name as keyof typeof pose.rot];
    o.rotation.set(r[0], r[1], r[2], 'XYZ');
    if (s.parent === null) {
      o.position.set(pose.pelvisX, pose.pelvisY, pose.pelvisZ);
    } else {
      o.position.set(s.pivot[0], s.pivot[1], s.pivot[2]);
    }
  }
  // Re-link with correct parent order.
  for (const s of partSpecs(body)) {
    const o = root[s.name]!;
    const parent = s.parent ? root[s.parent]! : null;
    if (parent) parent.add(o);
    else o.position.set(pose.pelvisX, pose.pelvisY, pose.pelvisZ);
  }
  const head = root.head!;
  const hand = root.handR!;
  root.pelvis!.updateMatrixWorld(true);
  const headY = head.getWorldPosition(new THREE.Vector3()).y;
  const handY = hand.getWorldPosition(new THREE.Vector3()).y;
  void headY; void handY;
  return hand.getWorldPosition(new THREE.Vector3());
}

function headPivotY(pose: ReturnType<typeof computePose>, body: 'masc' | 'fem' = 'masc'): number {
  const root = Object.fromEntries(partSpecs(body).map((s) => [s.name, new THREE.Object3D()])) as Record<string, THREE.Object3D>;
  for (const s of partSpecs(body)) {
    const o = root[s.name]!;
    const r = pose.rot[s.name as keyof typeof pose.rot];
    o.rotation.set(r[0], r[1], r[2], 'XYZ');
    if (!s.parent) o.position.set(pose.pelvisX, pose.pelvisY, pose.pelvisZ);
    else o.position.set(s.pivot[0], s.pivot[1], s.pivot[2]);
  }
  for (const s of partSpecs(body)) {
    const o = root[s.name]!;
    const parent = s.parent ? root[s.parent]! : null;
    if (parent) parent.add(o);
  }
  root.pelvis!.updateMatrixWorld(true);
  return root.head!.getWorldPosition(new THREE.Vector3()).y;
}

describe('full wind-up geometry', () => {
  it('the right hand is higher than the head pivot', () => {
    const st = newAnimState();
    const pose = computePose(st, { ...IDLE, holding: true, action: 'aim', actionT: 0.5, windup: 0.5 });
    const handY = worldPoint(pose, 'handR').y;
    const headY = headPivotY(pose);
    expect(handY).toBeGreaterThan(headY);
  });
});
