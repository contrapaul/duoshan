/**
 * The editor's three.js view: fly camera, raycast picking, spawn markers,
 * sign planes and a translate-only transform handle. Rebuilds after every change.
 */
import * as THREE from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { buildGym, createRenderer, type Quality } from '../render/scene';
import { buildSigns } from '../render/signs';
import type { MapDoc } from '../sim/map';
import type { SpawnPoint } from '../sim/arena';

export type Picked =
  | { kind: 'box'; index: number }
  | { kind: 'spawn'; index: number }
  | { kind: 'sign'; id: string }
  | null;

const TEAM_COLORS = [0x2a4d8f, 0xb03030];

export class EditorView {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly controls: TransformControls;
  private canvas: HTMLCanvasElement;
  private pickables: THREE.Object3D[] = [];
  private spawnMarkers: THREE.Group[] = [];
  private signMeshes: THREE.Mesh[] = [];
  private keys = new Set<string>();
  private look = { yaw: Math.PI * 0.75, pitch: 0.55 };
  private panning = false;
  private lastLook = { x: 0, y: 0 };
  private raf = 0;
  private quality: Quality = 'low';
  private currentMap: MapDoc | null = null;
  private selectedWire: THREE.Group | null = null;
  private selectedKind: 'box' | 'spawn' | 'sign' | null = null;
  private selectedRef: number | string | null = null;
  private dragStart: THREE.Vector3 | null = null;

