/**
 * Camera feel (lead contract, filled in by the feel role).
 *
 * Pure: no DOM, no three. The view calls `cameraFeel` once per rendered frame
 * with what the local player is doing and adds the returned offsets to the
 * eye position and camera angles. Everything here is cosmetic: it never moves
 * the player, only the camera.
 */

import { stride } from '../anim/gait';

export interface FeelInput {
  /** Frame time in seconds (already scaled by slow motion). */
  dt: number;
  /** Horizontal speed, m/s. */
  speed: number;
  /** Signed speed along facing (+ forward), m/s. */
  forward: number;
  /** Signed speed to the right (+ right), m/s. */
  strafe: number;
  /** Vertical speed, m/s (+ up). */
  vy: number;
  onGround: boolean;
  sprinting: boolean;
  crouching: boolean;
  sliding: boolean;
  /** Seconds since a sidestep dash started, or -1. */
  dashT: number;
  /** -1 left, +1 right, 0 none. */
  dashSide: number;
  thirdPerson: boolean;
}

export interface FeelState {
  /** Step phase in radians, advanced by distance travelled. */
  phase: number;
  /** Landing dip, metres (positive = down), decays to 0. */
  dip: number;
  /** Vertical velocity of the landing spring (m/s). */
  dipV: number;
  /** Whether the player was on the ground last frame. */
  wasGround: boolean;
  /** Vertical speed last frame, for landing impact. */
  lastVy: number;
  /** Smoothed values so nothing snaps. */
  roll: number;
  fov: number;
  /** Smoothed sprint factor 0..1. */
  sprintF: number;
  /** Smoothed slide factor 0..1. */
  slideF: number;
  /** Smoothed bob activation 0..1 (eases out in the air or when stopped). */
  bob: number;
}

export interface CamOffset {
  /** Added to eye height, metres (negative = down). */
  y: number;
  /** Sideways offset along the camera's right axis, metres. */
  side: number;
  /** Head roll, radians (+ leans the head to the right, into a rightward strafe). */
  roll: number;
  /** Added to pitch, radians (+ looks up). */
  pitch: number;
  /** Added to the field of view, degrees. */
  fov: number;
}

export function newFeelState(): FeelState {
  return {
    phase: 0, dip: 0, dipV: 0, wasGround: true, lastVy: 0,
    roll: 0, fov: 0, sprintF: 0, slideF: 0, bob: 0,
  };
}

// Tuning (cosmetic, not gameplay). Kept here next to the logic.
const BOB_RUN = 0.018; // vertical bob at run, metres
const BOB_SPRINT = 0.028; // vertical bob at sprint, metres
const SWAY = 0.012; // sideways sway, metres
const WALK_SPEED = 2.5; // speed at which speed-FOV starts
const RUN_SPEED = 4.5; // speed at which speed-FOV saturates at +3
const TURN_SMOOTH_K = 12; // per-second smoothing for strafe roll
const SPRINT_K = 10; // ease in over ~0.25 s
const SLIDE_K = 10;
const BOB_K = 6;
const FOV_K = 6; // ease, so speed changes never jolt the view
const MAX_FOV = 12;
const MAX_Y = 0.15;
const MAX_ROLL = 0.08;
const MAX_SIDE = 0.03;
const LAND_K = 200; // landing spring stiffness
const LAND_C = 12; // landing spring damping (underdamped: a little overshoot)

function smooth(k: number, dt: number): number {
  return 1 - Math.exp(-k * dt);
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function cameraFeel(st: FeelState, p: FeelInput): CamOffset {
  const dt = Math.max(0, Math.min(p.dt, 0.1));

  // Sprint and slide factors (eased).
  const sprintTarget = p.sprinting && p.onGround && p.speed > 0.1 ? 1 : 0;
  st.sprintF += (sprintTarget - st.sprintF) * smooth(SPRINT_K, dt);
  const slideTarget = p.sliding ? 1 : 0;
  st.slideF += (slideTarget - st.slideF) * smooth(SLIDE_K, dt);

  // Step bob (distance based).
  const bobTarget = p.onGround && p.speed > 0.1 ? 1 : 0;
  st.bob += (bobTarget - st.bob) * smooth(BOB_K, dt);
  // One phase turn is one full stride of the drawn legs, so the bob falls on the footsteps.
  st.phase += (p.speed * dt / stride(p.speed, p.crouching).length) * 2 * Math.PI;
  const bobAmp = (BOB_RUN + (BOB_SPRINT - BOB_RUN) * st.sprintF) * st.bob;
  // A third-person camera is not on a head: no bob or sway.
  const head = p.thirdPerson ? 0 : 1;
  const bobY = head * bobAmp * Math.sin(2 * st.phase);
  const sideSway = head * SWAY * st.bob * Math.sin(st.phase);

  // Landing impact: dip on the ground transition.
  if (!st.wasGround && p.onGround) {
    st.dip = Math.min(0.12, Math.abs(st.lastVy) * 0.02);
    st.dipV = 0;
  }
  st.wasGround = p.onGround;
  st.lastVy = p.vy;
  // Spring back over ~0.25 s with overshoot.
  st.dipV += (-LAND_K * st.dip - LAND_C * st.dipV) * dt;
  st.dip += st.dipV * dt;

  // Dash roll + fov, settled by dashT = 0.35.
  let dashFactor = 0;
  if (p.dashT >= 0 && p.dashT < 0.35) {
    const d = 1 - p.dashT / 0.35;
    dashFactor = d * d * (3 - 2 * d);
  }

  // Roll: strafe lean (into the strafe) + dash lean + slide lean.
  const strafeRoll = clamp(p.strafe / RUN_SPEED, -1, 1) * 0.02;
  const rollTarget = strafeRoll + st.slideF * 0.03 + p.dashSide * 0.05 * dashFactor;
  st.roll += (rollTarget - st.roll) * smooth(TURN_SMOOTH_K, dt);

  // FOV: general speed + sprint + dash + slide.
  const speedFov = clamp((p.speed - WALK_SPEED) / (RUN_SPEED - WALK_SPEED), 0, 1) * 3;
  const fovTarget = speedFov + st.sprintF * 8 + st.slideF * 6 + dashFactor * 4;
  const fovClamped = clamp(fovTarget, 0, MAX_FOV);
  st.fov += (fovClamped - st.fov) * smooth(FOV_K, dt);

  // Vertical: bob, sprint dip, landing dip, slide dip.
  const yTarget = bobY - 0.06 * st.sprintF - st.dip - 0.05 * st.slideF;
  const y = clamp(yTarget, -MAX_Y, MAX_Y);
  const side = clamp(sideSway, -MAX_SIDE, MAX_SIDE);
  const pitch = -0.02 * st.sprintF;
  const roll = clamp(st.roll, -MAX_ROLL, MAX_ROLL);

  return { y, side, roll, pitch, fov: st.fov };
}
