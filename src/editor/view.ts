/**
 * The editor's three.js view: the arena as the game draws it, markers for
 * spawns, ball starts and signs, picking, the move arrows, the resize knobs
 * and drawing. It changes nothing itself: every result goes out by callback.
 */
import * as THREE from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { buildGym, createRenderer } from '../render/scene';
import { buildSigns } from '../render/signs';
import type { MapDoc } from '../sim/map';
import type { Box } from '../sim/arena';
import { EditorCamera } from './camera';
import { extentOf, extentOfAll, itemsOf, resizeFace, type Axis, type ItemKind, type Offset, type Ref } from './doc';

const SPAWN_COLORS = [0x2a6fd0, 0xc83030, 0x3aa05a];
const HANDLE_SIZE = 0.018;

/** A press on a surface: where, and which way that surface faces. */
export interface Surface { point: THREE.Vector3; normal: THREE.Vector3 }
export type Mode = 'move' | 'resize';

export class EditorView {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.1, 500);
  readonly renderer: THREE.WebGLRenderer;
  readonly fly: EditorCamera;
  private controls: TransformControls;
  private world = new THREE.Group();
  private pickables: THREE.Object3D[] = [];
  private solids: THREE.Object3D[] = [];
  private map: MapDoc | null = null;
  private selection: Ref[] = [];
  /** The arrows hold this; the selection's outlines ride on it. */
  private proxy = new THREE.Group();
  private proxyStart = new THREE.Vector3();
  private faces = new THREE.Group();
  private preview = new THREE.Group();
  private ray = new THREE.Raycaster();
  private press: { start: Surface; now: THREE.Vector3 } | null = null;
  private pull: { axis: Axis; side: 1 | -1; from: number; origin: THREE.Vector3; dir: THREE.Vector3; box: Box; now: Box } | null = null;
  private last = performance.now();
  /** True while a place or draw tool is armed: presses draw instead of selecting. */
  drawing = false;
  mode: Mode = 'move';
  grid = 0.25;

  onPick: (ref: Ref | null, add: boolean) => void = () => {};
  onMoveEnd: (d: Offset) => void = () => {};
  onResize: (box: Box, done: boolean) => void = () => {};
  /** A draw in progress, or finished when `done`. `to` is level with the press. */
  onDraw: (from: Surface, to: THREE.Vector3, done: boolean, keep: boolean) => void = () => {};

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = createRenderer(canvas, 'low');
    this.fly = new EditorCamera(this.camera, canvas, (x, y) => this.surfaceAt(x, y)?.point ?? null);
    this.controls = new TransformControls(this.camera, canvas);
    this.controls.setMode('translate');
    this.controls.setSize(0.7);
    this.controls.addEventListener('dragging-changed', (e) => this.onArrows((e as unknown as { value: boolean }).value));
    for (const axis of ['x', 'y', 'z'] as const) {
      for (const side of [1, -1] as const) {
        const knob = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: { x: 0xff5050, y: 0x60e060, z: 0x5090ff }[axis], depthTest: false }));
        knob.renderOrder = 10;
        knob.userData = { axis, side };
        this.faces.add(knob);
      }
    }
    this.scene.add(this.world, this.proxy, this.faces, this.preview, this.controls.getHelper());
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    window.addEventListener('pointermove', (e) => this.moved(e));
    window.addEventListener('pointerup', (e) => this.up(e));
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
    this.animate();
  }

  private resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  /** Looks at the things in `refs`, or at the whole ground. */
  frame(refs: readonly Ref[]) {
    if (!this.map) return;
    const e = extentOfAll(this.map, refs);
    const b = this.map.bounds;
    const min = e ? e.min : { x: b.minX, y: 0, z: b.minZ }, max = e ? e.max : { x: b.maxX, y: 0, z: b.maxZ };
    const mid = new THREE.Vector3((min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2);
    const size = Math.max(3, Math.hypot(max.x - min.x, max.y - min.y, max.z - min.z));
    const dir = e ? this.camera.getWorldDirection(new THREE.Vector3()) : new THREE.Vector3(0, -0.8, -0.75).normalize();
    this.camera.position.copy(mid).addScaledVector(dir, -size * (e ? 1.6 : 0.85));
    this.camera.lookAt(mid);
  }

  // Rays
  private ndc(e: PointerEvent): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1];
  }

  private aim(x: number, y: number) {
    this.camera.updateMatrixWorld();
    this.ray.setFromCamera(new THREE.Vector2(x, y), this.camera);
  }

  private surfaceAt(x: number, y: number): Surface | null {
    this.aim(x, y);
    const hit = this.ray.intersectObjects(this.solids, false)[0];
    return hit ? { point: hit.point, normal: hit.face!.normal.clone().transformDirection(hit.object.matrixWorld) } : null;
  }

  /** Where the cursor meets the level plane at `height`. */
  private planeAt(x: number, y: number, height: number): THREE.Vector3 | null {
    this.aim(x, y);
    return this.ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -height), new THREE.Vector3());
  }

  /** How far along a line the cursor is: the line's nearest point to the cursor's ray (from dart's view.ts). */
  private along(x: number, y: number, origin: THREE.Vector3, dir: THREE.Vector3): number {
    this.aim(x, y);
    const w = origin.clone().sub(this.ray.ray.origin);
    const b = dir.dot(this.ray.ray.direction);
    const denom = 1 - b * b;
    return denom < 1e-6 ? 0 : (b * this.ray.ray.direction.dot(w) - dir.dot(w)) / denom;
  }

  // The pointer
  private down(e: PointerEvent) {
    if (e.button !== 0 || e.altKey || this.controls.dragging) return;
    const [x, y] = this.ndc(e);
    if (this.drawing) {
      const s = this.surfaceAt(x, y);
      if (s) { this.press = { start: s, now: s.point.clone() }; this.onDraw(s, s.point, false, false); }
      return;
    }
    if (this.faces.visible) {
      this.aim(x, y);
      const hit = this.ray.intersectObjects(this.faces.children, false)[0];
      const box = this.map?.boxes[this.selection[0]?.index ?? -1];
      if (hit && box) {
        const { axis, side } = hit.object.userData as { axis: Axis; side: 1 | -1 };
        const dir = new THREE.Vector3();
        dir[axis] = side;
        const origin = hit.object.position.clone();
        this.pull = { axis, side, origin, dir, from: this.along(x, y, origin, dir), box, now: box };
        return;
      }
    } else if (this.controls.axis) return;
    this.aim(x, y);
    let o: THREE.Object3D | null = this.ray.intersectObjects(this.pickables, true)[0]?.object ?? null;
    while (o && !o.userData.kind) o = o.parent;
    this.onPick(o ? { kind: o.userData.kind as ItemKind, index: o.userData.index as number } : null, e.shiftKey);
  }

  private moved(e: PointerEvent) {
    const [x, y] = this.ndc(e);
    if (this.press) {
      const p = this.planeAt(x, y, this.press.start.point.y);
      if (p) { this.press.now = p; this.onDraw(this.press.start, p, false, false); }
    } else if (this.pull) {
      const d = this.pull;
      d.now = resizeFace(d.box, d.axis, d.side, this.along(x, y, d.origin, d.dir) - d.from, this.grid);
      this.placeFaces(d.now);
      this.showPreview([d.now]);
      this.onResize(d.now, false);
    }
  }

  private up(e: PointerEvent) {
    if (e.button !== 0) return;
    if (this.press) {
      const { start, now } = this.press;
      this.press = null;
      this.onDraw(start, now, true, e.shiftKey);
    } else if (this.pull) {
      const { now } = this.pull;
      this.pull = null;
      this.showPreview([]);
      this.onResize(now, true);
    }
  }

  /** Drops a draw or a pull that is under way. Returns false when there was none. */
  cancel(): boolean {
    const had = !!this.press || !!this.pull;
    this.press = this.pull = null;
    this.showPreview([]);
    if (had) this.setSelected(this.selection);
    return had;
  }

  private onArrows(dragging: boolean) {
    if (dragging) { this.proxyStart.copy(this.proxy.position); return; }
    const d = this.proxy.position.clone().sub(this.proxyStart);
    this.proxy.position.copy(this.proxyStart);
    this.onMoveEnd({ x: d.x, y: d.y, z: d.z });
  }

  // Drawing the map
  rebuild(map: MapDoc) {
    this.map = map;
    dispose(this.world);
    this.pickables = [];
    this.solids = [];
    // buildGym fills a scene; its children then move into the group that is cleared each time.
    const built = new THREE.Scene();
    buildGym(built, map, 'low');
    this.scene.background = built.background;
    this.world.add(...built.children, buildSigns(map));

    const unseen = () => new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
    const g = map.bounds;
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(g.maxX - g.minX, g.maxZ - g.minZ), unseen());
    ground.rotation.x = -Math.PI / 2;
    ground.position.set((g.minX + g.maxX) / 2, 0, (g.minZ + g.maxZ) / 2);
    this.solids.push(ground);
    for (const kind of ['box', 'flag', 'sign'] as const) {
      itemsOf(map, kind).forEach((_, index) => {
        const proxy = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), unseen());
        fit(proxy, extentOf(map, { kind, index })!);
        proxy.userData = { kind, index };
        this.pickables.push(proxy);
        if (kind === 'box') this.solids.push(proxy);
      });
    }
    map.spawns.forEach((s, index) => this.marker('spawn', index, s.x, s.y ?? 0, s.z, spawnMarker(SPAWN_COLORS[s.team]!, s.yaw)));
    (map.ballSpawns ?? []).forEach((p, index) => this.marker('ball', index, p.x, p.y ?? 0, p.z, ballMarker()));
    this.world.add(ground, ...this.pickables);
    this.world.updateMatrixWorld(true);
  }

  private marker(kind: ItemKind, index: number, x: number, y: number, z: number, g: THREE.Group) {
    g.position.set(x, y, z);
    g.userData = { kind, index };
    this.pickables.push(g);
  }

  setSelected(refs: readonly Ref[]) {
    this.selection = [...refs];
    this.controls.detach();
    dispose(this.proxy);
    this.faces.visible = false;
    const e = this.map && extentOfAll(this.map, refs);
    if (!this.map || !e) return;
    this.proxy.position.set((e.min.x + e.max.x) / 2, (e.min.y + e.max.y) / 2, (e.min.z + e.max.z) / 2);
    for (const ref of refs) {
      const x = extentOf(this.map, ref);
      if (!x) continue;
      const line = outline(x, 0xffdd33);
      line.position.sub(this.proxy.position);
      this.proxy.add(line);
    }
    const only = refs.length === 1 && refs[0]!.kind === 'box' ? this.map.boxes[refs[0]!.index] : undefined;
    if (this.mode === 'resize' && only) {
      this.faces.visible = true;
      this.placeFaces(only);
    } else {
      this.controls.setTranslationSnap(this.grid || null);
      this.controls.attach(this.proxy);
    }
  }

  private placeFaces(b: Box) {
    for (const knob of this.faces.children) {
      const { axis, side } = knob.userData as { axis: Axis; side: 1 | -1 };
      knob.position.set((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2);
      knob.position[axis] = side === 1 ? b.max[axis] : b.min[axis];
    }
  }

  showPreview(boxes: readonly { min: Offset; max: Offset }[]) {
    dispose(this.preview);
    for (const b of boxes) this.preview.add(outline(b, 0xffffff));
  }

  private animate = () => {
    requestAnimationFrame(this.animate);
    const now = performance.now();
    this.fly.update(Math.min(0.1, (now - this.last) / 1000));
    this.last = now;
    for (const knob of this.faces.children) knob.scale.setScalar(Math.max(0.05, knob.position.distanceTo(this.camera.position) * HANDLE_SIZE));
    this.renderer.render(this.scene, this.camera);
  };
}

