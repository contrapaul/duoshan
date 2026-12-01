/**
 * First-person camera feel (lead contract, filled in by the feel role).
 *
 * Pure: no DOM, no three. The view calls `cameraFeel` once per rendered frame
 * with what the local player is doing and adds the returned offsets to the
 * eye position and camera angles. Everything here is cosmetic: it never moves
 * the player, only the camera.
 */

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
}

export interface FeelState {
  /** Step phase in radians, advanced by distance travelled. */
  phase: number;
  /** Landing dip, metres (positive = down), decays to 0. */
  dip: number;
  /** Whether the player was on the ground last frame. */
  wasGround: boolean;
  /** Vertical speed last frame, for landing impact. */
  lastVy: number;
  /** Smoothed values so nothing snaps. */
  roll: number;
  fov: number;
}

export interface CamOffset {
  /** Added to eye height, metres (negative = down). */
  y: number;
  /** Sideways offset along the camera's right axis, metres. */
  side: number;
  /** Camera roll, radians (+ tilts the view clockwise). */
  roll: number;
  /** Added to pitch, radians (+ looks up). */
  pitch: number;
  /** Added to the field of view, degrees. */
  fov: number;
}

export function newFeelState(): FeelState {
  return { phase: 0, dip: 0, wasGround: true, lastVy: 0, roll: 0, fov: 0 };
}

/** Lead stub: no feel at all. The feel role replaces the body. */
export function cameraFeel(st: FeelState, p: FeelInput): CamOffset {
  st.wasGround = p.onGround;
  st.lastVy = p.vy;
  return { y: 0, side: 0, roll: 0, pitch: 0, fov: 0 };
}
