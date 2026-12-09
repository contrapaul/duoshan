/**
 * Teardown-style blocky characters (PROJECT_PLAN.md §11.2): one shared skeleton
 * of rigid box parts, each on a pivot at its joint, so posing is cheap and the
 * same parts become Rapier ragdoll bodies.
 *
 * Model space: feet at the origin, facing +x, right side at +z (matches the sim's
 * yaw convention; group.rotation.y = yaw).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { computePose } from '../anim/clips';
import { newAnimState, type AnimState, type HandPose, type Pose } from '../anim/pose';
import { partSpecs, type BodyType, type ColorKey, type PartName, type PartSpec } from '../anim/skeleton';

export type { PartName } from '../anim/skeleton';
export type { HandPose } from '../anim/pose';

/** Default-build specs, kept for code that has no character at hand. */
export const PART_SPECS: readonly PartSpec[] = partSpecs('masc');

const SKIN_TONES = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xffdbac, 0x5c3a21];
const JERSEYS = [0xf2f2f2, 0x2f3b52, 0x3d8c40, 0xe0b000, 0x7a3fa0, 0x1f7a8c, 0xd35400, 0x8e8e8e];

/** Pixel-noise texture so flat boxes read as voxel material. */
let voxelTex: THREE.Texture | undefined;
function voxelTexture(): THREE.Texture {
  if (voxelTex) return voxelTex;
  const c = document.createElement('canvas');
  c.width = c.height = 16;
  const g = c.getContext('2d')!;
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const v = 225 + Math.floor(Math.random() * 30);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(x, y, 1, 1);
    }
  }
  voxelTex = new THREE.CanvasTexture(c);
  voxelTex.magFilter = THREE.NearestFilter;
  voxelTex.minFilter = THREE.NearestFilter;
  voxelTex.colorSpace = THREE.SRGBColorSpace;
  return voxelTex;
}

const boxGeo = new Map<string, THREE.BoxGeometry>();
function geo(size: [number, number, number]): THREE.BoxGeometry {
  const k = size.join(',');
  let g = boxGeo.get(k);
  if (!g) {
    g = new THREE.BoxGeometry(...size);
    // Fingers and thumbs share the skin material, which uses vertex colors.
    setVertexColor(g, [1, 1, 1]);
    boxGeo.set(k, g);
  }
  return g;
}

/** Cosmetic child boxes added to a part mesh (kept within 2 cm of the part box). `rgb` is a vertex-color tint. */
function partChildBoxes(spec: PartSpec, body: BodyType): { size: [number, number, number]; pos: [number, number, number]; rgb?: [number, number, number] }[] {
  const [w, h, d] = spec.size;
  const children: { size: [number, number, number]; pos: [number, number, number]; rgb?: [number, number, number] }[] = [];
  if (spec.name === 'torso') {
    if (body === 'fem') {
      children.push({ size: [0.23, 0.24, 0.36], pos: [0, 0.1, 0] }); // chest
      children.push({ size: [0.21, 0.24, 0.29], pos: [0, -0.09, 0] }); // waist taper
    } else {
      children.push({ size: [0.25, 0.22, 0.43], pos: [0, 0.11, 0] }); // chest block
      children.push({ size: [0.24, 0.2, 0.38], pos: [0, -0.1, 0] }); // slight V: waist
    }
  } else if (spec.name === 'head') {
    children.push({ size: [0.035, 0.035, 0.035], pos: [w / 2, -0.02, 0] }); // nose
    const neck = body === 'fem' ? 0.085 : 0.11;
    children.push({ size: [neck, 0.07, neck], pos: [0, -h / 2 + 0.025, 0] }); // neck
    if (body === 'masc') {
      children.push({ size: [0.1, 0.05, 0.27], pos: [w / 2 - 0.07, -h / 2 + 0.05, 0] }); // squarer jaw
    }
    for (const z of [-0.05, 0.05]) {
      children.push({ size: [0.03, 0.045, 0.035], pos: [w / 2 + 0.002, 0.02, z], rgb: [0.12, 0.12, 0.12] }); // eye
      children.push({ size: [0.01, 0.01, 0.01], pos: [w / 2 + 0.012, 0.034, z], rgb: [1.7, 1.7, 1.7] }); // highlight
      children.push({ size: [0.006, 0.012, 0.045], pos: [w / 2 + 0.004, 0.055, z], rgb: [0.45, 0.45, 0.45] }); // brow
    }
  } else if (spec.name === 'pelvis') {
    children.push({ size: [w + 0.02, 0.15, d], pos: [0, -0.03, 0] }); // hips
  } else if (spec.name === 'thighR' || spec.name === 'thighL') {
    children.push({ size: [w + 0.01, 0.02, d + 0.01], pos: [0, -h / 2 + 0.01, 0], rgb: [1.5, 1.5, 1.5] }); // hem
  } else if (spec.name === 'handR' || spec.name === 'handL') {
    children.push({ size: [w * 0.9, 0.04, d + 0.008], pos: [0, h / 2 - 0.008, 0] }); // knuckles
  } else if (spec.name === 'footR' || spec.name === 'footL') {
    children.push({ size: [w, 0.028, d], pos: [0, -h / 2 + 0.012, 0], rgb: [0.14, 0.14, 0.16] }); // sole strip
  }
  return children;
}

