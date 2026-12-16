/**
 * computePose: the player's state to a pose. Pure: no three.js, no DOM,
 * no Math.random, no clock.
 *
 * Legs: foot positions first (src/anim/gait.ts), joint angles solved from
 * them, so planted feet stay planted whatever the body does above. The hips
 * turn toward the travel direction while the chest keeps facing the aim.
 * Body: leans with speed and into acceleration, with a deeper tuck at the
 * launch of a sprint. Arms counter the legs.
 * Changing state (land, catch, dive...) never snaps: the pose difference at
 * the change fades out over BLEND_S.
 */
import { ankleHeight, clamp01, footPath, lowestPoint, mix, smooth01, solveLeg, stride } from './gait';
import type { AnimInput, AnimState, Euler3, HandPose, Pose } from './pose';
import { THROW_ANIM_S, restPose } from './pose';
import { BODY, PART_NAMES } from './skeleton';

const BLEND_S = 0.16;
const TAU = 2 * Math.PI;
/** Furthest the hips turn away from the aim; the legs cover the rest by stepping across. */
const MAX_HIP_TURN = 1.0;
/** Throwing arm at full wind-up: hand above the head. */
const COCKED = -2.65;

/** Frame-rate independent easing toward a target (rate per second). */
const ease = (a: number, b: number, rate: number, dt: number): number => b + (a - b) * Math.exp(-rate * dt);
const clamp = (v: number, lim: number): number => Math.max(-lim, Math.min(lim, v));
const wrap = (a: number): number => a - TAU * Math.round(a / TAU);

/** A foot target: model space x forward, z right, ankle height y, and its pitch to the floor. */
interface Foot { x: number; z: number; y: number; pitch: number }

