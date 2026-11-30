/**
 * How hard a ball hit throws a body around (cosmetic; the referee already
 * decided the knockout). Owner's brief, 2026-11-30: every hit is exaggerated.
 * A standard ball folds a player around the hit (centre-of-mass hits fold
 * inward, arms and legs thrown forward as the body flies back a little; shin
 * hits sweep the feet out; head hits snap and flip). Speed and heavy balls
 * magnify it.
 *
 * Frozen contract (lead): `BallHit` and the `impactFor` signature. The
 * `ragdoll` role owns the numbers and the body of `impactFor`.
 */
import type { PartName } from '../anim/skeleton';
import type { BallType } from '../sim/tuning';

export interface V3 { x: number; y: number; z: number }

/** A knockout hit as the view sees it. */
export interface BallHit {
  ball: BallType;
  /** Ball velocity at contact (m/s, world). */
  vel: V3;
  /** Contact point (world). */
  point: V3;
}

/** Impulses (N·s, world) to apply at spawn, per part. Parts not listed get none. */
export type PartImpulses = Partial<Record<PartName, V3>>;

/**
 * Every number in one table at the top. `* m/s` columns are N·s per m/s of
 * ball speed; the rest are N·s applied directly.
 */
const PUSH = {
  torso: 1.7, // torso/pelvis (centre of mass), pushed along the ball's path
  torsoLift: 8.5, // up lift for torso and pelvis
  limbOther: 0.25, // hands pushed the OTHER way (toward the thrower)
  limbLift: 3.5, // hands up lift
  footBack: 0.7, // feet pushed along the path (with the body)
  footLift: 2.6, // feet up lift (a little hop backwards)
  legBack: 0.3, // thighs/shins share the body's backward push
  legLift: 2.0, // legs get a small lift as the body goes back
  head: 1.9, // head hit: head and torso snap back along the path
  headLift: 6.0,
  headFlip: 0.5, // arms/legs counter-push on a head hit
  headFlipLift: 2.0,
  shin: 1.3, // feet/shins swept along the path
  shinLift: 3.6,
  torsoWeak: 0.4, // small counter-push back the other way on a low hit
  torsoWeakLift: 1.2,
  arm: 1.2, // the hit arm itself
  armBase: 1.5, // base push for the rest of the body
  armLift: 2.0,
  armSide: 0.5, // extra lateral push on the hit arm's side (the spin)
  up: 2.5, // default up lift for the part hit
} as const;

const BALL_SCALE: Record<BallType, { scale: number; lift: number }> = {
  standard: { scale: 1.0, lift: 1.0 },
  speed: { scale: 1.4, lift: 1.1 },
  heavy: { scale: 2.0, lift: 1.4 },
  bounce: { scale: 1.0, lift: 1.0 },
};

function pathDir(hit: BallHit): { x: number; z: number; speed: number } {
  const speed = Math.hypot(hit.vel.x, hit.vel.z);
  if (speed < 1e-4) return { x: 1, z: 0, speed: 1 };
  return { x: hit.vel.x / speed, z: hit.vel.z / speed, speed };
}

function sideSign(part: PartName): 0 | 1 | -1 {
  if (part.endsWith('R')) return 1;
  if (part.endsWith('L')) return -1;
  return 0;
}

function isArm(part: PartName): boolean {
  return part === 'upperArmR' || part === 'upperArmL' || part === 'foreArmR' || part === 'foreArmL' || part === 'handR' || part === 'handL';
}

function isLowHit(part: PartName): boolean {
  return part === 'shinR' || part === 'shinL' || part === 'footR' || part === 'footL' || part === 'thighR' || part === 'thighL';
}

/**
 * Which parts get pushed, and how hard, for a hit on `part`. Standard balls set
 * the base: the body folds around the hit, arms and legs thrown forward. Heavy
 * and speed balls magnify the push and the lift.
 */