/** Merge the part box with cosmetic child boxes into one geometry (one draw call). Skin, shorts and feet carry vertex colors. */
export function partGeometry(spec: PartSpec, body: BodyType): THREE.BufferGeometry {
  const colored = spec.color === 'skin' || spec.color === 'shorts' || spec.name === 'footR' || spec.name === 'footL';
  const geoms: THREE.BufferGeometry[] = [new THREE.BoxGeometry(...spec.size)];
  setVertexColor(geoms[0]!, [1, 1, 1]);
  for (const c of partChildBoxes(spec, body)) {
    const g = new THREE.BoxGeometry(...c.size);
    g.translate(...c.pos);
    setVertexColor(g, c.rgb ?? [1, 1, 1]);
    geoms.push(g);
  }
  const merged = mergeGeometries(geoms)!;
  for (const g of geoms) g.dispose();
  void colored;
  return merged;
}

/** Vertex colors on a geometry (white default, tinted or dark/bright accents). */
function setVertexColor(g: THREE.BufferGeometry, rgb: [number, number, number]): void {
  const pos = g.getAttribute('position')!;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    colors[i * 3] = rgb[0];
    colors[i * 3 + 1] = rgb[1];
    colors[i * 3 + 2] = rgb[2];
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

/** Rough triangle count per character of one build (outline redraws the same geometry). */
export function triangleEstimate(body: BodyType): number {
  let tris = 0;
  for (const spec of partSpecs(body)) {
    const g = partGeometry(spec, body);
    tris += (g.index ? g.index.count : (g.getAttribute('position')?.count ?? 0)) / 3 * 2; // mesh + outline
    g.dispose();
  }
  tris += 2 * (4 * 12); // per hand: finger + thumb, each with outline (12 tris per box)
  return tris;
}

/** Pure headless estimate: parts + outlines + hand fingers, per character. */
export function drawCallEstimate(): number {
  return 15 + 15 + 2 * (2 + 2); // parts, outlines, two hands (mesh+outline)
}

export interface Character {
  root: THREE.Group;
  pivots: Record<PartName, THREE.Group>;
  meshes: Record<PartName, THREE.Mesh>;
  outlines: THREE.Mesh[];
  /** Original local transforms of the part meshes (restored after a ragdoll). */
  restore: Map<THREE.Mesh, { parent: THREE.Object3D; pos: THREE.Vector3; quat: THREE.Quaternion }>;
  /** Finger and thumb hinges on each palm (children of the hand meshes, so ragdolls carry them). */
  fingers: { R: THREE.Group; L: THREE.Group };
  thumbs: { R: THREE.Group; L: THREE.Group };
  colors: { skin: number; jersey: number };
  body: BodyType;
  /** This character's part specs (proportions differ by body type). */
  specs: readonly PartSpec[];
  anim: AnimState;
  walkPhase: number;
  throwAnim: number;
  catchFlash: number;
}

const CURL: Record<HandPose, number> = { open: 0, grip: 1.35, relaxed: 0.55 };

/**
 * Voxel fingers + thumb on a hanging palm (PROJECT_PLAN.md §11.2). The palm faces
 * the body (−z for the right hand); fingers hinge at the palm's lower edge and
 * curl toward the palm; the thumb sits on the palm's front edge.
 */
function addFingers(palm: THREE.Mesh, side: 1 | -1, skin: THREE.Material, outlineMat: THREE.Material, outlines: THREE.Mesh[]):
  { fingers: THREE.Group; thumb: THREE.Group } {
  const fingers = new THREE.Group();
  fingers.position.set(0, -0.05, 0);
  palm.add(fingers);
  const f = new THREE.Mesh(geo([0.095, 0.085, 0.04]), skin);
  f.position.set(0, -0.045, 0);
  f.castShadow = true;
  fingers.add(f);
  const thumb = new THREE.Group();
  thumb.position.set(0.045, 0.01, -side * 0.005);
  palm.add(thumb);
  const t = new THREE.Mesh(geo([0.035, 0.075, 0.035]), skin);
  t.position.set(0, -0.035, 0);
  t.castShadow = true;
  thumb.add(t);
  for (const m of [f, t]) {
    const o = new THREE.Mesh(m.geometry, outlineMat);
    o.scale.setScalar(1.15);
    m.add(o);
    outlines.push(o);
  }
  return { fingers, thumb };
}

function poseHand(c: Character, side: 'R' | 'L', hp: HandPose): void {
  const s = side === 'R' ? 1 : -1;
  // Curl toward the palm (−z for the right hand, +z for the left).
  c.fingers[side].rotation.x = s * CURL[hp];
  c.thumbs[side].rotation.z = hp === 'open' ? 0.7 : hp === 'grip' ? -0.2 : 0.2;
  c.thumbs[side].rotation.x = hp === 'grip' ? s * 0.8 : 0;
}

export function createCharacter(seed: number, outlineColor: number, body?: BodyType): Character {
  const rand = (n: number) => Math.abs(Math.sin(seed * 9301 + n * 49297)) % 1;
  // Until players pick a build (cosmetics, Phase 6), it follows the seed.
  body ??= rand(4) < 0.5 ? 'fem' : 'masc';
  const SPECS = partSpecs(body);
  const colors: Record<ColorKey, number> = {
    skin: SKIN_TONES[Math.floor(rand(1) * SKIN_TONES.length)]!,
    jersey: JERSEYS[Math.floor(rand(2) * JERSEYS.length)]!,
    shorts: rand(3) < 0.5 ? 0x222222 : 0x1b2a4a,
    shoe: 0xeeeeee,
  };
  const mats = new Map<ColorKey, THREE.MeshLambertMaterial>();
  const mat = (k: ColorKey) => {
    let m = mats.get(k);
    // Every part merges child boxes with vertex colors (skin, shorts, jersey, feet).
    if (!m) mats.set(k, (m = new THREE.MeshLambertMaterial({ color: colors[k], map: voxelTexture(), vertexColors: true })));
    return m;
  };
  const outlineMat = new THREE.MeshBasicMaterial({ color: outlineColor, side: THREE.BackSide });

  const root = new THREE.Group();
  const pivots = {} as Record<PartName, THREE.Group>;
  const meshes = {} as Record<PartName, THREE.Mesh>;
  const outlines: THREE.Mesh[] = [];
  const restore: Character['restore'] = new Map();
  for (const s of SPECS) {
    const pivot = new THREE.Group();
    pivot.position.set(...s.pivot);
    (s.parent ? pivots[s.parent] : root).add(pivot);
    const partGeo = partGeometry(s, body);
    const mesh = new THREE.Mesh(partGeo, mat(s.color));
    mesh.position.set(...s.offset);
    mesh.castShadow = true;
    pivot.add(mesh);
    const outline = new THREE.Mesh(partGeo, outlineMat);
    outline.scale.setScalar(1.12);
    mesh.add(outline);
    outlines.push(outline);
    pivots[s.name] = pivot;
    meshes[s.name] = mesh;
    restore.set(mesh, { parent: pivot, pos: mesh.position.clone(), quat: mesh.quaternion.clone() });
  }
  const handR = addFingers(meshes.handR, 1, mat('skin'), outlineMat, outlines);
  const handL = addFingers(meshes.handL, -1, mat('skin'), outlineMat, outlines);
  return {
    root, pivots, meshes, outlines, restore,
    fingers: { R: handR.fingers, L: handL.fingers }, thumbs: { R: handR.thumb, L: handL.thumb },
    colors: { skin: colors.skin, jersey: colors.jersey },
    body, specs: SPECS, anim: newAnimState(),
    walkPhase: 0, throwAnim: 0, catchFlash: 0,
  };
}

export function setOutline(c: Character, color: number | null): void {
  for (const o of c.outlines) {
    o.visible = color !== null;
    if (color !== null) (o.material as THREE.MeshBasicMaterial).color.setHex(color);
  }
}

export interface PoseInput {
  speed: number;
  dt: number;
  pitch: number;
  crouching: boolean;
  sliding: boolean;
  airborne: boolean;
  holding: boolean;
  action: 'none' | 'pickup' | 'aim' | 'catch' | 'block';
  actionT: number;
  windup: number;
  /** Seated in the bleachers (knocked out, spectating). */
  sitting?: boolean;
  /** Sprinting: lean forward and drop the hips a little. */
  sprinting?: boolean;
}

/** Copy a pose onto the character's pivots (src/anim/pose.ts has the conventions). */
export function applyPose(c: Character, pose: Pose): void {
  const P = c.pivots;
  const base = c.specs[0]!.pivot;
  P.pelvis.position.set(base[0] + pose.pelvisX, pose.pelvisY, base[2] + pose.pelvisZ);
  for (const s of c.specs) {
    const r = pose.rot[s.name];
    P[s.name].rotation.set(r[0], r[1], r[2], 'XYZ');
  }
  poseHand(c, 'R', pose.hands.R);
  poseHand(c, 'L', pose.hands.L);
}

/** Pose the character from the view's per-frame input (computePose in src/anim/clips.ts does the work). */
export function pose(c: Character, p: PoseInput): void {
  c.anim.throwT = c.throwAnim;
  const out = computePose(c.anim, {
    body: c.body, dt: p.dt, speed: p.speed, forward: 1, strafe: 0, pitch: p.pitch,
    crouching: p.crouching, sliding: p.sliding, sprinting: !!p.sprinting, airborne: p.airborne,
    dashT: -1, dashSide: 0, diveT: -1, diveDir: 0, holding: p.holding, action: p.action, actionT: p.actionT,
    windup: p.windup, sitting: !!p.sitting,
  });
  c.throwAnim = c.anim.throwT;
  c.walkPhase = c.anim.walkPhase;
  applyPose(c, out);
}

// ---------------------------------------------------------------------------
// First-person arms (PROJECT_PLAN.md §4.6): forearms + hands drawn in front of
// the camera in every action pose, so you can see yourself catch and block.

interface FpArm { group: THREE.Group; fingers: THREE.Group; thumb: THREE.Group }

export interface FpArms {
  root: THREE.Group;
  R: FpArm;
  L: FpArm;
  /** Ball held in the first-person view. */
  ball: THREE.Mesh;
}

/** One arm, wrist at the origin, fingers pointing −z, palm facing −y, forearm running back along +z. */
function buildFpArm(side: 1 | -1, skin: THREE.Material, jersey: THREE.Material): FpArm {
  const group = new THREE.Group();
  const fore = new THREE.Mesh(geo([0.075, 0.075, 0.34]), skin);
  fore.position.set(0, 0, 0.17);
  const cuff = new THREE.Mesh(geo([0.095, 0.095, 0.1]), jersey);
  cuff.position.set(0, 0, 0.36);
  const palm = new THREE.Mesh(geo([0.095, 0.04, 0.1]), skin);
  palm.position.set(0, 0, -0.05);
  // Four separate fingers so the hand reads as a hand up close.
  const fingers = new THREE.Group();
  fingers.position.set(0, 0, -0.1);
  for (let i = 0; i < 4; i++) {
    const f = new THREE.Mesh(geo([0.019, 0.03, i === 0 || i === 3 ? 0.07 : 0.085]), skin);
    f.position.set(-0.036 + i * 0.024, 0, i === 0 || i === 3 ? -0.035 : -0.0425);
    fingers.add(f);
  }
  const thumb = new THREE.Group();
  thumb.position.set(-side * 0.05, -0.01, -0.03);
  const t = new THREE.Mesh(geo([0.035, 0.035, 0.07]), skin);
  t.position.set(0, 0, -0.035);
  thumb.add(t);
  group.add(fore, cuff, palm, fingers, thumb);
  return { group, fingers, thumb };
}

export function createFpArms(colors: { skin: number; jersey: number }): FpArms {
  const skin = new THREE.MeshLambertMaterial({ color: colors.skin, map: voxelTexture() });
  const jersey = new THREE.MeshLambertMaterial({ color: colors.jersey, map: voxelTexture() });
  const root = new THREE.Group();
  const R = buildFpArm(1, skin, jersey);
  const L = buildFpArm(-1, skin, jersey);
  root.add(R.group, L.group);
  const ball = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.MeshLambertMaterial({ color: 0xffffff }));
  root.add(ball);
  return { root, R, L, ball };
}