export function computePose(st: AnimState, p: AnimInput): Pose {
  const out = restPose();
  const dt = p.dt;
  st.time += dt;
  st.throwT = Math.max(0, st.throwT - dt);
  st.catchT = Math.max(0, st.catchT - dt);

  const speed = p.sitting ? 0 : p.speed;
  const run = clamp01(speed / 5);
  const moving = smooth01(speed / 1.2); // 0 standing .. 1 stepping
  const gait = stride(speed, p.crouching);
  st.walkPhase += (speed * dt / gait.length) * TAU;

  // ---- Momentum -----------------------------------------------------------
  const vF = speed * p.forward, vS = speed * p.strafe;
  st.lagF = ease(st.lagF, vF, 5, dt);
  st.lagS = ease(st.lagS, vS, 5, dt);
  const accF = clamp((vF - st.lagF) / 5, 1);
  const accS = clamp((vS - st.lagS) / 5, 1);
  const wantSprint = p.sprinting && speed > 0.5 ? 1 : 0;
  // The launch: crouched and driving at first, rising over about half a second.
  st.tuck = wantSprint ? ease(st.tuck, 1 - st.sprint, 9, dt) : ease(st.tuck, 0, 9, dt);
  st.sprint = ease(st.sprint, wantSprint, 3.5, dt);

  // ---- Which way the hips face ----------------------------------------------
  const travel = Math.atan2(p.strafe, p.forward);
  if (Math.abs(travel) > 1.9) st.backward = true;
  else if (Math.abs(travel) < 1.75) st.backward = false;
  const legHeading = st.backward ? wrap(travel + Math.PI) : travel;
  st.hipTurn = ease(st.hipTurn, clamp(legHeading, MAX_HIP_TURN) * moving, 12, dt);
  const sideways = Math.abs(p.strafe) * moving;

  // ---- Body targets ---------------------------------------------------------
  st.crouch = ease(st.crouch, p.crouching ? 1 : 0, 12, dt);
  const breath = Math.sin(st.time * 2.1) * (1 - moving);
  const sway = Math.sin(st.time * 0.9) * (1 - moving);
  let lean = st.backward ? 0.02 * run : -0.2 * run * (1 - 0.5 * sideways);
  lean -= 0.34 * st.sprint + 0.42 * st.tuck + 0.16 * accF;
  lean -= 0.1 * (1 - moving); // ready stance
  if (p.crouching) lean -= 0.25;
  let bank = 0.1 * p.strafe * run + 0.16 * accS; // + leans right
  let pelvisY = mix(0.895, 0.885, run) - 0.1 * st.tuck - 0.27 * st.crouch + 0.006 * breath;
  let pelvisX = 0;
  const pelvisZ = 0.018 * sway;

  // ---- Feet -----------------------------------------------------------------
  const cyc = st.walkPhase / TAU;
  const drive = clamp01(mix(0.12, 0.75, run) + 0.25 * st.sprint) * (st.backward ? 0.45 : 1) * (1 - 0.45 * sideways) * (1 - 0.6 * st.crouch);
  const heading = st.hipTurn;
  const width = mix(0.2, mix(0.1, 0.13, sideways), moving) + 0.06 * st.crouch;
  const foot = (side: 1 | -1): Foot => {
    const f = footPath(cyc + (side === 1 ? 0 : 0.5), gait.length, gait.duty, drive);
    const along = f.along * moving;
    // Standing: a staggered ready stance, left foot forward.
    const stagger = -side * 0.11 * (1 - moving);
    return {
      x: -Math.sin(heading) * side * width + Math.cos(travel) * along + stagger,
      z: Math.cos(heading) * side * width + Math.sin(travel) * along,
      y: mix(ankleHeight(0), f.y, moving),
      pitch: f.pitch * moving,
    };
  };
  let R = foot(1);
  let L = foot(-1);
  // Lowest with a foot loaded, highest between contacts.
  pelvisY -= Math.cos(2 * TAU * (cyc - gait.duty * 0.5)) * mix(0.02, 0.045, run) * moving;

  // ---- Arms -------------------------------------------------------------------
  // +1 with the right leg forward, so the right arm is back.
  const legR = Math.cos(TAU * cyc + 0.35);
  const pump = mix(0.7 * run, 1.05, st.sprint) * (1 - 0.45 * sideways) * (st.backward ? 0.6 : 1);
  const armMid = mix(0.1, -0.12, run);
  let armR = armMid - legR * pump;
  let armL = armMid + legR * pump;
  const bend = mix(0.55, 1.35, run) + 0.25 * st.sprint;
  let foreR = bend - legR * 0.3 * run;
  let foreL = bend + legR * 0.3 * run;
  // Elbows away from the ribs (right arm out is x < 0).
  let outR = -(mix(0.24, 0.3, run) - 0.06 * st.sprint);
  let outL = -outR;
  let chestYaw = -legR * (0.14 * run + 0.14 * st.sprint); // right shoulder goes back with the right leg forward
  let hipSwing = legR * (0.1 * run + 0.1 * st.sprint);
  const hipRoll = Math.sin(TAU * cyc) * 0.05 * run;
  chestYaw -= st.hipTurn * 0.2; // the chest follows the hips a little
  let twist = 0; // extra chest roll
  let handR: HandPose = p.holding ? 'grip' : 'relaxed';
  let handL: HandPose = 'relaxed';

  // Running with a ball: tucked against the ribs, the free arm still pumps.
  if (p.holding && p.action === 'none' && st.throwT <= 0) {
    armR = 0.45 - legR * 0.2 * run;
    foreR = 1.25;
    outR = -0.2;
  }

  // ---- Body states --------------------------------------------------------------
  let mode = p.crouching ? 'crouch' : 'move';
  if (p.sliding) {
    mode = 'slide';
    pelvisY = 0.34; pelvisX = -0.1;
    lean = 0.55; bank = -0.12;
    L = { x: 0.68, z: -0.16, y: 0.1, pitch: 0.35 };
    R = { x: 0.3, z: 0.26, y: ankleHeight(-0.5), pitch: -0.5 };
    armR = -0.9; foreR = 0.25; outR = -0.5;
    armL = 0.9; foreL = 0.6; outL = 0.45;
    chestYaw = -0.25; hipSwing = 0;
  } else if (p.airborne) {
    mode = 'air';
    pelvisY = 0.97;
    R = { x: 0.26, z: 0.15, y: 0.46, pitch: -0.25 };
    L = { x: -0.3, z: -0.14, y: 0.3, pitch: -0.8 };
    armR = -0.5; foreR = 0.9; outR = -0.75;
    armL = 0.9; foreL = 0.8; outL = 0.75;
    chestYaw = 0.15; hipSwing = 0.15;
  }

  // Sidestep dash: a wide push off the far leg, body thrown to the side.
  if (p.dashT >= 0 && p.dashSide !== 0) {
    mode = 'dash';
    const d = smooth01(1 - p.dashT / 0.35);
    const s = p.dashSide;
    const lead: Foot = { x: 0.06, z: s * 0.42, y: 0.1 + 0.08 * d, pitch: 0.1 };
    const push: Foot = { x: -0.06, z: -s * 0.56, y: ankleHeight(-0.6), pitch: -0.6 };
    const [toR, toL] = s === 1 ? [lead, push] : [push, lead];
    R = mixFoot(R, toR, d); L = mixFoot(L, toL, d);
    pelvisY = mix(pelvisY, 0.76, d);
    bank = mix(bank, s * 0.45, d);
    lean = mix(lean, -0.3, d);
    outR = mix(outR, s === 1 ? -0.5 : -1.1, d);
    outL = mix(outL, s === 1 ? 1.1 : 0.5, d);
    armR = mix(armR, 0.3, d); armL = mix(armL, 0.3, d);
    st.hipTurn = ease(st.hipTurn, 0, 20, dt);
  }

  // ---- Actions: the upper body, plus a set of the feet when standing still --------
  const still = 1 - moving;
  if (p.action !== 'none') mode += `:${p.action}`;
  if (p.action === 'catch' || p.action === 'block') {
    const w = smooth01(p.actionT / 0.12);
    const isCatch = p.action === 'catch';
    armR = mix(armR, isCatch ? 1.45 : 1.3, w); armL = mix(armL, isCatch ? 1.45 : 1.3, w);
    foreR = mix(foreR, isCatch ? 0.35 : 0.45, w); foreL = mix(foreL, isCatch ? 0.35 : 0.45, w);
    outR = mix(outR, isCatch ? -0.15 : 0.12, w); outL = mix(outL, isCatch ? 0.15 : -0.12, w);
    handR = handL = isCatch ? 'open' : 'grip';
    chestYaw *= 1 - w;
    pelvisY -= 0.1 * w;
    lean = mix(lean, isCatch ? -0.2 : 0.02, w * 0.8);
    R = { ...R, z: R.z + 0.08 * w * still }; L = { ...L, z: L.z - 0.08 * w * still };
  }
  if (st.catchT > 0) {
    // Caught: pull it into the chest and absorb it.
    const dip = Math.sin((1 - st.catchT / 0.3) * Math.PI);
    pelvisY -= 0.08 * dip;
    armR = mix(armR, 1.0, dip); armL = mix(armL, 1.0, dip);
    foreR = mix(foreR, 1.5, dip); foreL = mix(foreL, 1.5, dip);
    lean -= 0.15 * dip;
  }
  if (p.action === 'aim') {
    const w = smooth01(p.actionT / Math.max(0.05, p.windup));
    const heavy = p.windup > 0.5;
    armR = mix(armR, COCKED, w); foreR = mix(foreR, 1.25, w); outR = mix(outR, -0.35, w);
    armL = mix(armL, 1.45, w); foreL = mix(foreL, 0.2, w); outL = mix(outL, 0.1, w);
    handL = 'open'; handR = 'grip';
    chestYaw = mix(chestYaw, -0.6, w);
    lean = mix(lean, 0.2 + (heavy ? 0.12 : 0), w);
    pelvisY -= 0.05 * w;
    pelvisX -= 0.08 * w * still;
    L = { ...L, x: L.x + 0.22 * w * still }; R = { ...R, x: R.x - 0.16 * w * still };
  }
  if (st.throwT > 0) {
    mode = 'throw';
    const t = 1 - st.throwT / THROW_ANIM_S; // 0 at release, 1 at idle
    const whip = 0.18, holdEnd = 0.6;
    const front = 1.2 - TAU; // the arm arrives in front by going over the top
    let step: number;
    if (t < whip) {
      const w = t / whip;
      chestYaw = mix(-0.6, 0.7, w);
      lean = mix(0.2, -0.5, w);
      armR = mix(COCKED, front, w);
      foreR = mix(1.6, 0.1, clamp01((-Math.PI - armR) / 0.6)); // the elbow leads, the forearm snaps
      outR = -0.35;
      step = w;
    } else {
      // Across the body, weight on the front leg, then back into the stride.
      const f = smooth01((t - whip) / 0.24);
      const g = smooth01((t - holdEnd) / (1 - holdEnd));
      armR = mix(mix(front, 0.35 - TAU, f), armR - TAU, g);
      foreR = mix(mix(0.1, 0.6, f), foreR, g);
      outR = mix(mix(-0.35, 0.5, f), outR, g);
      chestYaw = mix(mix(0.7, 0.45, f), chestYaw, g);
      lean = mix(-0.5, lean, g);
      step = 1 - g;
    }
    armL = mix(armL, -0.5, step); foreL = mix(foreL, 1.1, step); outL = mix(outL, 0.4, step);
    handR = 'relaxed';
    pelvisX += 0.12 * step * still;
    pelvisY -= 0.06 * step * still;
    const heelUp = -0.7 * step * still;
    L = { ...L, x: L.x + 0.26 * step * still };
    R = { ...R, x: R.x - 0.16 * step * still, y: R.y + (ankleHeight(heelUp) - ankleHeight(0)) * still, pitch: R.pitch + heelUp };
  }
  if (p.action === 'pickup') {
    // A scoop: one hand down, and on the run the legs keep going.
    const w = Math.sin(clamp01(p.actionT / 0.3) * Math.PI);
    pelvisY = mix(pelvisY, 0.56, w);
    lean = mix(lean, -1.0, w);
    armR = mix(armR, 1.45, w); foreR = mix(foreR, 0.15, w); outR = mix(outR, -0.05, w);
    armL = mix(armL, -0.7, w); foreL = mix(foreL, 0.6, w); outL = mix(outL, 0.5, w);
    twist = 0.15 * w;
    handR = 'grip';
  }

  // ---- Assemble -------------------------------------------------------------------
  // The whole body leans from the ankles, not only the waist.
  const hipPitch = lean * (lean < 0 ? 0.4 : 0.3);
  const pelvisRot: Euler3 = [bank * 0.5 + hipRoll, hipSwing - st.hipTurn, hipPitch];
  const hipZ = BODY[p.body].thighR.pivot[2], hipY = BODY[p.body].thighR.pivot[1];
  for (const side of ['R', 'L'] as const) {
    const f = side === 'R' ? R : L;
    const leg = solveLeg([pelvisX, pelvisY, pelvisZ], pelvisRot, [0, hipY, side === 'R' ? hipZ : -hipZ], [f.x, f.y, f.z]);
    out.rot[`thigh${side}`] = leg.thigh;
    out.rot[`shin${side}`] = [0, 0, leg.shin];
    out.rot[`foot${side}`] = [0, 0, clamp(f.pitch - hipPitch - leg.thigh[2] - leg.shin, 0.95)];
  }
  out.pelvisX = pelvisX; out.pelvisY = pelvisY; out.pelvisZ = pelvisZ;
  out.rot.pelvis = pelvisRot;
  // The chest turns back toward the aim from wherever the hips point.
  const chestTurn = chestYaw - pelvisRot[1];
  out.rot.torso = [bank * 0.5 - hipRoll + twist, chestTurn, lean - hipPitch];
  // Eyes stay on the aim; the launch tuck drops the chin.
  out.rot.head = [-bank * 0.7, -chestYaw, p.pitch * 0.7 - lean * (0.85 - 0.35 * st.tuck)];
  out.rot.upperArmR = [outR, 0, armR]; out.rot.upperArmL = [outL, 0, armL];
  out.rot.foreArmR = [0, 0, foreR]; out.rot.foreArmL = [0, 0, foreL];
  out.hands = { R: handR, L: handL };

  if (p.sitting) {
    mode = 'sit';
    seat(out, p.pitch, breath);
  }
  if (p.diveT >= 0) {
    mode = 'dive';
    dive(out, p.diveT, p.diveDir);
  }
  blend(st, out, mode, dt);
  // Diving, or blending between states: whatever touches the floor carries the body over it.
  if (p.diveT >= 0 || (st.offsetT > 0 && !p.sitting)) out.pelvisY += Math.max(0, -lowestPoint(out, p.body));
  return out;
}