export function impactFor(hit: BallHit, part: PartName): PartImpulses {
  const { scale, lift } = BALL_SCALE[hit.ball] ?? BALL_SCALE.standard;
  const { x: dx, z: dz, speed } = pathDir(hit);
  const out: PartImpulses = {};
  const along = (m: number): V3 => ({ x: dx * m, y: 0, z: dz * m });
  // World-space "right" of the ball's path (the model's right, +z when facing -path).
  const right = { x: dz, z: -dx };

  if (part === 'torso' || part === 'pelvis') {
    // The whole player flies back: every part gets the push along the ball's
    // path, and the torso and pelvis get a little more lift for the hop.
    const back = along(speed * PUSH.torso * scale);
    back.y = PUSH.torsoLift * lift * scale;
    out.torso = { ...back };
    out.pelvis = { ...back };
    const head = along(speed * PUSH.torso * 0.8 * scale);
    head.y = PUSH.torsoLift * 1.1 * lift * scale;
    out.head = { ...head };
    const arms = along(speed * PUSH.torso * 0.5 * scale);
    arms.y = PUSH.limbLift * lift * scale;
    out.upperArmR = { ...arms };
    out.upperArmL = { ...arms };
    out.foreArmR = { ...arms };
    out.foreArmL = { ...arms };
    out.handR = { ...arms };
    out.handL = { ...arms };
    // Feet: along the path with the body, plus a stronger up lift: a little hop backwards.
    const foot = along(speed * PUSH.footBack * scale);
    foot.y = PUSH.footLift * lift * scale;
    out.footR = { ...foot };
    out.footL = { ...foot };
    // Legs: a little of the same push so the body stays one piece.
    const legs = along(speed * PUSH.legBack * scale);
    legs.y = PUSH.legLift * lift * scale;
    out.thighR = { ...legs };
    out.thighL = { ...legs };
    out.shinR = { ...legs };
    out.shinL = { ...legs };
    return out;
  }

  if (part === 'head') {
    const back = along(speed * PUSH.head * scale);
    back.y = PUSH.headLift * lift * scale;
    out.head = { ...back };
    out.torso = { ...back };
    const other = along(-speed * PUSH.headFlip * scale);
    other.y = PUSH.headFlipLift * lift * scale;
    out.upperArmR = { ...other };
    out.upperArmL = { ...other };
    out.thighR = { ...other };
    out.thighL = { ...other };
    return out;
  }

  if (isLowHit(part)) {
    // Feet and shins swept along the ball's path and up: the player flips over the legs.
    const sweep = along(speed * PUSH.shin * scale);
    sweep.y = PUSH.shinLift * lift * scale;
    out.footR = { ...sweep };
    out.footL = { ...sweep };
    out.shinR = { ...sweep };
    out.shinL = { ...sweep };
    out.thighR = { ...sweep };
    out.thighL = { ...sweep };
    // Small push back the other way so the torso tips over the legs.
    const weak = along(-speed * PUSH.torsoWeak * scale);
    weak.y = PUSH.torsoWeakLift * lift * scale;
    out.torso = { ...weak };
    out.head = { ...weak };
    out.pelvis = { ...weak };
    return out;
  }

  if (isArm(part)) {
    // Spin of the whole body about the vertical, toward the arm's side.
    const side = sideSign(part);
    const push = along(speed * PUSH.armBase * scale);
    push.y = PUSH.armLift * lift * scale;
    for (const p of ['pelvis', 'torso', 'head', 'thighR', 'thighL', 'shinR', 'shinL', 'upperArmR', 'upperArmL', 'foreArmR', 'foreArmL'] as PartName[]) {
      const lateral = sideSign(p) * side * PUSH.armSide * scale * speed * 0.04;
      out[p] = { x: push.x + right.x * lateral, y: push.y, z: push.z + right.z * lateral };
    }
    out.footR = { ...push, y: push.y * 0.6 };
    out.footL = { ...push, y: push.y * 0.6 };
    out.handR = { ...push };
    out.handL = { ...push };
    // Extra shove on the arm itself (the ball hit it).
    const p = out[part];
    out[part] = { x: (p?.x ?? 0) + dx * speed * PUSH.arm * scale, y: push.y, z: (p?.z ?? 0) + dz * speed * PUSH.arm * scale };
    return out;
  }

  const base = along(speed * PUSH.torso * scale);
  base.y = PUSH.up * lift * scale;
  out[part] = base;
  return out;
}