interface ArmPose { pos: [number, number, number]; rot: [number, number, number]; curl: number }

/** Right-arm keyframes in camera space; the left arm mirrors x, rot.y and rot.z. */
const FP_POSES: Record<string, { R: ArmPose; L: ArmPose }> = {
  idle: {
    R: { pos: [0.3, -0.4, -0.4], rot: [-0.3, 0.15, -0.9], curl: 0.6 },
    L: { pos: [0.3, -0.4, -0.4], rot: [-0.3, 0.15, -0.9], curl: 0.6 },
  },
  // Hand grips the ball from the right, so both stay visible.
  carry: {
    R: { pos: [0.44, -0.4, -0.6], rot: [0.2, 0.15, -Math.PI / 2], curl: 0.9 },
    L: { pos: [0.3, -0.42, -0.4], rot: [-0.3, 0.15, -0.9], curl: 0.6 },
  },
  // Palms toward the ball, fingers up and slightly splayed: the unmistakable catch pose.
  catch: {
    R: { pos: [0.16, -0.2, -0.46], rot: [0.85, 0.25, 0.25], curl: 0.02 },
    L: { pos: [0.16, -0.2, -0.46], rot: [0.85, 0.25, 0.25], curl: 0.02 },
  },
  block: {
    R: { pos: [0.2, -0.26, -0.5], rot: [0.25, 0, -Math.PI / 2], curl: 0.8 },
    L: { pos: [0.2, -0.26, -0.5], rot: [0.25, 0, -Math.PI / 2], curl: 0.8 },
  },
  aim: {
    R: { pos: [0.5, 0.02, 0.12], rot: [0.6, 0.3, -Math.PI / 2], curl: 0.9 },
    L: { pos: [0.2, -0.2, -0.5], rot: [0.5, 0.2, 0.2], curl: 0 },
  },
  throw: {
    R: { pos: [0.08, -0.34, -0.62], rot: [-0.35, 0.25, -1.0], curl: 0.3 },
    L: { pos: [0.3, -0.42, -0.4], rot: [-0.3, 0.15, -0.9], curl: 0.6 },
  },
};