function mixFoot(a: Foot, b: Foot, t: number): Foot {
  return { x: mix(a.x, b.x, t), z: mix(a.z, b.z, t), y: mix(a.y, b.y, t), pitch: mix(a.pitch, b.pitch, t) };
}

/** Knocked out, on the bench: knees apart, forearms on the thighs. */
function seat(out: Pose, pitch: number, breath: number): void {
  out.pelvisX = out.pelvisZ = 0;
  out.pelvisY = 0.55;
  const r = out.rot;
  r.pelvis = [0, 0, 0];
  r.torso = [0, 0, -0.22 + 0.015 * breath];
  r.head = [0, 0, pitch * 0.7 + 0.15];
  r.thighR = [-0.18, 0, 1.5]; r.thighL = [0.18, 0, 1.5];
  r.shinR = r.shinL = [0, 0, -1.5];
  r.footR = r.footL = [0, 0, 0];
  r.upperArmR = [-0.15, 0, 0.5]; r.upperArmL = [0.15, 0, 0.5];
  r.foreArmR = r.foreArmL = [0, 0, 1.0];
  out.hands = { R: 'relaxed', L: 'relaxed' };
}

/**
 * The tumble dodge, keyed on progress: push off, stretched flight, hands and
 * shoulder down, a tucked roll, and up into whatever the legs do next.
 * Columns: t, pitch of the whole body (- is head first), pelvis height, waist,
 * head, upper arm, forearm, right thigh, left thigh, right shin, left shin.
 */
