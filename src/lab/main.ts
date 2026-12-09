/**
 * Motion Lab (dev only): one character on an empty floor, driven by
 * `window.lab`, rendered frame by frame into contact sheets. This is how the
 * swarm (and the lead) judge animations, models and ragdoll hits without the
 * game around them. Time is stepped by hand, never by requestAnimationFrame,
 * so a headless or hidden page gives the same frames.
 */
import * as THREE from 'three';
import { computePose } from '../anim/clips';
import { newAnimState, type AnimInput } from '../anim/pose';
import type { BodyType, PartName } from '../anim/skeleton';
import { applyPose, createCharacter, type Character } from '../render/character';
import type { BallHit } from '../render/impact';
import type { RagdollWorld } from '../render/ragdoll';
import type { ArenaDef } from '../sim/arena';
import type { BallType } from '../sim/tuning';
import { BALLS, PLAYER } from '../sim/tuning';
import { THROW_ANIM_S } from '../anim/pose';

const CELL = 320;
const DT = 1 / 60;

export type View = 'side' | 'front' | 'three';

export interface ClipSpec {
  body?: BodyType;
  /** Fields of AnimInput to set; the rest are a standing idle. `actionT` advances with time when set. */
  input?: Partial<AnimInput>;
  /** Seconds before the first frame (warm-up), then one frame every `every` seconds. */
  warmup?: number;
  every?: number;
  frames?: number;
  cols?: number;
  view?: View;
  /** Set AnimState.throwT at the start (THROW_ANIM_S plays a throw follow-through). */
  throwT?: number;
  /** Seconds into the clip when the ball leaves the hand: action ends, holding ends, throwT starts (wind-up into release). */
  releaseAt?: number;
  label?: string;
}

export interface ShotSpec {
  body?: BodyType;
  ball?: BallType;
  /** Body part the ball is aimed at. */
  part?: PartName;
  /** Ball speed (m/s); default is the type's quick-throw speed. */
  speed?: number;
  /** Ball comes from this side: 'front' (+x), 'side' (+z), 'back' (-x). */
  from?: 'front' | 'side' | 'back';
  /** Pose the player is in when hit. */
  input?: Partial<AnimInput>;
  frames?: number;
  /** Physics steps (1/60 s) between frames. */
  every?: number;
  cols?: number;
  view?: View;
  seed?: number;
  label?: string;
}

const IDLE: AnimInput = {
  body: 'masc', dt: DT, speed: 0, forward: 1, strafe: 0, pitch: 0, crouching: false, sliding: false,
  sprinting: false, airborne: false, dashT: -1, dashSide: 0, diveT: -1, diveDir: 0, holding: false, action: 'none', actionT: 0,
  windup: 0.5, sitting: false,
};

const canvas = document.getElementById('view') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(CELL, CELL, false);
renderer.shadowMap.enabled = true;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xdfe3e8);
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a6a4a, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(4, 8, 3);
sun.castShadow = true;
scene.add(sun);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshLambertMaterial({ color: 0xc8a878 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);
// A 1 m grid so distances read on the sheet.
const grid = new THREE.GridHelper(20, 20, 0x8a7050, 0x8a7050);
grid.position.y = 0.002;
scene.add(grid);
const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 100);

const EMPTY: ArenaDef = { id: 'lab', name: 'Lab', court: { halfLength: 10, halfWidth: 10 }, bounds: { minX: -20, maxX: 20, minZ: -20, maxZ: 20, height: 20 }, boxes: [] };
let ragdolls: RagdollWorld | undefined;
async function world(): Promise<RagdollWorld> {
  if (!ragdolls) {
    const { RagdollWorld } = await import('../render/ragdoll');
    ragdolls = await RagdollWorld.create(scene, EMPTY);
  }
  return ragdolls;
}

function aim(view: View, focus: THREE.Vector3, wide: boolean): void {
  const d = wide ? 6.0 : 3.4;
  if (view === 'side') camera.position.set(focus.x, focus.y + 0.3, focus.z + d);
  else if (view === 'front') camera.position.set(focus.x + d, focus.y + 0.3, focus.z);
  else camera.position.set(focus.x + d * 0.7, focus.y + 1.2, focus.z + d * 0.7);
  camera.lookAt(focus);
}

/** Lay frames out on one sheet, each with a small label. */
function sheet(frames: HTMLCanvasElement[], labels: string[], cols: number, title: string): string {
  cols = Math.max(1, Math.min(cols, frames.length));
  const rows = Math.ceil(frames.length / cols);
  const out = document.createElement('canvas');
  out.width = cols * CELL;
  out.height = rows * CELL + 28;
  const g = out.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, out.width, out.height);
  g.fillStyle = '#111';
  g.font = 'bold 16px system-ui, sans-serif';
  g.fillText(title, 8, 20);
  frames.forEach((f, i) => {
    const x = (i % cols) * CELL, y = 28 + Math.floor(i / cols) * CELL;
    g.drawImage(f, x, y);
    g.strokeStyle = '#999';
    g.strokeRect(x + 0.5, y + 0.5, CELL - 1, CELL - 1);
    g.fillStyle = 'rgba(0,0,0,0.65)';
    g.fillRect(x, y, 86, 20);
    g.fillStyle = '#fff';
    g.font = '13px system-ui, sans-serif';
    g.fillText(labels[i]!, x + 5, y + 15);
  });
  const url = out.toDataURL('image/png');
  (document.getElementById('sheet') as HTMLImageElement).src = url;
  return url;
}

