/**
 * Online render prediction (Phase 2c, PROJECT_PLAN.md §15.2 C1 and C3). Pure:
 * the client draws live balls and its own player ahead of the last snapshot by
 * the time since it arrived. The referee stays authoritative; every snapshot
 * snaps these back to truth.
 */
import { rightDir, viewDir, type Vec3 } from '../sim/math';
import { BALLS, GRAVITY, PLAYER } from '../sim/tuning';
import type { Ball, Player, PlayerInput } from '../sim/types';

/** Never predict further than this: beyond it a late snapshot means a stall, not latency. */
export const PREDICT_MAX_S = 0.1;

/** A live ball at pos + vel × t with its own gravity, or undefined to interpolate as usual. */
export function predictBall(b: Ball, since: number): Vec3 | undefined {
  if (b.state !== 'live') return undefined;
  const t = Math.min(since, PREDICT_MAX_S);
  const g = GRAVITY * BALLS[b.type].gravityScale;
  return {
    x: b.pos.x + b.vel.x * t,
    y: Math.max(BALLS[b.type].radius, b.pos.y + b.vel.y * t - 0.5 * g * t * t),
    z: b.pos.z + b.vel.z * t,
  };
}

/**
 * The local player moved by its own current input since the snapshot: on the
 * ground, at run, sprint or crouch speed toward the input; in the air, along
 * the referee's velocity with gravity. Undefined when it cannot move itself.
 */
export function predictLocal(p: Player, input: PlayerInput, since: number): Vec3 | undefined {
  if (p.life !== 'active') return undefined;
  const t = Math.min(since, PREDICT_MAX_S);
  if (!p.onGround) {
    return { x: p.pos.x + p.vel.x * t, y: Math.max(0, p.pos.y + p.vel.y * t - 0.5 * GRAVITY * t * t), z: p.pos.z + p.vel.z * t };
  }
  // Same speed choice as the sim's ground movement (block stance walks).
  const speed = input.secondary ? PLAYER.walkSpeed : input.crouch ? PLAYER.crouchSpeed
    : input.sprint && input.moveZ > 0.1 && p.stamina > 0 ? PLAYER.sprintSpeed : PLAYER.runSpeed;
  const f = viewDir(input.yaw, 0);
  const r = rightDir(input.yaw);
  let wx = f.x * input.moveZ + r.x * input.moveX;
  let wz = f.z * input.moveZ + r.z * input.moveX;
  const l = Math.hypot(wx, wz);
  if (l > 1) { wx /= l; wz /= l; } // same clamp as the sim: diagonals are not faster
  return { x: p.pos.x + wx * speed * t, y: p.pos.y, z: p.pos.z + wz * speed * t };
}