const DIVE: readonly (readonly number[])[] = [
  [0.00, -0.45, 0.80, -0.40, 0.50, 0.6, 1.2, 1.1, 0.1, -1.3, -0.7],
  [0.14, -1.10, 0.78, 0.00, 0.75, 2.5, 0.4, 0.1, -0.35, -0.3, -0.15],
  [0.30, -1.50, 0.64, 0.10, 0.55, 2.9, 0.15, -0.2, -0.3, -0.35, -0.2],
  [0.42, -2.05, 0.58, -0.95, -1.10, 1.7, 2.1, 0.9, 0.6, -1.3, -1.1],
  [0.54, -3.15, 0.40, -0.95, -0.90, 1.2, 1.8, 1.9, 1.7, -2.1, -2.0],
  [0.68, -4.50, 0.26, -0.90, -0.70, 1.0, 1.6, 2.1, 2.0, -2.2, -2.2],
  [0.82, -6.00, 0.38, -0.65, -0.10, 0.9, 1.2, 2.0, 1.3, -2.1, -2.0],
  [1.00, -6.70, 0.72, -0.30, 0.50, 0.5, 1.2, 1.3, 0.1, -1.5, -0.9],
];

function dive(out: Pose, t: number, dir: number): void {
  let i = 0;
  while (i < DIVE.length - 2 && t > DIVE[i + 1]![0]!) i++;
  const a = DIVE[i]!, b = DIVE[i + 1]!;
  const u = clamp01((t - a[0]!) / (b[0]! - a[0]!));
  const prev = DIVE[Math.max(0, i - 1)]!, next = DIVE[Math.min(DIVE.length - 1, i + 2)]!;
  // Hermite, so the roll turns at a steady rate instead of pulsing at the keys.
  const key = (c: number): number => {
    const h = b[0]! - a[0]!;
    const ma = i === 0 ? (b[c]! - a[c]!) / h : (b[c]! - prev[c]!) / (b[0]! - prev[0]!);
    const mb = next === b ? (b[c]! - a[c]!) / h : (next[c]! - a[c]!) / (next[0]! - a[0]!);
    const u2 = u * u, u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * a[c]! + (u3 - 2 * u2 + u) * h * ma + (3 * u2 - 2 * u3) * b[c]! + (u3 - u2) * h * mb;
  };
  const r = out.rot;
  out.pelvisX = out.pelvisZ = 0;
  out.pelvisY = key(2);
  // Coming up, the body already turns back toward the aim.
  r.pelvis = [0, -wrap(dir) * (1 - 0.5 * smooth01((t - 0.8) / 0.2)), key(1)];
  r.torso = [0, 0, key(3)];
  r.head = [0, 0, key(4)];
  r.upperArmR = [-0.22, 0, key(5)]; r.upperArmL = [0.22, 0, key(5)];
  r.foreArmR = r.foreArmL = [0, 0, key(6)];
  r.thighR = [-0.1, 0, key(7)]; r.thighL = [0.1, 0, key(8)];
  r.shinR = [0, 0, key(9)]; r.shinL = [0, 0, key(10)];
  r.footR = r.footL = [0, 0, -0.7 * smooth01(t / 0.2) * (1 - smooth01((t - 0.35) / 0.2))];
  out.hands.L = 'open';
}

function flat(pose: Pose): number[] {
  const v = [pose.pelvisX, pose.pelvisY, pose.pelvisZ];
  for (const n of PART_NAMES) v.push(...pose.rot[n]);
  return v;
}

/** On a change of state, keep the difference to the last drawn pose and fade it out. */
function blend(st: AnimState, out: Pose, mode: string, dt: number): void {
  const now = flat(out);
  if (st.mode !== mode) {
    if (st.last.length > 0) {
      st.offset = now.map((v, i) => (i < 3 ? st.last[i]! - v : wrap(st.last[i]! - v)));
      st.offsetT = BLEND_S;
    }
    st.mode = mode;
  }
  if (st.offsetT > 0) {
    const w = smooth01(st.offsetT / BLEND_S);
    for (let i = 0; i < now.length; i++) now[i]! += st.offset[i]! * w;
    out.pelvisX = now[0]!; out.pelvisY = now[1]!; out.pelvisZ = now[2]!;
    PART_NAMES.forEach((n, k) => { out.rot[n] = [now[3 + 3 * k]!, now[4 + 3 * k]!, now[5 + 3 * k]!]; });
    st.offsetT = Math.max(0, st.offsetT - dt);
  }
  st.last = now;
}