function grab(): HTMLCanvasElement {
  renderer.render(scene, camera);
  const c = document.createElement('canvas');
  c.width = c.height = CELL;
  c.getContext('2d')!.drawImage(canvas, 0, 0);
  return c;
}

let current: Character | undefined;
function freshCharacter(body: BodyType): Character {
  if (current) scene.remove(current.root);
  const c = createCharacter(7, 0x3a7bd5, body);
  scene.add(c.root);
  current = c;
  return c;
}

/** A contact sheet of a pose over time. */
function clipSheet(spec: ClipSpec): string {
  const body = spec.body ?? 'masc';
  const c = freshCharacter(body);
  const st = newAnimState();
  st.throwT = spec.throwT ?? 0;
  const input: AnimInput = { ...IDLE, ...spec.input, body, dt: DT };
  const every = spec.every ?? 0.1;
  const frames: HTMLCanvasElement[] = [];
  const labels: string[] = [];
  let t = 0;
  let released = false;
  const step = () => {
    if (spec.releaseAt !== undefined && !released && t >= spec.releaseAt) {
      released = true;
      input.action = 'none';
      input.holding = false;
      st.throwT = THROW_ANIM_S;
    }
    computeAndApply(c, st, input);
    if (spec.input?.actionT !== undefined) input.actionT += DT;
    if (spec.input?.dashT !== undefined) input.dashT = input.dashT + DT < 0.35 ? input.dashT + DT : -1;
    if (spec.input?.diveT !== undefined) input.diveT = input.diveT >= 0 && input.diveT < 1 ? input.diveT + DT / PLAYER.diveTime : -1;
    t += DT;
  };
  for (let w = 0; w < (spec.warmup ?? 0) / DT; w++) step();
  for (let f = 0; f < (spec.frames ?? 12); f++) {
    aim(spec.view ?? 'side', new THREE.Vector3(0, 0.9, 0), false);
    frames.push(grab());
    labels.push(`t=${t.toFixed(2)}s`);
    for (let k = 0; k < Math.round(every / DT); k++) step();
  }
  return sheet(frames, labels, spec.cols ?? 6, spec.label ?? `clip ${body} ${JSON.stringify(spec.input ?? {})}`);
}

function computeAndApply(c: Character, st: ReturnType<typeof newAnimState>, input: AnimInput): void {
  // Moving clips walk on the spot so the camera stays put.
  applyPose(c, computePose(st, input));
}

/** A contact sheet of a ball knocking a player out: approach, contact, ragdoll. */
async function shotSheet(spec: ShotSpec): Promise<string> {
  const body = spec.body ?? 'masc';
  const ballType = spec.ball ?? 'standard';
  const rw = await world();
  for (const r of [...rw.active]) rw.remove(r);
  const c = freshCharacter(body);
  const st = newAnimState();
  const input: AnimInput = { ...IDLE, ...spec.input, body, dt: DT };
  for (let i = 0; i < 30; i++) computeAndApply(c, st, input);
  c.root.updateMatrixWorld(true);
  const target = c.meshes[spec.part ?? 'torso'].getWorldPosition(new THREE.Vector3());
  const speed = spec.speed ?? BALLS[ballType].speedQuick;
  const from = spec.from ?? 'front';
  const dir = from === 'front' ? new THREE.Vector3(-1, 0, 0) : from === 'back' ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, -1);
  const r = BALLS[ballType].radius;
  const ball = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), new THREE.MeshLambertMaterial({ color: ballType === 'heavy' ? 0x5a3a8a : ballType === 'speed' ? 0xffa000 : ballType === 'bounce' ? 0x9be000 : 0xd03030 }));
  scene.add(ball);
  const view = spec.view ?? 'side';
  const frames: HTMLCanvasElement[] = [];
  const labels: string[] = [];
  const total = spec.frames ?? 18;
  const every = spec.every ?? 4;
  // Approach: the ball covers its last 0.5 m in a few frames before contact.
  for (let i = 3; i >= 1; i--) {
    ball.position.copy(target).addScaledVector(dir, -(r + 0.12 * i * speed / 12));
    aim(view, new THREE.Vector3(-0.6, 0.8, 0), true);
    frames.push(grab());
    labels.push(`-${i} frame`);
  }
  const hit: BallHit = { ball: ballType, vel: { x: dir.x * speed, y: 0, z: dir.z * speed }, point: { x: target.x, y: target.y, z: target.z } };
  const rag = rw.spawnHit(c, new THREE.Vector3(), hit, spec.seed ?? 1);
  // The ball rebounds weakly off the body.
  const bv = dir.clone().multiplyScalar(-speed * 0.25).setY(2);
  let t = 0;
  while (frames.length < total) {
    aim(view, new THREE.Vector3(-0.6, 0.8, 0), true);
    frames.push(grab());
    labels.push(`+${t.toFixed(2)}s`);
    for (let k = 0; k < every; k++) {
      rw.step(DT);
      bv.y -= 9.81 * DT;
      ball.position.addScaledVector(bv, DT);
      if (ball.position.y < r) { ball.position.y = r; bv.y = Math.abs(bv.y) * 0.5; }
      t += DT;
    }
  }
  scene.remove(ball);
  void rag;
  return sheet(frames, labels, spec.cols ?? 6, spec.label ?? `hit ${ballType} on ${spec.part ?? 'torso'} from ${from}, ${body}, ${speed} m/s`);
}

declare global {
  interface Window { lab: { ready: boolean; clipSheet: typeof clipSheet; shotSheet: typeof shotSheet } }
}
window.lab = { ready: true, clipSheet, shotSheet };
