import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { computePose } from './clips';
import { newAnimState, type AnimInput } from './pose';
import { BODY_TYPES, PARENTS, partSpecs, SOCKETS } from './skeleton';

/** Where a hanging limb (pointing -y) points after an XYZ Euler rotation. */
function limbDir(x: number, y: number, z: number): THREE.Vector3 {
  return new THREE.Vector3(0, -1, 0).applyEuler(new THREE.Euler(x, y, z, 'XYZ'));
}

/** Height of the top of the head in a standing rest pose. */
function headTop(body: 'fem' | 'masc'): number {
  const sp = Object.fromEntries(partSpecs(body).map((s) => [s.name, s]));
  return sp.pelvis!.pivot[1] + sp.torso!.pivot[1] + sp.head!.pivot[1] + sp.head!.offset[1] + sp.head!.size[1] / 2;
}

const IDLE: AnimInput = {
  body: 'masc', dt: 1 / 60, speed: 0, forward: 1, strafe: 0, pitch: 0, crouching: false, sliding: false,
  sprinting: false, airborne: false, dashT: -1, dashSide: 0, diveT: -1, diveDir: 0, holding: false, action: 'none', actionT: 0,
  windup: 0.5, sitting: false,
};

describe('pose conventions (src/anim/pose.ts)', () => {
  it('rotation.z > 0 swings a hanging limb forward (+x)', () => {
    const d = limbDir(0, 0, Math.PI / 2);
    expect(d.x).toBeCloseTo(1, 5);
  });

  it('rotation.x > 0 swings a hanging limb toward -z (the left side)', () => {
    const d = limbDir(Math.PI / 2, 0, 0);
    expect(d.z).toBeCloseTo(-1, 5);
  });
});

describe('skeleton', () => {
  it('both builds have every part, parents before children', () => {
    for (const b of BODY_TYPES) {
      const specs = partSpecs(b);
      const seen = new Set<string>();
      for (const s of specs) {
        if (s.parent) expect(seen.has(s.parent)).toBe(true);
        expect(s.parent).toBe(PARENTS[s.name]);
        seen.add(s.name);
      }
      expect(seen.size).toBe(15);
    }
  });

  it('the two builds stand within 6 cm of each other (shared hitbox, §11.2)', () => {
    expect(Math.abs(headTop('fem') - headTop('masc'))).toBeLessThan(0.06);
  });

  it('every socket hangs from a real part', () => {
    for (const b of BODY_TYPES) for (const s of Object.values(SOCKETS[b])) expect(PARENTS).toHaveProperty(s.part);
  });
});

describe('computePose', () => {
  it('is deterministic for the same input sequence', () => {
    const run = () => {
      const st = newAnimState();
      let last;
      for (let i = 0; i < 120; i++) last = computePose(st, { ...IDLE, speed: 4.5 });
      return JSON.stringify(last);
    };
    expect(run()).toBe(run());
  });

  it('returns finite numbers for every input combination it is likely to see', () => {
    const st = newAnimState();
    for (const action of ['none', 'pickup', 'aim', 'catch', 'block'] as const) {
      for (const flags of [{}, { crouching: true }, { sliding: true }, { airborne: true }, { sitting: true }, { sprinting: true, speed: 7 }]) {
        const p = computePose(st, { ...IDLE, ...flags, action, actionT: 0.3, holding: action !== 'catch' });
        for (const r of Object.values(p.rot)) for (const v of r) expect(Number.isFinite(v)).toBe(true);
        expect(Number.isFinite(p.pelvisY)).toBe(true);
      }
    }
  });
});
