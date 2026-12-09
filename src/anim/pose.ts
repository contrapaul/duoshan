/**
 * The animation contract (lead). A pose is plain numbers: the pelvis height and
 * a rotation per part, in its parent's pivot space. `computePose` turns the
 * player's state into a pose; `applyPose` in src/render/character.ts copies it
 * onto the meshes. Pure: no three.js, no DOM, no Math.random, so clips are
 * tested headless and look the same on every screen.
 *
 * Angles are radians, Euler order 'XYZ' on each pivot. Model space faces +x:
 *   rotation.z > 0 swings a hanging limb forward (toward +x) and up,
 *   rotation.x > 0 swings a hanging limb out toward -z (the left side),
 *     so the right arm raises sideways with x < 0 and the left with x > 0,
 *   rotation.y turns about the vertical.
 * These follow from three.js rotations; a test in pose.test.ts pins them.
 * Example: upperArmR.z = +1.5 points the right arm straight forward.
 *
 * The `anim` role owns the body of computePose and src/anim/clips*.ts.
 * The fields of Pose, AnimInput and AnimState are frozen (ask the lead).
 */
import type { BodyType, PartName } from './skeleton';
import { PART_NAMES } from './skeleton';

export type HandPose = 'open' | 'grip' | 'relaxed';
export type Euler3 = [number, number, number];

export interface Pose {
  /** Pelvis pivot height above the feet (metres). Standing is about 0.95. */
  pelvisY: number;
  /** Extra pelvis offset forward (+x) and sideways (+z), for lunges and dives. */
  pelvisX: number;
  pelvisZ: number;
  rot: Record<PartName, Euler3>;
  hands: { R: HandPose; L: HandPose };
}

/** What the drawn player is doing this frame (from the sim state, render side). */
export interface AnimInput {
  body: BodyType;
  dt: number;
  /** Horizontal speed (m/s) and its direction relative to facing: +1 forward, -1 back, sideways in between. */
  speed: number;
  forward: number;
  strafe: number;
  pitch: number;
  crouching: boolean;
  sliding: boolean;
  sprinting: boolean;
  airborne: boolean;
  /** Seconds since the sidestep dash started, or -1. */
  dashT: number;
  dashSide: -1 | 0 | 1;
  /** Tumble dodge progress 0..1 (dive, roll, back on your feet), or -1. */
  diveT: number;
  /** Direction of the dive, radians to the right of where the player faces. */
  diveDir: number;
  holding: boolean;
  action: 'none' | 'pickup' | 'aim' | 'catch' | 'block';
  actionT: number;
  /** Wind-up time of the held ball (heavy is slower). */
  windup: number;
  /** Seated in the bleachers. */
  sitting: boolean;
}

/** Per-character memory between frames (owned by the caller, mutated by computePose). */
export interface AnimState {
  walkPhase: number;
  /** Seconds left of the release and follow-through (the view sets THROW_ANIM_S on a throw event). */
  throwT: number;
  /** Seconds left of the catch-success squeeze (set on a catch event). */
  catchT: number;
  /** Smoothed values so pose changes blend instead of snapping. */
  lean: number;
  crouch: number;
  /** Seconds, for breathing and weight shifts at rest. */
  time: number;
  /** Smoothed sprint 0..1, and the launch tuck that fades once up to speed. */
  sprint: number;
  tuck: number;
  /** Smoothed hip turn toward the travel direction (+ right), and whether the legs run backward. */
  hipTurn: number;
  backward: boolean;
  /** Lagged forward and rightward velocity: the difference to the real one is the acceleration the body leans into. */
  lagF: number;
  lagS: number;
  /** Blend between states: the pose difference at the last change fades out. */
  mode: string;
  last: number[];
  offset: number[];
  offsetT: number;
}

/** How long the release and follow-through last: the view sets AnimState.throwT to this on a throw. */
export const THROW_ANIM_S = 0.45;

export function newAnimState(): AnimState {
  return {
    walkPhase: 0, throwT: 0, catchT: 0, lean: 0, crouch: 0, time: 0, sprint: 0, tuck: 0,
    hipTurn: 0, backward: false, lagF: 0, lagS: 0, mode: '', last: [], offset: [], offsetT: 0,
  };
}

export function restPose(): Pose {
  const rot = {} as Record<PartName, Euler3>;
  for (const n of PART_NAMES) rot[n] = [0, 0, 0];
  return { pelvisY: 0.95, pelvisX: 0, pelvisZ: 0, rot, hands: { R: 'relaxed', L: 'relaxed' } };
}
