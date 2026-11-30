/**
 * Cosmetic ragdolls with Rapier (PROJECT_PLAN.md §13.2): the referee decides
 * "knocked out" or "tripped"; this makes it look funny. Every client runs the
 * same event (impact point, force, seed) so the comedy matches everywhere.
 */
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { pushClear, type ArenaDef } from '../sim/arena';
import type { Character, PartName } from './character';
import { impactFor, type BallHit } from './impact';

const WORLD_GROUP = 0x0001;
const RAGDOLL_GROUP = 0x0002;
// Ragdoll parts collide with the world and with each other (non-adjacent parts).
const RAGDOLL_FILTER = (RAGDOLL_GROUP << 16) | (RAGDOLL_GROUP | WORLD_GROUP);
const WORLD_FILTER = (WORLD_GROUP << 16) | RAGDOLL_GROUP;
/** Ragdolls start this far (m) from any wall; limbs reach about this far from the body's centre. */
const RAGDOLL_CLEARANCE = 0.55;
const PIN_MAX_SPEED = 2;
/**
 * Realistic part masses (kg, ~69 kg total). Tiny hands on a heavy torso (the old
 * density-based masses were ~300:1) make the joint solver unstable: limbs whip
 * and spin forever, which read as bodies flipping out.
 */
const PART_MASS: Record<PartName, number> = {
  pelvis: 10, torso: 20, head: 5,
  upperArmR: 2.5, foreArmR: 1.5, handR: 0.8, upperArmL: 2.5, foreArmL: 1.5, handL: 0.8,
  thighR: 7, shinR: 4, footR: 1.2, thighL: 7, shinL: 4, footL: 1.2,
};
const RIGID_PARTS = new Set<PartName>(['handR', 'handL', 'footR', 'footL']);
/** Referee impulses are authored in "small" units; scale them to the real masses above. */
const IMPULSE_SCALE = 20;
/** Speed caps (m/s, rad/s): enough for a heavy-ball flip, never a launch. */
const MAX_LIN = 12;
const MAX_ANG = 14;
/** Knee/elbow hinge limits (rad): knee bends the shin BACK (0 to -2.4), elbow bends the forearm forward (0 to 2.5). */
const KNEE_LIMITS: [number, number] = [-2.4, 0];
const ELBOW_LIMITS: [number, number] = [0, 2.5];
/** Muscle tone (spherical joints): initial stiffness (torque N·m per rad), low floor, fade time (s). */
const MUSCLE_INIT = 3.5;
const MUSCLE_FLOOR = 0.45;
const MUSCLE_FADE = 0.6;

interface Muscle {
  parent: RAPIER.RigidBody;
  child: RAPIER.RigidBody;
  /** Relative rotation of child in parent's frame at spawn (the pose the tone holds). */
  spawnRel: THREE.Quaternion;
}

export interface Ragdoll {
  bodies: Map<PartName, RAPIER.RigidBody>;
  char: Character;
  age: number;
  muscles: Muscle[];
}

export class RagdollWorld {
  private world: RAPIER.World;
  readonly active = new Set<Ragdoll>();
  private scene: THREE.Scene;
  private arena: ArenaDef;

