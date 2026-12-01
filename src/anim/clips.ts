/**
 * computePose: the player's state to a pose. Pure: no three.js, no DOM,
 * no Math.random, no clock. Smooths through st.lean and st.crouch so poses
 * ease over about 0.1 s instead of snapping. The release whip is the one
 * part that snaps: it is deliberately fast (0.08 s).
 *
 * Run cycle: thigh swing follows the stride, shin folds under the knee
 * while the leg swings through, the stance leg extends back, and the
 * pelvis rises between foot contacts. Arms pump with the opposite leg.
 */
import type { AnimInput, AnimState, HandPose, Pose } from './pose';
import { THROW_ANIM_S, restPose } from './pose';

const SMOOTH = 7; // ~0.1 s easing at 60 fps

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

// Skeleton numbers (src/anim/skeleton.ts): thigh 0.44 m, shin 0.42 m.
const THIGH_L = 0.44;
const SHIN_L = 0.42;

/** How much a knee bent at (thigh, shin) shortens the leg's vertical reach. */
function legShorten(thigh: number, shin: number): number {
  return THIGH_L + SHIN_L - (Math.cos(thigh) * THIGH_L + Math.cos(thigh + shin) * SHIN_L);
}

/** Hanging limb direction after a three.js 'XYZ' Euler (modeled here as rx*rz on a y=0 limb). */
function limbDir(x: number, z: number): [number, number, number] {
  const cz = Math.cos(z), sz = Math.sin(z);
  const px = sz, py = -cz;
  const cx = Math.cos(x), sx = Math.sin(x);
  return [px, py * cx, py * sx];
}

/** Vertical distance from pelvis to foot pivot, with x/z rotations on the thigh. */
function legReachY(thighX: number, thighZ: number, shinZ: number): number {
  const t = limbDir(thighX, thighZ);
  const s = limbDir(thighX, thighZ + shinZ);
  return t[1] * THIGH_L + s[1] * SHIN_L;
}

