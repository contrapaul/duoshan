/**
 * computePose: the player's state to a pose. Starting point from the lead is a
 * straight port of the old procedural pose in src/render/character.ts, so the
 * game looks the same until the `anim` role improves it.
 */
import type { AnimInput, AnimState, HandPose, Pose } from './pose';
import { restPose } from './pose';

export function computePose(st: AnimState, p: AnimInput): Pose {
  const out = restPose();
  st.walkPhase += p.speed * p.dt * 2.4;
  st.throwT = Math.max(0, st.throwT - p.dt);
  st.catchT = Math.max(0, st.catchT - p.dt);
  const k = Math.min(1, p.speed / 4.5);
  const s = Math.sin(st.walkPhase);
  let pelvisY = p.sprinting ? 0.9 : 0.95;
  let lean = p.sprinting ? -0.3 : -0.08 * k;
  let thighR = s * 0.75 * k;
  let thighL = -s * 0.75 * k;
  let shinR = -Math.max(0, -Math.cos(st.walkPhase)) * 1.0 * k - 0.05;
  let shinL = -Math.max(0, Math.cos(st.walkPhase)) * 1.0 * k - 0.05;
  let armR = -s * 0.6 * k;
  let armL = s * 0.6 * k;
  let foreR = 0.3 + 0.3 * k;
  let foreL = 0.3 + 0.3 * k;

  if (p.crouching && !p.sliding) {
    pelvisY = 0.62;
    thighR = 1.1 + s * 0.4 * k; thighL = 1.1 - s * 0.4 * k;
    shinR = -1.5; shinL = -1.5;
    lean = -0.35;
  }
  if (p.sliding) {
    pelvisY = 0.32;
    lean = 0.9;
    thighR = 1.45; thighL = 1.2;
    shinR = -0.1; shinL = -0.6;
    armR = 0.6; armL = -0.4;
  }
  if (p.airborne && !p.sliding) { thighR = 0.6; thighL = 0.2; shinR = -0.9; shinL = -0.5; }
  if (p.sitting) {
    pelvisY = 0.55;
    thighR = 1.5; thighL = 1.5; shinR = -1.5; shinL = -1.5;
    lean = -0.1;
    armR = 0.45; armL = 0.45; foreR = 1.0; foreL = 1.0;
  }
  if (p.holding) { armR = 0.9; foreR = 0.9; }
  if (p.action === 'aim') {
    const w = Math.min(1, p.actionT / Math.max(0.05, p.windup));
    armR = 0.9 + (-2.6 - 0.9) * w;
    foreR = 0.9 + 0.5 * w;
    armL = 1.3 * w; foreL = 0.2;
    lean += 0.15 * w;
  }
  if (st.throwT > 0) {
    const t = 1 - st.throwT / 0.25;
    armR = -2.6 + 4.2 * Math.min(1, t * 2);
    foreR = 0.2;
    lean -= 0.3 * Math.sin(t * Math.PI);
  }
  let inward = 0;
  let handR: HandPose = p.holding ? 'grip' : 'relaxed';
  let handL: HandPose = 'relaxed';
  if (p.action === 'catch') { armR = 1.45; armL = 1.45; foreR = 0.35; foreL = 0.35; inward = 0.2; handR = 'open'; handL = 'open'; }
  if (p.action === 'block') { armR = 1.25; armL = 1.25; foreR = 0.35; foreL = 0.35; inward = 0.42; handR = 'grip'; handL = 'grip'; }
  if (p.action === 'aim') handL = 'open';
  if (p.action === 'pickup') { lean = -0.9; armR = 1.0; foreR = 0.2; }

  out.pelvisY = pelvisY;
  out.rot.torso = [0, 0, lean];
  out.rot.head = [0, 0, p.pitch * 0.7 - lean];
  out.rot.thighR = [0, 0, thighR]; out.rot.thighL = [0, 0, thighL];
  out.rot.shinR = [0, 0, shinR]; out.rot.shinL = [0, 0, shinL];
  out.rot.upperArmR = [0, inward, armR]; out.rot.upperArmL = [0, -inward, armL];
  out.rot.foreArmR = [0, 0, foreR]; out.rot.foreArmL = [0, 0, foreL];
  out.hands = { R: handR, L: handL };
  return out;
}
