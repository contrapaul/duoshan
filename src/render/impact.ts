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

/** Which parts get pushed, and how hard, for a hit on `part`. Stub: one push along the ball's path. */
export function impactFor(hit: BallHit, part: PartName): PartImpulses {
  const k = hit.ball === 'heavy' ? 6 : hit.ball === 'speed' ? 4 : 3;
  return { [part]: { x: hit.vel.x * k, y: Math.abs(hit.vel.x + hit.vel.z) * k * 0.3, z: hit.vel.z * k } };
}
