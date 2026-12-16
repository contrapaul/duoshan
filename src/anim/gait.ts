/**
 * Where the feet go. Pure: no three.js, no DOM.
 *
 * A foot is planted while it carries weight: it moves backward under the body
 * at exactly the travel speed, so it never skates. Then it swings through:
 * heel up behind, knee drive, reach, contact. `solveLeg` turns a foot position
 * into hip and knee angles, so every gait, stance and landing uses one path.
 */
import type { Euler3, Pose } from './pose';
import { partSpecs, type BodyType, type PartName } from './skeleton';

export const THIGH_L = 0.44;
export const SHIN_L = 0.43;
/** Ankle pivot height when the sole is flat on the floor. */
export const ANKLE_H = 0.06;
const TOE = 0.18; // ankle to toe
const HEEL = 0.06; // ankle to heel
/** The last stretch before a straight leg, over which the knee eases out (metres). */
const SOFT = 0.05;

export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
export const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
export const smooth01 = (v: number): number => { const t = clamp01(v); return t * t * (3 - 2 * t); };

/** Metres covered by one full cycle (two steps), and the share of it each foot is planted. */
export function stride(speed: number, crouch: boolean): { length: number; duty: number } {
  const length = (0.9 + 0.48 * Math.min(speed, 7.5)) * (crouch ? 0.65 : 1);
  return { length, duty: mix(0.62, 0.23, smooth01((speed - 0.8) / 6)) };
}

/** Ankle height that keeps the sole's lowest edge on the floor at this foot pitch (+ = toes up). */
export function ankleHeight(pitch: number): number {
  return ANKLE_H * Math.cos(pitch) + Math.abs(Math.sin(pitch)) * (pitch < 0 ? TOE : HEEL);
}

export interface FootPath {
  /** Along the travel direction, from under the hip (metres). */
  along: number;
  /** Ankle height (metres). */
  y: number;
  /** Foot pitch to the floor (+ = toes up). */
  pitch: number;
  planted: boolean;
}

/** Catmull-Rom through evenly spaced keys. */
function spline(keys: readonly number[], t: number): number {
  const n = keys.length - 1;
  const i = Math.min(n - 1, Math.floor(t * n));
  const u = t * n - i;
  const b = keys[i]!, c = keys[i + 1]!;
  const a = keys[i - 1] ?? 2 * b - c, d = keys[i + 2] ?? 2 * c - b;
  return 0.5 * (2 * b + (c - a) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (3 * b - a - 3 * c + d) * u * u * u);
}

/** The foot at `phase` (0..1, 0 = contact). `drive` 0..1: 0 a low shuffle, 1 a full sprint knee lift. */
export function footPath(phase: number, length: number, duty: number, drive: number): FootPath {
  const ph = phase - Math.floor(phase);
  const reach = length * duty;
  const front = reach * 0.42;
  const back = front - reach;
  const toeOff = mix(-0.35, -0.95, drive);
  if (ph < duty) {
    const t = ph / duty;
    // Land almost flat, roll onto the toes over the second half.
    const pitch = t < 0.15 ? 0.12 * (1 - t / 0.15) : toeOff * smooth01((t - 0.45) / 0.55);
    return { along: front - reach * t, y: ankleHeight(pitch), pitch, planted: true };
  }
  const t = (ph - duty) / (1 - duty);
  const lift = mix(0.1, 1, drive);
  const along = spline([back, back * 0.85, mix(back, front, 0.55), front * 1.15, front * 1.4, front], t);
  const y = spline([ankleHeight(toeOff), 0.06 + 0.46 * lift, 0.06 + 0.45 * lift, 0.06 + 0.36 * lift, 0.06 + 0.14 * lift, ankleHeight(0.12)], t);
  const pitch = spline([toeOff, toeOff * 1.35, toeOff * 0.7, -0.1, 0.2, 0.12], t);
  return { along, y: Math.max(ANKLE_H, y), pitch, planted: false };
}

type V3 = [number, number, number];

/** Rotation matrix rows of a three.js 'XYZ' Euler. */
function rows([x, y, z]: Euler3): [V3, V3, V3] {
  const a = Math.cos(x), b = Math.sin(x), c = Math.cos(y), d = Math.sin(y), e = Math.cos(z), f = Math.sin(z);
  return [
    [c * e, -c * f, d],
    [a * f + b * e * d, a * e - b * f * d, -b * c],
    [b * f - a * e * d, b * e + a * f * d, a * c],
  ];
}

/**
 * Hip and knee angles that put the ankle at `foot` (model space), for a hip at
 * `hip` in the pelvis's own space. The knee always bends forward. Out of reach,
 * the leg points at the target, nearly straight.
 */
export function solveLeg(pelvisPos: V3, pelvisRot: Euler3, hip: V3, foot: V3): { thigh: Euler3; shin: number } {
  const m = rows(pelvisRot);
  const d: V3 = [foot[0] - pelvisPos[0], foot[1] - pelvisPos[1], foot[2] - pelvisPos[2]];
  // Into pelvis space (transpose of a rotation is its inverse), then from the hip.
  const l = [0, 1, 2].map((i) => m[0][i]! * d[0] + m[1][i]! * d[1] + m[2][i]! * d[2] - hip[i]!) as V3;
  const down = Math.hypot(l[1], l[2]);
  const x = Math.atan2(-l[2], -l[1]);
  // Ease into full extension: a leg that locks straight in one frame reads as a pop at the knee.
  const far = Math.hypot(l[0], down), soft = THIGH_L + SHIN_L - SOFT;
  const D = Math.max(0.2, far < soft ? far : soft + SOFT * 0.95 * (1 - Math.exp(-(far - soft) / SOFT)));
  const aim = Math.atan2(l[0], down);
  const atHip = Math.acos((THIGH_L ** 2 + D * D - SHIN_L ** 2) / (2 * THIGH_L * D));
  const atKnee = Math.acos((THIGH_L ** 2 + SHIN_L ** 2 - D * D) / (2 * THIGH_L * SHIN_L));
  return { thigh: [x, 0, aim + atHip], shin: atKnee - Math.PI };
}

/** Height of the lowest corner of the posed body: below 0, something is through the floor. */
export function lowestPoint(pose: Pose, body: BodyType): number {
  const world = {} as Record<PartName, { m: [V3, V3, V3]; y: number }>;
  let low = Infinity;
  for (const s of partSpecs(body)) {
    const r = rows(pose.rot[s.name]);
    const up = s.parent ? world[s.parent] : undefined;
    const m = up ? up.m.map((row) => [0, 1, 2].map((j) => row[0]! * r[0][j]! + row[1]! * r[1][j]! + row[2]! * r[2][j]!)) as [V3, V3, V3] : r;
    const dotY = (a: [V3, V3, V3], v: V3): number => a[1][0] * v[0] + a[1][1] * v[1] + a[1][2] * v[2];
    const y = up ? up.y + dotY(up.m, s.pivot) : pose.pelvisY;
    world[s.name] = { m, y };
    const half = (Math.abs(m[1][0]) * s.size[0] + Math.abs(m[1][1]) * s.size[1] + Math.abs(m[1][2]) * s.size[2]) / 2;
    low = Math.min(low, y + dotY(m, s.offset) - half);
  }
  return low;
}
