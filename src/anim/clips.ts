/**
 * computePose: the player's state to a pose. Pure: no three.js, no DOM,
 * no Math.random, no clock. Smooths through st.lean and st.crouch so poses
 * ease over about 0.1 s instead of snapping. The release whip is the one
 * part that snaps: it is deliberately fast (0.08 s).
 */
import type { AnimInput, AnimState, HandPose, Pose } from './pose';
import { restPose, THROW_ANIM_S } from './pose';

const SMOOTH = 7; // ~0.1 s easing at 60 fps

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function computePose(st: AnimState, p: AnimInput): Pose {
  const out = restPose();
  st.walkPhase += p.speed * p.dt * 2.4;
  st.throwT = Math.max(0, st.throwT - p.dt);
  st.catchT = Math.max(0, st.catchT - p.dt);

  const k = Math.min(1, p.speed / 5.5);
  const stride = p.sprinting ? 1.05 : 0.72;
  const ph = st.walkPhase;
  const s = Math.sin(ph);
  const c = Math.cos(ph);

  // Smooth crouch and body lean targets.
  let crouchT = 0;
  if (p.crouching || p.sitting) crouchT = Math.max(crouchT, 0.55);
  if (p.action === 'catch') crouchT = Math.max(crouchT, 0.28);
  if (p.action === 'block') crouchT = Math.max(crouchT, 0.3);
  st.crouch = mix(st.crouch, crouchT, Math.min(1, p.dt * SMOOTH));

  let leanT = p.sprinting ? -0.34 : -0.07 * k;
  if (p.crouching && !p.sliding) leanT = -0.38;
  if (p.sitting) leanT = -0.1;
  if (p.sliding) leanT = 0.85;
  st.lean = mix(st.lean, leanT, Math.min(1, p.dt * SMOOTH));

  // Base run cycle.
  let pelvisY = (p.sprinting ? 0.88 : 0.95) - st.crouch * 0.33;
  let bob = 0;
  if (k > 0.05 && !p.sliding && !p.sitting) bob = Math.abs(s) * (p.sprinting ? 0.055 : 0.035) * k;
  pelvisY += bob;

  let thighR = s * stride * k;
  let thighL = -s * stride * k;
  let shinR = -Math.max(0, -c) * 1.0 * k - 0.06;
  let shinL = -Math.max(0, c) * 1.0 * k - 0.06;
  let armR = -s * 0.55 * k;
  let armL = s * 0.55 * k;
  let foreR = 0.3 + 0.35 * k;
  let foreL = 0.3 + 0.35 * k;
  let torsoYaw = s * 0.14 * k;
  const pelvisYaw = -s * 0.1 * k;
  let pelvisZ = 0;
  let torsoTiltX = 0;
  
  if (p.sprinting && k > 0.05) {
    foreR = 0.55 + 0.35 * s;
    foreL = 0.55 - 0.35 * s;
    armR = -s * 0.85 * k;
    armL = s * 0.85 * k;
  }

  // Strafing: side-step instead of a forward run.
  const strafe = Math.max(-1, Math.min(1, p.strafe));
  if (Math.abs(strafe) > 0.15 && k > 0.05) {
    thighR = s * 0.5 * k - strafe * 0.45;
    thighL = -s * 0.5 * k - strafe * 0.45;
    shinR = -Math.max(0, -c) * 0.7 * k - 0.1;
    shinL = -Math.max(0, c) * 0.7 * k - 0.1;
    pelvisZ = strafe * 0.22;
    torsoTiltX = -strafe * 0.28;
    torsoYaw = s * 0.1 * k;
  }

  if (p.sliding) {
    pelvisY = 0.34;
    thighR = 1.5; thighL = 1.15;
    shinR = -0.15; shinL = -0.55;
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
    pelvisY -= 0.1 * d;
    pelvisZ = side * 0.2 * d;
    thighR = side === 1 ? 0.9 : 0.35;
    thighL = side === -1 ? 0.9 : 0.35;
    shinR = -1.1; shinL = -0.9;
    armR = -0.6 * d; armL = -0.6 * d;
    foreR = 0.6; foreL = 0.6;
    torsoTiltX += -side * 0.55 * d;
    st.crouch = mix(st.crouch, 0.3 * d, Math.min(1, p.dt * SMOOTH));
    torsoYaw = 0;
  }

  // Actions.
  let handR: HandPose = p.holding ? 'grip' : 'relaxed';
  let handL: HandPose = 'relaxed';
  let armTiltX = 0;
  let armLTiltX = 0;

  if (p.holding && st.throwT <= 0 && p.action !== 'aim' && p.action !== 'block' && p.action !== 'catch') {
    armR = 0.85; foreR = 0.9;
  }

  if (p.action === 'catch') {
    const w = Math.min(1, p.actionT / 0.12);
    armR = mix(armR, 1.45, w); armL = mix(armL, 1.45, w);
    foreR = mix(foreR, 0.35, w); foreL = mix(foreL, 0.35, w);
    handR = 'open'; handL = 'open';
    armTiltX = -0.15; armLTiltX = 0.15;
    if (st.catchT > 0) {
      const t = 1 - st.catchT / 0.3;
      const dip = Math.sin(t * Math.PI);
      pelvisY -= 0.08 * dip;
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
    st.lean = mix(st.lean, 0.12, Math.min(1, p.dt * SMOOTH));
  }

  if (p.action === 'aim') {
    const w = Math.min(1, p.actionT / Math.max(0.05, p.windup));
    const heavy = p.windup > 0.5;
    armR = mix(armR, -2.4, w);
    foreR = mix(foreR, 1.6, w);
    armL = mix(armL, 1.35, w); foreL = mix(foreL, 0.25, w);
    handL = 'open';
    handR = 'grip';
    torsoYaw = mix(torsoYaw, -0.6, w);
    st.lean = mix(st.lean, 0.22 + (heavy ? 0.12 : 0), Math.min(1, p.dt * SMOOTH));
    pelvisY -= 0.05 * w;
  }

  if (st.throwT > 0) {
    const t = 1 - st.throwT / THROW_ANIM_S; // 0 at release
    if (t < 0.32) {
      // Whip: hips to shoulder to elbow over 0.08 s.
      const w = t / 0.32;
      armR = mix(-2.4, 2.5, w);
      foreR = mix(1.6, 0.15, w);
      torsoYaw = mix(-0.6, 0.5, w);
      st.lean = mix(st.lean, 0.1 - 0.45 * w, Math.min(1, p.dt * SMOOTH));
      handR = 'relaxed';
    } else {
      // Follow-through: arm across the body, torso bowed, then ease back.
      const f = (t - 0.32) / 0.68;
      armR = mix(2.5, 0.7, f);
      foreR = mix(0.15, 0.9, f);
      torsoYaw = mix(0.5, 0, f);
      st.lean = mix(st.lean, -0.25 * Math.sin(f * Math.PI), Math.min(1, p.dt * SMOOTH));
      armTiltX = 0.15 * f;
      handR = 'relaxed';
    }
  }

  if (p.action === 'pickup') {
    const t = Math.min(1, p.actionT / 0.3);
    const squat = Math.sin(Math.min(1, t) * Math.PI);
    pelvisY -= 0.28 * squat;
    thighR = 1.15 * squat; thighL = 1.15 * squat;
    shinR = -1.3 * squat - 0.05; shinL = -1.3 * squat - 0.05;
    armR = mix(armR, 1.25, squat); armL = mix(armL, 1.25, squat);
    foreR = mix(foreR, 0.4, squat); foreL = mix(foreL, 0.4, squat);
    st.lean = mix(st.lean, -0.95 * squat, Math.min(1, p.dt * SMOOTH));
    handR = 'grip'; handL = 'grip';
  }

  out.pelvisY = pelvisY;
  out.pelvisZ = pelvisZ;
  out.rot.pelvis = [0, pelvisYaw, 0];
  out.rot.torso = [torsoTiltX, torsoYaw, st.lean];
  out.rot.head = [0, torsoYaw * 0.4, p.pitch * 0.7 - st.lean * 0.8];
  out.rot.thighR = [0, 0, thighR]; out.rot.thighL = [0, 0, thighL];
  out.rot.shinR = [0, 0, shinR]; out.rot.shinL = [0, 0, shinL];
  out.rot.upperArmR = [armTiltX, 0, armR]; out.rot.upperArmL = [armLTiltX, 0, armL];
  out.rot.foreArmR = [0, 0, foreR]; out.rot.foreArmL = [0, 0, foreL];
  out.hands = { R: handR, L: handL };
  return out;
}