const tmpQ = new THREE.Quaternion();
const tmpE = new THREE.Euler();

export interface FpPoseInput {
  pose: 'idle' | 'carry' | 'catch' | 'block' | 'aim' | 'throw';
  /** Wind-up progress 0..1 while aiming (blends carry → drawn back). */
  aim: number;
  ballRadius: number;
  ballColor: number;
  showBall: boolean;
  bob: number;
  dt: number;
}

export function poseFpArms(a: FpArms, p: FpPoseInput): void {
  const k = 1 - Math.exp(-22 * p.dt);
  for (const side of ['R', 'L'] as const) {
    const s = side === 'R' ? 1 : -1;
    let target = FP_POSES[p.pose]![side];
    if (p.pose === 'aim' && side === 'R') {
      const from = FP_POSES.carry!.R;
      const to = FP_POSES.aim!.R;
      target = {
        pos: from.pos.map((v, i) => v + (to.pos[i]! - v) * p.aim) as [number, number, number],
        rot: from.rot.map((v, i) => v + (to.rot[i]! - v) * p.aim) as [number, number, number],
        curl: to.curl,
      };
    }
    const arm = a[side];
    arm.group.position.lerp(new THREE.Vector3(s * target.pos[0], target.pos[1] + p.bob, target.pos[2]), k);
    tmpQ.setFromEuler(tmpE.set(target.rot[0], s * target.rot[1], s * target.rot[2]));
    arm.group.quaternion.slerp(tmpQ, k);
    // Curl toward the palm (−y).
    arm.fingers.rotation.x += (-target.curl - arm.fingers.rotation.x) * k;
    arm.thumb.rotation.y += (s * (target.curl > 0.5 ? 0.3 : -0.5) - arm.thumb.rotation.y) * k;
  }
  // The ball: in the right palm while carrying or winding up, held out in both hands in block stance.
  const ball = a.ball;
  ball.visible = p.showBall;
  if (!p.showBall) return;
  ball.scale.setScalar(p.ballRadius);
  (ball.material as THREE.MeshLambertMaterial).color.setHex(p.ballColor);
  if (p.pose === 'block') {
    ball.position.set(0, -0.26, -0.5);
  } else {
    // Against the palm (hand-local −y is the palm side).
    const local = new THREE.Vector3(0, -(0.02 + p.ballRadius), -0.05);
    a.R.group.updateMatrix();
    ball.position.copy(local.applyMatrix4(a.R.group.matrix));
  }
}
