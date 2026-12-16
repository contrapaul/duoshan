import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { RagdollWorld } from './ragdoll';
import type { Character } from './character';
import type { RigidBody } from '@dimforge/rapier3d-compat';
import { partSpecs, type PartName } from '../anim/skeleton';
import type { ArenaDef } from '../sim/arena';

const EMPTY_ARENA: ArenaDef = {
  id: 'test', name: 'test', court: { halfLength: 10, halfWidth: 10 },
  bounds: { minX: -10, maxX: 10, minZ: -10, maxZ: 10, height: 5 }, boxes: [],
};

/**
 * Minimal headless character: same skeleton and pose (standing, no animation),
 * no textures (document is not available in Node). Meshes are plain boxes.
 */
function fakeCharacter(): Character {
  const SPECS = partSpecs('masc');
  const root = new THREE.Group();
  const pivots = {} as Record<PartName, THREE.Group>;
  const meshes = {} as Record<PartName, THREE.Mesh>;
  const restore = new Map<THREE.Mesh, { parent: THREE.Object3D; pos: THREE.Vector3; quat: THREE.Quaternion }>();
  for (const s of SPECS) {
    const pivot = new THREE.Group();
    pivot.position.set(...s.pivot);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(s.size[0], s.size[1], s.size[2]), new THREE.MeshLambertMaterial());
    mesh.position.set(...s.offset);
    pivot.add(mesh);
    pivots[s.name] = pivot;
    meshes[s.name] = mesh;
    restore.set(mesh, { parent: pivot, pos: mesh.position.clone(), quat: mesh.quaternion.clone() });
  }
  for (const s of SPECS) {
    const p = pivots[s.name];
    if (s.parent) pivots[s.parent].add(p);
    else root.add(p);
  }
  root.position.set(0, 0, 0);
  root.updateMatrixWorld(true);
  return {
    root, pivots, meshes, outlines: [], restore,
    fingers: { R: new THREE.Group(), L: new THREE.Group() },
    thumbs: { R: new THREE.Group(), L: new THREE.Group() },
    colors: { skin: 0xffffff, jersey: 0x000000 },
    body: 'masc', specs: SPECS, anim: {} as never, walkPhase: 0, throwAnim: 0, catchFlash: 0,
  } as unknown as Character;
}

const NEIGHBOURS: Set<string> = (() => {
  const s = new Set<string>();
  for (const p of partSpecs('masc')) {
    if (p.parent) {
      s.add(`${p.name}|${p.parent}`);
      s.add(`${p.parent}|${p.name}`);
    }
  }
  return s;
})();

function partCorners(name: PartName, char: Character): THREE.Vector3[] {
  const mesh = char.meshes[name];
  const spec = char.specs.find((s) => s.name === name)!;
  const [w, h, d] = spec.size;
  mesh.updateMatrixWorld(true);
  const center = new THREE.Vector3();
  mesh.getWorldPosition(center);
  const q = new THREE.Quaternion();
  mesh.getWorldQuaternion(q);
  const corners: THREE.Vector3[] = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    const v = new THREE.Vector3((sx * w) / 2, (sy * h) / 2, (sz * d) / 2);
    v.applyQuaternion(q).add(center);
    corners.push(v);
  }
  return corners;
}

/** SAT overlap depth between two boxes (0 if separated). */
function satOverlap(cornersA: THREE.Vector3[], cornersB: THREE.Vector3[]): number {
  const axes: THREE.Vector3[] = [];
  const addNormals = (corners: THREE.Vector3[]) => {
    // Three edge directions of the box (they are the box's axes).
    const e1 = corners[1]!.clone().sub(corners[0]!).normalize();
    const e2 = corners[3]!.clone().sub(corners[0]!).normalize();
    const e3 = corners[4]!.clone().sub(corners[0]!).normalize();
    for (const e of [e1, e2, e3]) {
      if (!axes.some((x) => Math.abs(x.dot(e)) > 0.999)) axes.push(e);
    }
  };
  addNormals(cornersA);
  addNormals(cornersB);
  const edgeList = (corners: THREE.Vector3[]) => {
    const out: THREE.Vector3[] = [];
    for (let i = 0; i < corners.length; i++) {
      for (let j = i + 1; j < corners.length; j++) {
        const d = corners[j]!.clone().sub(corners[i]!);
        if (d.lengthSq() < 1e-8) continue;
        const e = d.normalize();
        if (!out.some((v) => Math.abs(v.dot(e)) > 0.999)) out.push(e);
      }
    }
    return out;
  };
  for (const a of edgeList(cornersA)) {
    for (const b of edgeList(cornersB)) {
      const c = new THREE.Vector3().crossVectors(a, b);
      if (c.lengthSq() > 1e-6) axes.push(c.normalize());
    }
  }
  let minOverlap = Infinity;
  for (const axis of axes) {
    let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
    for (const c of cornersA) { const d = c!.dot(axis); minA = Math.min(minA, d); maxA = Math.max(maxA, d); }
    for (const c of cornersB) { const d = c!.dot(axis); minB = Math.min(minB, d); maxB = Math.max(maxB, d); }
    const overlap = Math.min(maxA, maxB) - Math.max(minA, minB);
    if (overlap <= 0) return 0;
    minOverlap = Math.min(minOverlap, overlap);
  }
  return Math.max(0, minOverlap);
}

