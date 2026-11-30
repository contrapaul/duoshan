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
const MUSCLE_INIT = 0.4;
const MUSCLE_FLOOR = MUSCLE_INIT * 0.08; // at most 8 percent of the start
const MUSCLE_FADE = 0.45; // floored out by 0.45 s
/** Muscles never push pelvis/torso up once they have touched the floor. */
const FLOOR_THRESHOLD = 0.3;
/** Fold window for a centre-of-mass hit (s): the body jams into the fold pose first. */
const FOLD_UNTIL = 0.35;
/** Fold-pose targets (rad, about the parent's local z-axis): spine flexed forward, hips and shoulders reaching forward. */
const FOLD_SPINE = -0.9;
const FOLD_HIPS = 1.2;
const FOLD_SHOULDERS = 1.3;
/** Knee bend target for the fold window (rad, bent back). */
const FOLD_KNEE = -0.6;
/** Forward velocity (m/s) for head, hands, forearms, feet and shins on a fold hit. */
const FOLD_FWD_VEL = 1.75;
/** Parts thrown forward toward the thrower on a fold hit. */
const FOLD_FORWARD_PARTS = ['head', 'handR', 'handL', 'foreArmR', 'foreArmL', 'footR', 'footL', 'shinR', 'shinL'] as PartName[];

interface Muscle {
  parent: RAPIER.RigidBody;
  child: RAPIER.RigidBody;
  /** Relative rotation of child in parent's frame at spawn (the pose the tone holds). */
  spawnRel: THREE.Quaternion;
  /** Fold-pose target, only for torso/pelvis hits. */
  foldRel?: THREE.Quaternion;
  /** Arm muscles go loose after the fade. */
  isArm?: boolean;
}

export type V3like = { x: number; y: number; z: number };