  private constructor(scene: THREE.Scene, arena: ArenaDef) {
    this.scene = scene;
    this.arena = arena;
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    // Extra solver iterations keep the jointed chain stiff instead of whipping.
    this.world.numSolverIterations = 8;
    const ground = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(40, 0.5, 40).setTranslation(0, -0.5, 0).setFriction(0.9).setCollisionGroups(WORLD_FILTER),
      ground,
    );
    for (const b of arena.boxes) {
      const hx = (b.max.x - b.min.x) / 2, hy = (b.max.y - b.min.y) / 2, hz = (b.max.z - b.min.z) / 2;
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(hx, hy, hz)
          .setTranslation(b.min.x + hx, b.min.y + hy, b.min.z + hz)
          .setFriction(0.8)
          .setCollisionGroups(WORLD_FILTER),
        ground,
      );
    }
  }

  static async create(scene: THREE.Scene, arena: ArenaDef): Promise<RagdollWorld> {
    await RAPIER.init();
    return new RagdollWorld(scene, arena);
  }

  /**
   * Turn a posed character into physics bodies. `impulse` is applied at the part
   * nearest `point`; `vel` is the character's velocity.
   */
  spawn(char: Character, vel: THREE.Vector3, point: THREE.Vector3 | null, impulse: THREE.Vector3, seed: number): Ragdoll {
    char.root.updateMatrixWorld(true);
    const bodies = new Map<PartName, RAPIER.RigidBody>();
    const tmpP = new THREE.Vector3();
    const tmpQ = new THREE.Quaternion();
    const tmpS = new THREE.Vector3();
    let nearest: RAPIER.RigidBody | undefined;
    let nearestD = Infinity;
    const spin = ((seed % 1000) / 1000 - 0.5) * 6;
    // Start the body clear of walls. Parts spawned inside a wall get shoved out
    // violently by the solver: that was the "massive flip" bug.
    const root = char.root.position;
    const clear = pushClear(this.arena, root.x, root.z, RAGDOLL_CLEARANCE);
    const shift = new THREE.Vector3(clear.x - root.x, 0, clear.z - root.z);
    for (const spec of char.specs) {
      const mesh = char.meshes[spec.name];
      mesh.matrixWorld.decompose(tmpP, tmpQ, tmpS);
      tmpP.add(shift);
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(tmpP.x, tmpP.y, tmpP.z)
          .setRotation({ x: tmpQ.x, y: tmpQ.y, z: tmpQ.z, w: tmpQ.w })
          .setLinvel(vel.x, vel.y, vel.z)
          .setAngvel({ x: 0, y: spin, z: 0 })
          .setLinearDamping(0.1)
          .setAngularDamping(1.2),
      );
      const [w, h, d] = spec.size;
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(w / 2, h / 2, d / 2).setMass(PART_MASS[spec.name])
          .setFriction(0.8).setRestitution(0.1).setCollisionGroups(RAGDOLL_FILTER),
        body,
      );
      bodies.set(spec.name, body);
      if (point) {
        const dd = tmpP.distanceTo(point);
        if (dd < nearestD) { nearestD = dd; nearest = body; }
      }
    }
    // Joints at each child's pivot. Knees and elbows are revolute hinges with
    // limits; hands/feet stay welded; everything else is spherical with a
    // muscle-tone motor (see the Muscle list in the Ragdoll).
    const muscles: Muscle[] = [];
    for (const spec of char.specs) {
      if (!spec.parent) continue;
      const pivotWorld = char.pivots[spec.name].getWorldPosition(new THREE.Vector3());
      pivotWorld.add(shift);
      const a = bodies.get(spec.parent)!;
      const b = bodies.get(spec.name)!;
      const la = toLocal(a, pivotWorld);
      const lb = toLocal(b, pivotWorld);
      const isKnee = spec.name === 'shinR' || spec.name === 'shinL';
      const isElbow = spec.name === 'foreArmR' || spec.name === 'foreArmL';
      let joint: RAPIER.ImpulseJoint;
      if (RIGID_PARTS.has(spec.name)) {
        joint = this.world.createImpulseJoint(RAPIER.JointData.fixed(la, invRot(a), lb, invRot(b)), a, b, true);
      } else if (isKnee) {
        joint = this.world.createImpulseJoint(RAPIER.JointData.revolute(la, lb, { x: 0, y: 0, z: 1 }), a, b, true);
        (joint as RAPIER.RevoluteImpulseJoint).setLimits(KNEE_LIMITS[0], KNEE_LIMITS[1]);
      } else if (isElbow) {
        joint = this.world.createImpulseJoint(RAPIER.JointData.revolute(la, lb, { x: 0, y: 0, z: 1 }), a, b, true);
        (joint as RAPIER.RevoluteImpulseJoint).setLimits(ELBOW_LIMITS[0], ELBOW_LIMITS[1]);
      } else {
        joint = this.world.createImpulseJoint(RAPIER.JointData.spherical(la, lb), a, b, true);
        const qa = a.rotation(); const qb = b.rotation();
        const spawnRel = new THREE.Quaternion(qa.x, qa.y, qa.z, qa.w).invert()
          .multiply(new THREE.Quaternion(qb.x, qb.y, qb.z, qb.w));
        muscles.push({ parent: a, child: b, spawnRel });
      }
      // Jointed neighbours must not collide (they are connected parts, not separate bodies).
      joint.setContactsEnabled(false);
    }
    const target = nearest ?? bodies.get('torso')!;
    const k = IMPULSE_SCALE;
    target.applyImpulse({ x: impulse.x * k, y: impulse.y * k, z: impulse.z * k }, true);

    // Detach meshes into world space; physics drives them from now on.
    for (const spec of char.specs) this.scene.attach(char.meshes[spec.name]);
    const r: Ragdoll = { bodies, char, age: 0, muscles };
    this.active.add(r);
    return r;
  }

  /**
   * A ball knockout: the body goes limp from its current pose and every part
   * listed by `impactFor` gets its push. Frozen signature (lead); the ragdoll
   * role owns the body. Stub: the nearest-part spawn above, with no extra push.
   */
  spawnHit(char: Character, vel: THREE.Vector3, hit: BallHit, seed: number): Ragdoll {
    const r = this.spawn(char, vel, null, new THREE.Vector3(), seed);
    const point = new THREE.Vector3(hit.point.x, hit.point.y, hit.point.z);
    let part: PartName = 'torso';
    let best = Infinity;
    for (const [name, body] of r.bodies) {
      const t = body.translation();
      const d = point.distanceTo(new THREE.Vector3(t.x, t.y, t.z));
      if (d < best) { best = d; part = name; }
    }
    for (const [name, imp] of Object.entries(impactFor(hit, part)) as [PartName, { x: number; y: number; z: number }][]) {
      r.bodies.get(name)?.applyImpulse(imp, true);
    }
    return r;
  }

  /**
   * Gently steer the ragdoll's pelvis toward where the referee says the player is
   * (trips). Blends toward a capped velocity instead of adding to it every frame,
   * so it can't wind up and fling the body into a wall.
   */
  pin(r: Ragdoll, x: number, z: number): void {
    const pelvis = r.bodies.get('pelvis')!;
    const t = pelvis.translation();
    const v = pelvis.linvel();
    let tx = (x - t.x) * 3;
    let tz = (z - t.z) * 3;
    const l = Math.hypot(tx, tz);
    if (l > PIN_MAX_SPEED) { tx *= PIN_MAX_SPEED / l; tz *= PIN_MAX_SPEED / l; }
    pelvis.setLinvel({ x: v.x * 0.85 + tx * 0.15, y: v.y, z: v.z * 0.85 + tz * 0.15 }, true);
  }

  step(dt: number): void {
    this.world.timestep = dt;
    this.applyMuscles();
    this.world.step();
    for (const r of this.active) {
      r.age += dt;
      for (const [name, body] of r.bodies) {
        clampVelocity(body);
        const m = r.char.meshes[name];
        const t = body.translation();
        const q = body.rotation();
        m.position.set(t.x, t.y, t.z);
        m.quaternion.set(q.x, q.y, q.z, q.w);
      }
    }
  }

  /**
   * Muscle tone: a manual angular spring on each spherical joint, pulling the
   * child's relative rotation back toward its spawn pose. The `@dimforge/rapier3d-compat`
   * build does not expose the spherical motor API (spherical joints come back as
   * generic joints, which have no motor methods), so this is a torque instead.
   * Stiffness fades over MUSCLE_FADE seconds to a low floor: the body starts in
   * a body shape, then goes floppy without folding through itself.
   */
  private applyMuscles(): void {
    for (const r of this.active) {
      const fade = Math.max(0, 1 - r.age / MUSCLE_FADE);
      const k = MUSCLE_FLOOR + (MUSCLE_INIT - MUSCLE_FLOOR) * fade;
      const qa = new THREE.Quaternion();
      const qb = new THREE.Quaternion();
      const rel = new THREE.Quaternion();
      const err = new THREE.Quaternion();
      for (const m of r.muscles) {
        const a = m.parent, b = m.child;
        const ja = a.rotation();
        const jbb = b.rotation();
        qa.set(ja.x, ja.y, ja.z, ja.w);
        qb.set(jbb.x, jbb.y, jbb.z, jbb.w);
        rel.copy(qa).invert().multiply(qb);
        err.copy(m.spawnRel).multiply(rel.clone().invert());
        if (err.lengthSq() === 0) continue;
        const angle = 2 * Math.acos(Math.min(1, err.w));
        if (angle < 0.02) continue;
        const axis = new THREE.Vector3(err.x, err.y, err.z);
        const len = axis.length();
        if (len < 1e-5) continue;
        axis.divideScalar(len);
        // Torque back toward the spawn pose, in world space.
        b.applyTorqueImpulse({ x: axis.x * angle * k, y: axis.y * angle * k, z: axis.z * angle * k }, true);
        a.applyTorqueImpulse({ x: -axis.x * angle * k * 0.5, y: -axis.y * angle * k * 0.5, z: -axis.z * angle * k * 0.5 }, true);
      }
    }
  }

  /** Remove bodies and put the meshes back on the skeleton. */
  remove(r: Ragdoll): void {
    for (const body of r.bodies.values()) this.world.removeRigidBody(body);
    for (const [mesh, o] of r.char.restore) {
      o.parent.add(mesh);
      mesh.position.copy(o.pos);
      mesh.quaternion.copy(o.quat);
    }
    this.active.delete(r);
  }
}