export function computePose(st: AnimState, p: AnimInput): Pose {
  const out = restPose();
  st.walkPhase += p.speed * p.dt * 2.4;
  st.throwT = Math.max(0, st.throwT - p.dt);
  st.catchT = Math.max(0, st.catchT - p.dt);

  const k = Math.min(1, p.speed / 5.5);
  const ph = st.walkPhase;
  const s = Math.sin(ph);
  const c = Math.cos(ph);

  // Smooth crouch and body lean targets.
  let crouchT = 0;
  if (p.crouching || p.sitting) crouchT = Math.max(crouchT, 0.55);
  if (p.action === 'catch') crouchT = Math.max(crouchT, 0.28);
  if (p.action === 'block') crouchT = Math.max(crouchT, 0.3);
  st.crouch = mix(st.crouch, crouchT, Math.min(1, p.dt * SMOOTH));

  let leanT = p.sprinting ? -0.3 : -0.15 * k;
  if (p.crouching && !p.sliding) leanT = -0.38;
  if (p.sitting) leanT = -0.1;
  if (p.sliding) leanT = 0.85;
  st.lean = mix(st.lean, leanT, Math.min(1, p.dt * SMOOTH));

  // Run cycle.
  const swingAmp = p.sprinting ? 1.15 : 0.9;
  const stanceAmp = p.sprinting ? 0.55 : 0.45;
  const pump = p.sprinting ? 1.0 : 0.7;
  const thighSwing = (w: number) => (w > 0 ? w * swingAmp : -w * stanceAmp) * k;
  let thighR = thighSwing(s);
  let thighL = thighSwing(-s);
  let thighX_R = 0;
  let thighX_L = 0;
  const kneeFold = p.sprinting ? 1.2 : 1.4;
  let shinR = (s > 0 ? -kneeFold * Math.min(1, s) : -0.2 * (-s) * k) - 0.05;
  let shinL = (s < 0 ? -kneeFold * Math.min(1, -s) : -0.2 * s * k) - 0.05;
  let armR = -s * pump * k;
  let armL = s * pump * k;
  let foreR = mix(0.15, 1.4, Math.min(1, k * 1.2));
  let foreL = foreR;
  let torsoYaw = s * 0.12 * k;
  const pelvisYaw = -s * 0.08 * k;
  let pelvisX = 0;
  let pelvisZ = 0;
  let torsoTiltX = 0;
  let bob = Math.abs(s) * (p.sprinting ? 0.06 : 0.045) * k;
  let pelvisY = (p.sprinting ? 0.9 : 0.95) - st.crouch * 0.33 + bob;

  if (p.sprinting && k > 0.05) {
    foreR = 1.5; foreL = 1.5;
  }

  // Strafing: side-step shuffle, hips under the shoulders.
  const strafe = Math.max(-1, Math.min(1, p.strafe));
  const shuffle = Math.min(1, Math.abs(strafe)) * k; // blend factor, run <-> shuffle
  if (Math.abs(strafe) > 0.05 && k > 0.05) {
    const side = Math.sign(strafe); // +1 = travel toward the model's right (+z)
    // Two side-steps per cycle: the feet open (lead leg reaches out) then
    // close (trail leg comes in), smoothly, never crossing.
    const w = s * s; // 0 together .. 1 widest
    const opening = s * c > 0; // width growing: the lead leg swings, the trail leg stands
    const leadX = -side * 0.35 * w; // x < 0 swings toward +z, the right
    const trailX = side * 0.12 * w;
    const lift = 2 * Math.abs(s * c); // 0..1, peaks mid-step
    const leadShin = opening ? -0.35 * lift : -0.05;
    const trailShin = opening ? -0.05 : -0.35 * lift;
    const zSwing = 0.15 * s;
    // The standing foot stays on the floor: the pelvis height comes from the lower-reaching leg.
    pelvisY = 0.02 - Math.min(legReachY(leadX, zSwing, leadShin), legReachY(trailX, zSwing, trailShin));
    // Blend the run cycle toward the shuffle (diagonal movement must not pop).
    thighR = mix(thighR, zSwing, shuffle);
    thighL = mix(thighL, zSwing, shuffle);
    thighX_R = mix(0, side === 1 ? leadX : trailX, shuffle);
    thighX_L = mix(0, side === 1 ? trailX : leadX, shuffle);
    shinR = mix(shinR, side === 1 ? leadShin : trailShin, shuffle);
    shinL = mix(shinL, side === 1 ? trailShin : leadShin, shuffle);
    pelvisZ = strafe * 0.03;
    torsoTiltX = strafe * 0.06;
    bob = Math.abs(s) * 0.03 * k;
    armR = mix(armR, -s * 0.3 * k, shuffle);
    armL = mix(armL, s * 0.3 * k, shuffle);
    foreR = mix(foreR, 1.2, shuffle);
    foreL = mix(foreL, 1.2, shuffle);
    torsoYaw = s * 0.08 * k;
  }

  if (p.sliding) {
    thighR = 1.2; thighL = 1.2;
    shinR = -0.9; shinL = -0.9;
    pelvisY = 0.95 - legShorten(1.2, -0.9);
    armR = 0.55; armL = -0.35; foreR = 0.25; foreL = 0.5;
    torsoYaw = 0;
  }

  if (p.airborne && !p.sliding) {
    thighR = 0.75; thighL = 0.35; shinR = -1.0; shinL = -0.6;
    armR = 0.5; armL = 0.4; foreR = 0.4; foreL = 0.4;
    pelvisY += 0.03;
  }

  if (p.sitting) {
    pelvisY = 0.55;
    thighR = 1.5; thighL = 1.5; shinR = -1.5; shinL = -1.5;
    armR = 0.45; armL = 0.45; foreR = 1.0; foreL = 1.0;
    torsoYaw = 0;
  }

  if (p.crouching && !p.sliding && !p.sitting) {
    pelvisY = 0.62 - bob * 0.4;
    thighR = 1.05 + s * 0.35 * k;
    thighL = 1.05 - s * 0.35 * k;
    shinR = -1.45; shinL = -1.45;
  }

  // Dash: lean hard into the dash side, legs pushing off. dashT rises from 0.
  if (p.dashT >= 0 && p.dashSide !== 0) {
    const d = Math.max(0, 1 - p.dashT / 0.35);
    const side = p.dashSide;
    // Legs push off the same way, pelvis drop matches the bend so feet stay down.
    thighR = 0.75 * d; thighL = 0.75 * d;
    shinR = -0.9 * d; shinL = -0.9 * d;
    pelvisY = 0.95 - legShorten(0.75 * d, -0.9 * d);
    pelvisZ = side * 0.2 * d;
    armR = -0.6 * d; armL = -0.6 * d;
    foreR = 0.6; foreL = 0.6;
    torsoTiltX += side * 0.55 * d;
    st.crouch = mix(st.crouch, 0.3 * d, Math.min(1, p.dt * SMOOTH));
    torsoYaw = 0;
  }

  // Actions.
  let handR: HandPose = p.holding ? 'grip' : 'relaxed';
  let handL: HandPose = 'relaxed';
  let armTiltX = 0;
  let armLTiltX = 0;
  if (k < 0.05 && p.action === 'none' && st.throwT <= 0) {
    armTiltX = -0.08; armLTiltX = 0.08; // arms out a touch at rest
  }

  if (p.holding && st.throwT <= 0 && p.action !== 'aim' && p.action !== 'block' && p.action !== 'catch') {
    armR = 0.85; foreR = 0.9;
  }

  if (p.action === 'catch') {
    const w = Math.min(1, p.actionT / 0.12);
    armR = mix(armR, 1.45, w); armL = mix(armL, 1.45, w);
    foreR = mix(foreR, 0.35, w); foreL = mix(foreL, 0.35, w);
    handR = 'open'; handL = 'open';
    armTiltX = -0.15; armLTiltX = 0.15;
    // Bent legs, pelvis computed from the bend so feet stay down.
    thighR = mix(0, 0.55, w); thighL = mix(0, 0.55, w);
    shinR = mix(0, -1.0, w); shinL = mix(0, -1.0, w);
    pelvisY = 0.95 - legShorten(0.55 * w, -1.0 * w);
    if (st.catchT > 0) {
      const t = 1 - st.catchT / 0.3;
      const dip = Math.sin(t * Math.PI);
      pelvisY -= 0.06 * dip;
      armR = mix(armR, 1.0, dip); armL = mix(armL, 1.0, dip);
      foreR = mix(foreR, 1.2, dip); foreL = mix(foreL, 1.2, dip);
      st.crouch = mix(st.crouch, 0.45 + 0.2 * dip, Math.min(1, p.dt * SMOOTH));
      st.lean = mix(st.lean, -0.3, Math.min(1, p.dt * SMOOTH));
    }
  }

  if (p.action === 'block') {
    const w = Math.min(1, p.actionT / 0.12);
    armR = mix(armR, 1.3, w); armL = mix(armL, 1.3, w);
    foreR = mix(foreR, 0.45, w); foreL = mix(foreL, 0.45, w);
    handR = 'grip'; handL = 'grip';
    armTiltX = -0.2; armLTiltX = 0.2;
    thighR = mix(0, 0.55, w); thighL = mix(0, 0.55, w);
    shinR = mix(0, -1.0, w); shinL = mix(0, -1.0, w);
    pelvisY = 0.95 - legShorten(0.55 * w, -1.0 * w);
    st.lean = mix(st.lean, 0.12, Math.min(1, p.dt * SMOOTH));
  }

  if (p.action === 'aim') {
    const w = Math.min(1, p.actionT / Math.max(0.05, p.windup));
    const heavy = p.windup > 0.5;
    // Older swing, older - but tune to the lead's targets (direct from the brief).
    armR = mix(armR, -2.5, w);
    armTiltX = mix(armTiltX, -0.35, w);
    foreR = mix(foreR, 1.25, w);
    armL = mix(armL, 1.45, w); foreL = mix(foreL, 0.2, w);
    handL = 'open'; handR = 'grip';
    torsoYaw = mix(torsoYaw, -0.6, w);
    st.lean = mix(st.lean, 0.22 + (heavy ? 0.12 : 0), Math.min(1, p.dt * SMOOTH));
    pelvisY -= 0.05 * w;
    pelvisX = mix(pelvisX, -0.08, w);
    thighL = mix(thighL, 0.35, w); shinL = mix(shinL, -0.15, w);
    thighR = mix(thighR, -0.2, w); shinR = mix(shinR, -0.45, w);
  }

  if (st.throwT > 0) {
    const t = 1 - st.throwT / THROW_ANIM_S; // 0 at release, 1 at idle
    const whip = 0.18;
    const holdEnd = 0.6;
    if (t < whip) {
      // Whip: over the top, torso y -0.6 to +0.6 through -PI, lean to -0.45.
      const w = t / whip;
      torsoYaw = mix(-0.6, 0.6, w);
      st.lean = mix(st.lean, mix(0.22, -0.45, w), Math.min(1, p.dt * SMOOTH));
      armR = mix(-2.5, 1.2 - 2 * Math.PI, w); // through -PI, over the top
      // Forearm stays bent until the upper arm passes -PI, then snaps straight.
      const pastTop = Math.max(0, Math.min(1, (-Math.PI - armR) / 0.6));
      foreR = mix(1.6, 0.1, pastTop);
      handR = 'relaxed';
    } else if (t < holdEnd) {
      // Follow-through: arm across the body, weight onto the front leg.
      const f = Math.min(1, (t - whip) / 0.12);
      armTiltX = mix(-0.35, 0.5, f);
      armR = mix(1.2 - 2 * Math.PI, 0.4, f); // continuous from the whip tail
      foreR = mix(0.1, 0.5, f);
      torsoYaw = mix(0.6, 0, f);
      st.lean = mix(st.lean, -0.45, Math.min(1, p.dt * SMOOTH));
      pelvisX = mix(pelvisX, 0.1, f);
      thighL = mix(thighL, 0.3, f); shinL = mix(shinL, -0.25, f);
      // Back-leg kick, short and low, then plant.
      const kickT = (t - whip) * THROW_ANIM_S; // seconds into follow-through
      const kick = Math.max(0, 1 - kickT / 0.15);
      thighR = mix(thighR, -0.45 * kick, f);
      shinR = mix(shinR, -0.9 * kick, f);
      handR = 'relaxed';
    } else {
      // Settle back to idle by t = 1.
      const f = (t - holdEnd) / (1 - holdEnd);
      armTiltX = mix(0.5, 0, f);
      armR = mix(0.4, 0, f);
      foreR = mix(0.5, 0.15, f);
      torsoYaw = mix(0, 0, f);
      pelvisX = mix(0.1, 0, f);
      thighL = mix(0.3, 0, f); shinL = mix(-0.25, 0, f);
      thighR = mix(0, 0, f); shinR = mix(0, 0, f);
      st.lean = mix(st.lean, 0, Math.min(1, p.dt * SMOOTH));
      handR = 'relaxed';
    }
  }

  if (p.action === 'pickup') {
    const t = Math.min(1, p.actionT / 0.3);
    const squat = Math.sin(Math.min(1, t) * Math.PI);
    thighR = 1.15 * squat; thighL = 1.15 * squat;
    shinR = -1.3 * squat - 0.05; shinL = -1.3 * squat - 0.05;
    pelvisY = 0.95 - legShorten(1.15 * squat, -1.3 * squat - 0.05);
    armR = mix(armR, 1.25, squat); armL = mix(armL, 1.25, squat);
    foreR = mix(foreR, 0.4, squat); foreL = mix(foreL, 0.4, squat);
    st.lean = mix(st.lean, -0.95 * squat, Math.min(1, p.dt * SMOOTH));
    handR = 'grip'; handL = 'grip';
  }

  out.pelvisY = pelvisY;
  out.pelvisX = pelvisX;
  out.pelvisZ = pelvisZ;
  out.rot.pelvis = [0, pelvisYaw, 0];
  out.rot.torso = [torsoTiltX, torsoYaw, st.lean];
  out.rot.head = [0, -torsoYaw, p.pitch * 0.7 - st.lean * 0.8];
  out.rot.thighR = [thighX_R, 0, thighR]; out.rot.thighL = [thighX_L, 0, thighL];
  out.rot.shinR = [0, 0, shinR]; out.rot.shinL = [0, 0, shinL];
  out.rot.upperArmR = [armTiltX, 0, armR]; out.rot.upperArmL = [armLTiltX, 0, armL];
  out.rot.foreArmR = [0, 0, foreR]; out.rot.foreArmL = [0, 0, foreL];
  out.hands = { R: handR, L: handL };
  return out;
}