  onPick: (picked: Picked) => void = () => {};
  onMoveEnd: (kind: 'box' | 'spawn' | 'sign', ref: number | string, delta: THREE.Vector3) => void = () => {};

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = createRenderer(canvas, this.quality);
    this.camera = new THREE.PerspectiveCamera(60, 1, 0.1, 500);
    this.resetCamera();
    this.controls = new TransformControls(this.camera, canvas);
    this.controls.setMode('translate');
    this.controls.setTranslationSnap(0.25);
    this.controls.addEventListener('dragging-changed', (e) => this.onDrag(e as unknown as { value: boolean }));
    this.scene.add(this.controls.getHelper());
    canvas.addEventListener('pointerdown', (e) => this.onDown(e));
    window.addEventListener('pointermove', (e) => this.onMove(e));
    window.addEventListener('pointerup', () => { this.panning = false; });
    window.addEventListener('keydown', (e) => this.keys.add(e.code));
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('wheel', (e) => this.zoom(e), { passive: false });
    window.addEventListener('resize', () => this.resize());
    this.resize();
    this.animate();
  }

  resetCamera() {
    this.camera.position.set(-24, 18, 26);
    this.look = { yaw: Math.atan2(0 - this.camera.position.x, 0 - this.camera.position.z), pitch: 0.6 };
  }

  private resize() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  private zoom(e: WheelEvent) {
    e.preventDefault();
    const f = new THREE.Vector3();
    this.camera.getWorldDirection(f);
    this.camera.position.addScaledVector(f, e.deltaY * 0.01);
  }

  private onDown(e: PointerEvent) {
    if (e.button === 2) {
      this.panning = true;
      this.lastLook = { x: e.clientX, y: e.clientY };
      return;
    }
    if (e.button !== 0) return;
    if (this.controls.dragging) return;
    this.onPick(this.pick(e));
  }

  private onMove(e: PointerEvent) {
    if (!this.panning) return;
    const dx = e.clientX - this.lastLook.x;
    const dy = e.clientY - this.lastLook.y;
    this.lastLook = { x: e.clientX, y: e.clientY };
    this.look.yaw -= dx * 0.005;
    this.look.pitch = Math.max(-1.4, Math.min(1.4, this.look.pitch - dy * 0.005));
  }

  private onDrag(e: unknown) {
    const value = (e as { value: boolean }).value;
    if (value) {
      this.dragStart = this.controls.object?.position.clone() ?? null;
      return;
    }
    if (!this.dragStart || this.selectedKind == null || this.selectedRef == null) return;
    const obj = this.controls.object;
    const delta = obj ? obj.position.clone().sub(this.dragStart) : new THREE.Vector3();
    const kind = this.selectedKind;
    const ref = this.selectedRef;
    if (obj) obj.position.copy(this.dragStart);
    this.controls.detach();
    this.dragStart = null;
    this.onMoveEnd(kind, ref, delta);
  }

  private pick(e: PointerEvent): Picked {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hits = ray.intersectObjects(this.pickables, true);
    for (const h of hits) {
      let obj: THREE.Object3D | null = h.object;
      while (obj) {
        const ud = obj.userData as { kind?: string; index?: number; id?: string };
        if (ud.kind === 'box' && typeof ud.index === 'number') return { kind: 'box', index: ud.index };
        if (ud.kind === 'spawn' && typeof ud.index === 'number') return { kind: 'spawn', index: ud.index };
        if (ud.kind === 'sign' && typeof ud.id === 'string') return { kind: 'sign', id: ud.id };
        obj = obj.parent;
      }
    }
    return null;
  }

  private clearScene() {
    const helper = this.controls.getHelper();
    for (const c of [...this.scene.children]) {
      if (c === helper) continue;
      this.scene.remove(c);
      c.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else if (mat) mat.dispose();
      });
    }
    this.pickables = [];
    this.spawnMarkers = [];
    this.signMeshes = [];
    this.selectedWire = null;
    this.controls.detach();
  }

  rebuild(map: MapDoc) {
    this.currentMap = map;
    this.clearScene();
    buildGym(this.scene, map, this.quality);
    this.scene.add(buildSigns(map));

    for (let i = 0; i < map.boxes.length; i += 1) {
      const b = map.boxes[i]!;
      const size = new THREE.Vector3(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z);
      const proxy = new THREE.Mesh(
        new THREE.BoxGeometry(size.x, size.y, size.z),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
      );
      proxy.position.set(b.min.x + size.x / 2, b.min.y + size.y / 2, b.min.z + size.z / 2);
      proxy.userData = { kind: 'box', index: i };
      this.scene.add(proxy);
      this.pickables.push(proxy);
    }

    map.spawns.forEach((s, i) => {
      const g = this.makeSpawnMarker(s);
      g.userData = { kind: 'spawn', index: i };
      this.scene.add(g);
      this.pickables.push(g);
      this.spawnMarkers.push(g);
    });

    for (const s of map.signs) {
      const tex = map.images[s.image] ? new THREE.TextureLoader().load(map.images[s.image]!) : null;
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(s.width, s.height),
        new THREE.MeshBasicMaterial({ map: tex ?? undefined, color: tex ? 0xffffff : 0xc8b878, side: THREE.DoubleSide, transparent: true, opacity: 0.95 }),
      );
      mesh.position.set(s.x, s.y, s.z);
      mesh.rotation.y = Math.PI / 2 - s.yaw;
      mesh.userData = { kind: 'sign', id: s.id };
      this.scene.add(mesh);
      this.pickables.push(mesh);
      this.signMeshes.push(mesh);
    }
  }

  private makeSpawnMarker(s: SpawnPoint): THREE.Group {
    const g = new THREE.Group();
    const color = TEAM_COLORS[s.team] ?? 0x888888;
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.7, 4, 12), new THREE.MeshLambertMaterial({ color }));
    body.position.y = 0.85;
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.8, 8), new THREE.MeshLambertMaterial({ color: 0xffdd33 }));
    shaft.rotation.z = Math.PI / 2;
    shaft.position.set(0.35, 1.35, 0);
    const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.8, 12), new THREE.MeshLambertMaterial({ color: 0xffdd33 }));
    arrow.position.set(0.8, 1.35, 0);
    arrow.rotation.z = -Math.PI / 2;
    g.add(body, shaft, arrow);
    g.position.set(s.x, 0, s.z);
    g.rotation.y = -s.yaw;
    return g;
  }

  setSelected(picked: Picked) {
    this.selectedKind = null;
    this.selectedRef = null;
    if (this.selectedWire) {
      this.scene.remove(this.selectedWire);
      this.selectedWire = null;
    }
    this.controls.detach();
    if (!picked) return;
    this.selectedKind = picked.kind;
    this.selectedRef = picked.kind === 'spawn' || picked.kind === 'box' ? picked.index : picked.id;
    if (picked.kind === 'box') {
      const map = this.currentMap;
      const b = map?.boxes[picked.index];
      if (!b) return;
      const size = new THREE.Vector3(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z);
      const wire = new THREE.Group();
      const ring = new THREE.Mesh(
        new THREE.BoxGeometry(size.x, size.y, size.z),
        new THREE.MeshBasicMaterial({ color: 0xffdd33, wireframe: true }),
      );
      wire.add(ring);
      wire.position.set(b.min.x + size.x / 2, b.min.y + size.y / 2, b.min.z + size.z / 2);
      wire.userData = { kind: 'box', index: picked.index };
      this.scene.add(wire);
      this.selectedWire = wire;
      this.controls.attach(wire);
    } else if (picked.kind === 'spawn') {
      const g = this.spawnMarkers[picked.index];
      if (!g) return;
      this.controls.attach(g);
    } else {
      const m = this.signMeshes.find((x) => (x.userData as { id?: string }).id === picked.id);
      if (!m) return;
      this.controls.attach(m);
    }
  }

  private animate = () => {
    this.raf = requestAnimationFrame(this.animate);
    this.update();
    this.renderer.render(this.scene, this.camera);
  };

  private update() {
    const speed = (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? 16 : 5) * 0.016;
    const forward = new THREE.Vector3();
    this.camera.getWorldDirection(forward);
    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
    const move = new THREE.Vector3();
    if (this.keys.has('KeyW')) move.add(forward);
    if (this.keys.has('KeyS')) move.sub(forward);
    if (this.keys.has('KeyD')) move.add(right);
    if (this.keys.has('KeyA')) move.sub(right);
    if (this.keys.has('KeyE')) move.y += 1;
    if (this.keys.has('KeyQ')) move.y -= 1;
    if (move.lengthSq() > 0) this.camera.position.addScaledVector(move.normalize(), speed);
    const dir = new THREE.Vector3(Math.cos(this.look.pitch) * Math.sin(this.look.yaw), Math.sin(this.look.pitch), Math.cos(this.look.pitch) * Math.cos(this.look.yaw));
    this.camera.lookAt(this.camera.position.clone().add(dir));
  }

  setQuality(q: Quality) {
    if (q === this.quality) return;
    this.quality = q;
    // Swap the renderer is complex; just resize (quality mostly affects shadow updates).
    this.resize();
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.renderer.dispose();
  }
}
