/**
 * How hard a ball hit throws a body around (cosmetic; the referee already
 * decided the knockout). Owner's brief, 2026-11-30: every hit is exaggerated.
 * A standard ball folds a player around the hit: a centre-of-mass hit is a
 * jackknife, the hips and belly flying back while the head, hands, forearms,
 * feet and shins are thrown toward the thrower; shin hits sweep the feet out;
 * head hits snap and flip. Speed and heavy balls magnify it.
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
  torso: 3.0, // torso/pelvis (centre of mass), pushed along the ball's path
  torsoLift: 8.5, // up lift for torso and pelvis
  legBack: 0.3, // thighs share the body's backward push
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
  heavy: { scale: 2.6, lift: 2.0 },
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
 * the base: a centre-of-mass hit is a jackknife. The forward-thrown parts
 * (head, hands, forearms, feet, shins) leave via the fold pose in the ragdoll,
 * not via impulses. Heavy and speed balls magnify the push and the lift.
 */
export function impactFor(hit: BallHit, part: PartName): PartImpulses {
  const { scale, lift } = BALL_SCALE[hit.ball] ?? BALL_SCALE.standard;
  const { x: dx, z: dz, speed } = pathDir(hit);
  const out: PartImpulses = {};
  const along = (m: number): V3 => ({ x: dx * m, y: 0, z: dz * m });
  // World-space "right" of the ball's path (the model's right, +z when facing -path).
  const right = { x: dz, z: -dx };

  if (part === 'torso' || part === 'pelvis') {
    // A centre-of-mass hit: the body folds inward around the ball. Hips and
    // belly go back along the ball's path (pelvis and torso); the head, hands,
    // forearms, feet and shins are thrown FORWARD toward the thrower by the
    // fold pose in ragdoll.ts, not by impulses here. Only the thighs share the
    // backward push, so the legs fold at the hips.
    const back = along(speed * PUSH.torso * scale);
    back.y = PUSH.torsoLift * lift * scale;
    out.torso = { ...back };
    out.pelvis = { ...back };
    const legs = along(speed * PUSH.legBack * scale);
    legs.y = PUSH.legLift * lift * scale;
    out.thighR = { ...legs };
    out.thighL = { ...legs };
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