function relativeAngleZ(parentBody: RigidBody, childBody: RigidBody): number {
  const qa = parentBody.rotation();
  const qb = childBody.rotation();
  const rel = new THREE.Quaternion(qa.x, qa.y, qa.z, qa.w).invert()
    .multiply(new THREE.Quaternion(qb.x, qb.y, qb.z, qb.w));
  return 2 * Math.atan2(rel.z, rel.w);
}

describe('ragdoll impacts', () => {
  it('keeps knees and elbows inside limits, the pelvis moves along the path, no overlap', async () => {
    const scene = new THREE.Scene();
    const world = await RagdollWorld.create(scene, EMPTY_ARENA);
    const char = fakeCharacter();
    char.root.updateMatrixWorld(true);
    const hit = { ball: 'standard' as const, vel: { x: -18, y: 0, z: 0 }, point: { x: 0, y: 1.2, z: 0 } };
    const r = world.spawnHit(char, new THREE.Vector3(), hit, 1);
    const start = new Map<PartName, THREE.Vector3>();
    for (const [name, body] of r.bodies) {
      const t = body.translation();
      start.set(name, new THREE.Vector3(t.x, t.y, t.z));
    }
    for (let i = 0; i < 120; i++) {
      world.step(1 / 60);
      if (i === 14) {
        // 0.25 s after the hit, the head and both hands are further toward
        // the thrower (+x) than the pelvis is: the jackknife shape.
        const pelvis = r.bodies.get('pelvis')!.translation();
        const head = r.bodies.get('head')!.translation();
        const handR = r.bodies.get('handR')!.translation();
        const handL = r.bodies.get('handL')!.translation();
        expect(head.x, 'head toward thrower').toBeGreaterThan(pelvis.x);
        expect(handR.x, 'handR toward thrower').toBeGreaterThan(pelvis.x);
        expect(handL.x, 'handL toward thrower').toBeGreaterThan(pelvis.x);
      }
    }

    // Knees and elbows inside limits (relative rotation about the hinge z axis).
    for (const [parent, child, isKnee] of [['thighR', 'shinR', true], ['thighL', 'shinL', true], ['upperArmR', 'foreArmR', false], ['upperArmL', 'foreArmL', false]] as [PartName, PartName, boolean][]) {
      const angle = relativeAngleZ(r.bodies.get(parent)!, r.bodies.get(child)!);
      if (isKnee) expect(angle, `${child} knee angle`).toBeGreaterThanOrEqual(-2.4 - 0.01);
      else expect(angle, `${child} elbow angle`).toBeGreaterThanOrEqual(-0.01);
      expect(angle, `${child} hinge angle`).toBeLessThanOrEqual(isKnee ? 0.01 : 2.5 + 0.01);
    }

    // Pelvis moved 0.9 to 1.6 m back along the path (ball travels in -x).
    const startP = start.get('pelvis')!;
    const endP = r.bodies.get('pelvis')!.translation();
    const traveled = startP.x - endP.x;
    expect(traveled).toBeGreaterThan(0.9);
    expect(traveled).toBeLessThan(1.6);

    // Deterministic per seed, but different seeds throw the body a little differently.
    const scene3 = new THREE.Scene();
    const world3 = await RagdollWorld.create(scene3, EMPTY_ARENA);
    const r3 = world3.spawnHit(fakeCharacter(), new THREE.Vector3(), hit, 0.83);
    for (let i = 0; i < 120; i++) world3.step(1 / 60);
    const pelvis3 = r3.bodies.get('pelvis')!.translation();
    expect(Math.abs(pelvis3.x - endP.x), 'different seeds move the body a little differently').toBeGreaterThan(0.001);
    world3.remove(r3);

    // No two non-adjacent parts overlap by more than 2 cm.
    const parts = Array.from(r.bodies.keys());
    for (let i = 0; i < parts.length; i++) {
      for (let j = i + 1; j < parts.length; j++) {
        const a = parts[i]!, b = parts[j]!;
        if (NEIGHBOURS.has(`${a}|${b}`)) continue;
        if (NEIGHBOURS.has(`${b}|${a}`)) continue;
        const oa = satOverlap(partCorners(a, char), partCorners(b, char));
        expect(oa, `${a} overlaps ${b} by ${oa.toFixed(3)} m`).toBeLessThanOrEqual(0.02);
      }
    }

    // Determinism: same hit, same seed, same result on a fresh second run.
    const scene2 = new THREE.Scene();
    const world2 = await RagdollWorld.create(scene2, EMPTY_ARENA);
    const char2 = fakeCharacter();
    const r2 = world2.spawnHit(char2, new THREE.Vector3(), hit, 1);
    for (let i = 0; i < 120; i++) world2.step(1 / 60);
    for (const [name, body] of r2.bodies) {
      const t = body.translation();
      const t1 = r.bodies.get(name)!.translation();
      expect(Math.hypot(t.x - t1.x, t.y - t1.y, t.z - t1.z), `${name} second run`).toBeLessThan(1e-3);
    }
    world.remove(r);
    world2.remove(r2);
  });
});