/** Hard caps so no solver hiccup can ever turn into a flying, spinning body. */
function clampVelocity(body: RAPIER.RigidBody): void {
  const v = body.linvel();
  const s = Math.hypot(v.x, v.y, v.z);
  if (s > MAX_LIN) body.setLinvel({ x: (v.x * MAX_LIN) / s, y: (v.y * MAX_LIN) / s, z: (v.z * MAX_LIN) / s }, true);
  const w = body.angvel();
  const a = Math.hypot(w.x, w.y, w.z);
  if (a > MAX_ANG) body.setAngvel({ x: (w.x * MAX_ANG) / a, y: (w.y * MAX_ANG) / a, z: (w.z * MAX_ANG) / a }, true);
}

/** Inverse of a body's rotation: the joint frame that keeps the spawn-time relative orientation. */
function invRot(body: RAPIER.RigidBody): RAPIER.Rotation {
  const q = body.rotation();
  return { x: -q.x, y: -q.y, z: -q.z, w: q.w };
}

function toLocal(body: RAPIER.RigidBody, world: THREE.Vector3): RAPIER.Vector3 {
  const t = body.translation();
  const q = body.rotation();
  const inv = new THREE.Quaternion(q.x, q.y, q.z, q.w).invert();
  const v = new THREE.Vector3(world.x - t.x, world.y - t.y, world.z - t.z).applyQuaternion(inv);
  return { x: v.x, y: v.y, z: v.z };
}