function fit(mesh: THREE.Object3D, e: { min: Offset; max: Offset }) {
  mesh.scale.set(e.max.x - e.min.x, e.max.y - e.min.y, e.max.z - e.min.z);
  mesh.position.set((e.min.x + e.max.x) / 2, (e.min.y + e.max.y) / 2, (e.min.z + e.max.z) / 2);
}

function outline(e: { min: Offset; max: Offset }, color: number): THREE.LineSegments {
  const line = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ color, depthTest: false }));
  line.renderOrder = 9;
  fit(line, e);
  return line;
}

function spawnMarker(color: number, yaw: number): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 1.15, 4, 12), new THREE.MeshLambertMaterial({ color }));
  body.position.y = 0.86;
  const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.7, 12), new THREE.MeshLambertMaterial({ color: 0xffdd33 }));
  arrow.position.set(0.65, 1.2, 0);
  arrow.rotation.z = -Math.PI / 2;
  g.add(body, arrow);
  g.rotation.y = yaw;
  return g;
}

function ballMarker(): THREE.Group {
  const g = new THREE.Group();
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.2, 16, 12), new THREE.MeshLambertMaterial({ color: 0xff9a2e }));
  ball.position.y = 0.22;
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.04, 6, 24), new THREE.MeshLambertMaterial({ color: 0xff9a2e }));
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.04;
  g.add(ball, ring);
  return g;
}

/** Empties a group and frees what it drew with, pictures included. */
function dispose(group: THREE.Object3D) {
  for (const c of [...group.children]) {
    group.remove(c);
    c.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      for (const mat of [m.material ?? []].flat()) { (mat as THREE.MeshBasicMaterial).map?.dispose(); mat.dispose(); }
    });
  }
}