export interface Ragdoll {
  bodies: Map<PartName, RAPIER.RigidBody>;
  char: Character;
  age: number;
  muscles: Muscle[];
  /** Knee revolute joints (fold motor target, torso/pelvis hits only). */
  knees: RAPIER.RevoluteImpulseJoint[];
  /** Fold window, in seconds since spawn; undefined for non-fold hits. */
  foldUntil?: number;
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
      RAPIER.ColliderDesc.cuboid(40, 0.5, 40).setTranslation(0, -0.5, 0).setFriction(1.6).setCollisionGroups(WORLD_FILTER),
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
    const seedFrac = (seed % 1000) / 1000;
    // Deterministic per-hit variation: a small vertical-axis spin and a small force change.
    const spin = (seedFrac - 0.5) * 0.6;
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
          .setFriction(1.3).setRestitution(0.05).setCollisionGroups(RAGDOLL_FILTER),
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
    const knees: RAPIER.RevoluteImpulseJoint[] = [];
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
        knees.push(joint as RAPIER.RevoluteImpulseJoint);
      } else if (isElbow) {
        joint = this.world.createImpulseJoint(RAPIER.JointData.revolute(la, lb, { x: 0, y: 0, z: 1 }), a, b, true);
        (joint as RAPIER.RevoluteImpulseJoint).setLimits(ELBOW_LIMITS[0], ELBOW_LIMITS[1]);
      } else {
        joint = this.world.createImpulseJoint(RAPIER.JointData.spherical(la, lb), a, b, true);
        const qa = a.rotation(); const qb = b.rotation();
        const spawnRel = new THREE.Quaternion(qa.x, qa.y, qa.z, qa.w).invert()
          .multiply(new THREE.Quaternion(qb.x, qb.y, qb.z, qb.w));
        // Fold-pose targets (torso/pelvis hits only): the spine flexes forward,
        // the hips and shoulders reach forward. The fold is in the parent's
        // local frame around the lateral (z) axis.
        let foldRel: THREE.Quaternion | undefined;
        let isArm = false;
        let foldAngle: number | undefined;
        if (spec.parent === 'pelvis' && spec.name === 'torso') foldAngle = FOLD_SPINE;
        else if (spec.parent === 'pelvis' && (spec.name === 'thighR' || spec.name === 'thighL')) foldAngle = FOLD_HIPS;
        else if (spec.parent === 'torso' && (spec.name === 'upperArmR' || spec.name === 'upperArmL')) { foldAngle = FOLD_SHOULDERS; isArm = true; }
        if (foldAngle !== undefined) {
          const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), foldAngle);
          foldRel = q.multiply(spawnRel.clone());
        }
        muscles.push({ parent: a, child: b, spawnRel, foldRel, isArm });
      }
      // Jointed neighbours must not collide (they are connected parts, not separate bodies).
      joint.setContactsEnabled(false);
    }
    const target = nearest ?? bodies.get('torso')!;
    const k = IMPULSE_SCALE * seedForce(seed);
    target.applyImpulse({ x: impulse.x * k, y: impulse.y * k, z: impulse.z * k }, true);
    // Clamp the spawn impulses right away so the first solver tick starts bounded.
    for (const body of bodies.values()) clampVelocity(body);

    // Detach meshes into world space; physics drives them from now on.
    for (const spec of char.specs) this.scene.attach(char.meshes[spec.name]);
    const r: Ragdoll = { bodies, char, age: 0, muscles, knees };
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
    const foldHit = part === 'torso' || part === 'pelvis';
    const force = seedForce(seed);
    for (const [name, imp] of Object.entries(impactFor(hit, part)) as [PartName, V3like][]) {
      r.bodies.get(name)?.applyImpulse({ x: imp.x * force, y: imp.y * force, z: imp.z * force }, true);
    }
    for (const body of r.bodies.values()) clampVelocity(body);
    if (foldHit) {
      // The jackknife: hips and belly fly back along the ball's path while the
      // head, hands, forearms, feet and shins are thrown FORWARD toward the
      // thrower, so the body makes a "<" that opens toward the thrower.
      const speed = Math.hypot(hit.vel.x, hit.vel.z);
      const fwdX = speed < 1e-4 ? -1 : -hit.vel.x / speed;
      const fwdZ = speed < 1e-4 ? 0 : -hit.vel.z / speed;
      const fwdVel = FOLD_FWD_VEL * (hit.ball === 'heavy' ? 1.3 : hit.ball === 'speed' ? 1.15 : 1.0);
      const backX = -fwdX;
      const backZ = -fwdZ;
      for (const name of FOLD_FORWARD_PARTS) {
        const b = r.bodies.get(name);
        if (!b) continue;
        const v = b.linvel();
        b.setLinvel({ x: v.x + fwdX * fwdVel, y: v.y, z: v.z + fwdZ * fwdVel }, true);
      }
      r.foldUntil = FOLD_UNTIL;
      // The hips and belly fly back along the ball's path: give the pelvis a
      // dedicated backward velocity on top of the impulse.
      const pelvis = r.bodies.get('pelvis');
      if (pelvis) {
        const v = pelvis.linvel();
        const b = hit.ball === 'heavy' ? 4.5 : hit.ball === 'speed' ? 3.2 : 2.5;
        pelvis.setLinvel({ x: v.x + backX * b, y: v.y, z: v.z + backZ * b }, true);
      }
    }
    // Keep the backward flip on head hits only.
    if (part === 'head') {
      const tip = hit.ball === 'heavy' ? 4.5 : 4.5;
      for (const name of ['torso', 'head', 'pelvis'] as PartName[]) {
        const body = r.bodies.get(name);
        if (body) body.setAngvel({ x: 0, y: 0, z: tip }, true);
      }
    }
    for (const body of r.bodies.values()) clampVelocity(body);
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
      const pelvis = r.bodies.get('pelvis');
      if (pelvis) {
        const q = r.bodies.get('torso')?.rotation();
        const spinZ = q ? Math.atan2(2 * (q.z * q.w), 1 - 2 * (q.x * q.x + q.y * q.y + q.z * q.z)) : 0;
        const p = pelvis.translation();
        if (p.y <= 0.25 && Math.abs(spinZ) > 1.0) {
          // A body lying down should settle, not skid for a second longer.
          const v = pelvis.linvel();
          pelvis.setLinvel({ x: v.x * 0.8, y: v.y, z: v.z * 0.8 }, true);
        }
      }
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
      const foldWindow = r.foldUntil !== undefined && r.age < r.foldUntil;
      const pelvis = r.bodies.get('pelvis')!;
      const torso = r.bodies.get('torso')!;
      const qa = new THREE.Quaternion();
      const qb = new THREE.Quaternion();
      const rel = new THREE.Quaternion();
      const err = new THREE.Quaternion();
      for (const m of r.muscles) {
        // Arm muscles go loose after the fade: the body settles flat or curled.
        if (m.isArm && r.age >= MUSCLE_FADE) continue;
        const a = m.parent, b = m.child;
        // Never push pelvis or torso upward against gravity once it has touched the floor:
        // a muscle on a body at floor level just holds the limbs, not the body.
        if (a === pelvis || a === torso) {
          const pa = a.translation();
          if (pa.y <= FLOOR_THRESHOLD) continue;
        }
        const ja = a.rotation();
        const jbb = b.rotation();
        qa.set(ja.x, ja.y, ja.z, ja.w);
        qb.set(jbb.x, jbb.y, jbb.z, jbb.w);
        rel.copy(qa).invert().multiply(qb);
        // A centre-of-mass hit aims the tone at a FOLD pose for the first window,
        // not at the spawn pose; after it, the fade falls back to the spawn pose.
        const target = foldWindow && m.foldRel ? m.foldRel : m.spawnRel;
        err.copy(target).multiply(rel.clone().invert());
        if (err.lengthSq() === 0) continue;
        const angle = 2 * Math.acos(Math.min(1, err.w));
        if (angle < 0.02) continue;
        const axis = new THREE.Vector3(err.x, err.y, err.z);
        const len = axis.length();
        if (len < 1e-5) continue;
        axis.divideScalar(len);
        // Torque back toward the target pose, in world space.
        b.applyTorqueImpulse({ x: axis.x * angle * k, y: axis.y * angle * k, z: axis.z * angle * k }, true);
        a.applyTorqueImpulse({ x: -axis.x * angle * k * 0.5, y: -axis.y * angle * k * 0.5, z: -axis.z * angle * k * 0.5 }, true);
      }
      // Knees bend toward the fold pose too. Once the window is over the motor is free.
      for (const knee of r.knees) {
        if (foldWindow) knee.configureMotorPosition(FOLD_KNEE, 3.0, 1.5);
        else knee.configureMotorPosition(0, 0, 0);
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

/** Deterministic per-seed force variation: plus or minus 10 percent. */
function seedForce(seed: number): number {
  const f = (seed % 1000) / 1000;
  return 0.9 + 0.2 * f;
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
