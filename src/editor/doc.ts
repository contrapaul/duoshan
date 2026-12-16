/**
 * The map editor document. Pure data: no DOM, no three, no localStorage.
 * One MapDoc and one undo list, like the dart editor. Every change is one
 * undo step; a new change clears redo. Every command validates the whole
 * document after the change with validateMap and is refused with the
 * validator's message if it breaks the map.
 *
 * Boxes and spawn points have no id in the map file, so they are changed by
 * index. Signs have ids. Images are keyed by a short id.
 */
import { validateMap, type MapDoc, type SignDef } from '../sim/map';
import { MAP_VERSION } from '../sim/map';
import type { Box, FlagStand, MapPoint, SpawnPoint } from '../sim/arena';

export const GRID = 0.25;
export const YAW_STEP = 15; // degrees, when snapping is on

const clone = <T>(v: T): T => structuredClone(v);

const snap = (v: number, step: number) => Math.round(v / step) * step;

/** A fresh id that does not collide with anything in the document. */
function freshId(prefix: string, taken: Iterable<string>): string {
  let n = 1;
  let id: string;
  do {
    id = `${prefix}-${Date.now().toString(36)}-${n}`;
    n += 1;
  } while ([...taken].includes(id));
  return id;
}

/** Bare ground, 40 by 28 m, with nothing on it and no centerline. */
export function newMap(): MapDoc {
  return {
    version: MAP_VERSION, id: freshId('map', []), name: 'New map',
    open: true, bare: true,
    court: { halfLength: 18, halfWidth: 12 },
    bounds: { minX: -20, maxX: 20, minZ: -14, maxZ: 14, height: 30 },
    boxes: [], spawns: [], signs: [], images: {},
  };
}

export type BoxKind = Box['kind'];
export interface Offset { x: number; y: number; z: number }
export type Axis = 'x' | 'y' | 'z';

/** One placed thing: its list and its place in that list. */
export type ItemKind = 'box' | 'spawn' | 'ball' | 'flag' | 'sign';
export interface Ref { kind: ItemKind; index: number }

/** Copied things, free of any document. */
export type Clip = ({ kind: 'box'; item: Box } | { kind: 'spawn'; item: SpawnPoint } | { kind: 'ball'; item: MapPoint }
  | { kind: 'flag'; item: FlagStand } | { kind: 'sign'; item: SignDef })[];

/** How tall a newly drawn box is. */
export const BOX_HEIGHT: Record<BoxKind, number> = { wall: 4, obstacle: 1.25, bleacher: 0.5, stage: 1 };
/** Stairs: rises the player can walk up without jumping (the sim steps up 0.35 m). */
export const STAIR = { rise: 0.25, run: 0.5 };

const listKey = { box: 'boxes', spawn: 'spawns', ball: 'ballSpawns', flag: 'flags', sign: 'signs' } as const;

/** The document's list for a kind (empty when the map has none). */
export function itemsOf(m: MapDoc, kind: ItemKind): (Box | SpawnPoint | MapPoint | FlagStand | SignDef)[] {
  return m[listKey[kind]] ?? [];
}

/** The space a thing takes up, as a box. */
export function extentOf(m: MapDoc, ref: Ref): { min: Offset; max: Offset } | undefined {
  const it = itemsOf(m, ref.kind)[ref.index];
  if (!it) return undefined;
  if ('min' in it) return { min: { ...it.min }, max: { ...it.max } };
  if ('width' in it) {
    const hx = (Math.abs(Math.sin(it.yaw)) * it.width) / 2 + 0.03, hz = (Math.abs(Math.cos(it.yaw)) * it.width) / 2 + 0.03;
    return { min: { x: it.x - hx, y: it.y - it.height / 2, z: it.z - hz }, max: { x: it.x + hx, y: it.y + it.height / 2, z: it.z + hz } };
  }
  const [r, h] = ref.kind === 'spawn' ? [0.4, 1.8] : ref.kind === 'flag' ? [0.8, 2.4] : [0.3, 0.6];
  const y = it.y ?? 0;
  return { min: { x: it.x - r, y, z: it.z - r }, max: { x: it.x + r, y: y + h, z: it.z + r } };
}

/** The box round everything in `refs`. */
export function extentOfAll(m: MapDoc, refs: readonly Ref[]): { min: Offset; max: Offset } | undefined {
  let out: { min: Offset; max: Offset } | undefined;
  for (const ref of refs) {
    const e = extentOf(m, ref);
    if (!e) continue;
    if (!out) { out = e; continue; }
    for (const k of ['x', 'y', 'z'] as const) { out.min[k] = Math.min(out.min[k], e.min[k]); out.max[k] = Math.max(out.max[k], e.max[k]); }
  }
  return out;
}

/** The box after one face is pulled out (or pushed in) by `metres`. The opposite face stays put. */
export function resizeFace(b: Box, axis: Axis, side: 1 | -1, metres: number, grid: number): Box {
  const out = clone(b);
  const least = Math.max(grid, 0.05);
  const round = (v: number) => (grid ? snap(v, grid) : v);
  if (side === 1) out.max[axis] = Math.max(b.min[axis] + least, round(b.max[axis] + metres));
  else out.min[axis] = Math.min(b.max[axis] - least, round(b.min[axis] - metres));
  return out;
}

/** Boxes that climb from `from` toward +x (dir 0), +z (1), -x (2) or -z (3), `width` wide, up to `height`. */
export function stairBoxes(from: { x: number; y: number; z: number }, dir: 0 | 1 | 2 | 3, width: number, height: number): Box[] {
  const n = Math.max(1, Math.round(height / STAIR.rise));
  const dx = [1, 0, -1, 0][dir]!, dz = [0, 1, 0, -1][dir]!;
  return Array.from({ length: n }, (_, i) => {
    const a = i * STAIR.run, b = (i + 1) * STAIR.run, w = width / 2;
    const xs = dx ? [from.x + dx * a, from.x + dx * b] : [from.x - w, from.x + w];
    const zs = dz ? [from.z + dz * a, from.z + dz * b] : [from.z - w, from.z + w];
    return {
      kind: 'stage' as const,
      min: { x: Math.min(...xs), y: from.y, z: Math.min(...zs) },
      max: { x: Math.max(...xs), y: from.y + (i + 1) * STAIR.rise, z: Math.max(...zs) },
    };
  });
}

export class MapEditor {
  private current: MapDoc;
  private undoList: { before: MapDoc; after: MapDoc; text: string }[] = [];
  private redoList: { before: MapDoc; after: MapDoc; text: string }[] = [];
  private snapping = true;
  private listeners = new Set<() => void>();

  constructor(map?: MapDoc) {
    this.current = clone(map ?? newMap());
  }

  get map(): MapDoc {
    return this.current;
  }

  get canUndo(): boolean {
    return this.undoList.length > 0;
  }

  get canRedo(): boolean {
    return this.redoList.length > 0;
  }

  get snapOn(): boolean {
    return this.snapping;
  }

  /** Sets grid snapping for the next change. Positions snap to GRID. */
  setSnapping(on: boolean) {
    this.snapping = on;
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Replaces the whole document and clears history. */
  load(map: MapDoc) {
    this.current = clone(map);
    this.undoList = [];
    this.redoList = [];
    this.emit();
  }

  undo() {
    const c = this.undoList.pop();
    if (!c) return;
    this.redoList.push(c);
    this.current = c.before;
    this.emit();
  }

  redo() {
    const c = this.redoList.pop();
    if (!c) return;
    this.undoList.push(c);
    this.current = c.after;
    this.emit();
  }

  private emit() {
    for (const fn of [...this.listeners]) fn();
  }

  /** Applies `mutate` to a clone; refuses (returns the validator's errors) if the result does not validate. */
  private commit(text: string, mutate: (m: MapDoc) => void): string | null {
    const before = clone(this.current);
    const after = clone(this.current);
    mutate(after);
    const result = validateMap(after);
    if (!result.ok) return result.errors.join('; ');
    this.current = result.map;
    this.undoList.push({ before, after: clone(this.current), text });
    if (this.undoList.length > 200) this.undoList.shift();
    this.redoList = [];
    this.emit();
    return null;
  }

  private s(v: number): number {
    return this.snapping ? snap(v, GRID) : v;
  }

  private sYaw(rad: number): number {
    // Yaw is stored in radians; snap in degrees.
    const deg = (rad * 180) / Math.PI;
    const snapped = this.snapping ? snap(deg, YAW_STEP) : deg;
    return (snapped * Math.PI) / 180;
  }

  // Any selection of things
  private move(m: MapDoc, ref: Ref, d: Offset) {
    const it = itemsOf(m, ref.kind)[ref.index];
    if (!it) return;
    if ('min' in it) {
      for (const k of ['x', 'y', 'z'] as const) { it.min[k] += d[k]; it.max[k] += d[k]; }
      return;
    }
    it.x += d.x; it.z += d.z;
    const y = Math.max(0, (it.y ?? 0) + d.y);
    if (y || 'width' in it) it.y = y;
    else delete it.y;
  }

  moveItems(refs: readonly Ref[], d: Offset): string | null {
    const by = { x: this.s(d.x), y: this.s(d.y), z: this.s(d.z) };
    if (!by.x && !by.y && !by.z) return null;
    return this.commit('move', (m) => { for (const ref of refs) this.move(m, ref, by); });
  }

  removeItems(refs: readonly Ref[]): string | null {
    // From the end, so earlier places in a list stay right.
    const order = [...refs].sort((a, b) => b.index - a.index);
    return this.commit('delete', (m) => { for (const ref of order) itemsOf(m, ref.kind).splice(ref.index, 1); });
  }

  copyItems(refs: readonly Ref[]): Clip {
    return refs.flatMap((ref) => {
      const item = itemsOf(this.current, ref.kind)[ref.index];
      return item ? [{ kind: ref.kind, item: clone(item) }] : [];
    }) as Clip;
  }

  /** Adds copied things, moved by `d`. Returns where they landed, or why not. */
  pasteItems(clip: Clip, d: Offset): Ref[] | string {
    const refs: Ref[] = [];
    const err = this.commit('paste', (m) => {
      for (const { kind, item } of clone(clip)) {
        m.ballSpawns ??= [];
        m.flags ??= [];
        const list = itemsOf(m, kind);
        if (kind === 'sign') (item as SignDef).id = freshId('sign', m.signs.map((s) => s.id));
        list.push(item);
        refs.push({ kind, index: list.length - 1 });
        this.move(m, refs[refs.length - 1]!, d);
      }
    });
    return err ?? refs;
  }

  /** Turns things a quarter turn, as one, about the middle of the space they take up. */
  turnItems(refs: readonly Ref[]): string | null {
    const e = extentOfAll(this.current, refs);
    if (!e) return null;
    const cx = this.s((e.min.x + e.max.x) / 2), cz = this.s((e.min.z + e.max.z) / 2);
    // (x, z) -> (-z, x) about the centre.
    const turn = (x: number, z: number) => ({ x: cx - (z - cz), z: cz + (x - cx) });
    return this.commit('turn', (m) => {
      for (const ref of refs) {
        const it = itemsOf(m, ref.kind)[ref.index];
        if (!it) continue;
        if ('min' in it) {
          const a = turn(it.min.x, it.min.z), b = turn(it.max.x, it.max.z);
          it.min.x = Math.min(a.x, b.x); it.max.x = Math.max(a.x, b.x);
          it.min.z = Math.min(a.z, b.z); it.max.z = Math.max(a.z, b.z);
          continue;
        }
        const at = turn(it.x, it.z);
        it.x = at.x; it.z = at.z;
        // Yaw runs the other way round from the turn: viewDir is (cos, -sin).
        if ('yaw' in it) (it as SpawnPoint | SignDef).yaw -= Math.PI / 2;
      }
    });
  }

  setColour(refs: readonly Ref[], colour: string | undefined): string | null {
    return this.commit('colour', (m) => {
      for (const ref of refs) {
        const b = ref.kind === 'box' ? m.boxes[ref.index] : undefined;
        if (b) { if (colour) b.colour = colour; else delete b.colour; }
      }
    });
  }

  // Boxes
  /** Adds finished boxes as one step (a drawn box, a flight of stairs). */
  addBoxes(boxes: Box[]): string | null {
    return this.commit('add box', (m) => { m.boxes.push(...clone(boxes)); });
  }

  setBox(index: number, box: Box): string | null {
    if (!this.current.boxes[index]) return 'No such box.';
    return this.commit('resize box', (m) => { m.boxes[index] = clone(box); });
  }

  addBox(kind: BoxKind = 'obstacle', at?: { x: number; z: number }): string | null {
    const { minX, maxX, minZ, maxZ } = this.current.bounds;
    const cx = at?.x ?? (minX + maxX) / 2;
    const cz = at?.z ?? (minZ + maxZ) / 2;
    const size = 1;
    const box: Box = {
      kind,
      min: { x: this.s(cx - size / 2), y: 0, z: this.s(cz - size / 2) },
      max: { x: this.s(cx + size / 2), y: Math.min(BOX_HEIGHT[kind], this.current.bounds.height), z: this.s(cz + size / 2) },
    };
    return this.commit(`add box-${this.current.boxes.length + 1}`, (m) => { m.boxes.push(box); });
  }

  changeBox(index: number, patch: Partial<{ kind: BoxKind; min: Partial<Box['min']>; max: Partial<Box['max']> }>): string | null {
    const before = this.current.boxes[index];
    if (!before) return 'No such box.';
    return this.commit(`change box-${index + 1}`, (m) => {
      const b = m.boxes[index]!;
      if (patch.kind) b.kind = patch.kind;
      if (patch.min) {
        b.min.x = patch.min.x !== undefined ? this.s(patch.min.x) : b.min.x;
        b.min.y = patch.min.y !== undefined ? this.s(patch.min.y) : b.min.y;
        b.min.z = patch.min.z !== undefined ? this.s(patch.min.z) : b.min.z;
      }
      if (patch.max) {
        b.max.x = patch.max.x !== undefined ? this.s(patch.max.x) : b.max.x;
        b.max.y = patch.max.y !== undefined ? this.s(patch.max.y) : b.max.y;
        b.max.z = patch.max.z !== undefined ? this.s(patch.max.z) : b.max.z;
      }
    });
  }

  removeBox(index: number): string | null {
    if (!this.current.boxes[index]) return 'No such box.';
    return this.commit(`remove box-${index + 1}`, (m) => { m.boxes.splice(index, 1); });
  }

  // Spawns
  addSpawn(team: 0 | 1 | 2, at?: MapPoint, yaw = team === 1 ? Math.PI : 0): string | null {
    const { minX, maxX, minZ, maxZ } = this.current.bounds;
    const x = at?.x ?? (team === 0 ? minX + 2 : team === 1 ? maxX - 2 : (minX + maxX) / 2);
    const z = at?.z ?? (minZ + maxZ) / 2;
    const spawn: SpawnPoint = { team, x: this.s(x), z: this.s(z), yaw };
    if (at?.y) spawn.y = at.y;
    return this.commit(`add spawn-${this.current.spawns.length + 1}`, (m) => { m.spawns.push(spawn); });
  }

  changeSpawn(index: number, patch: Partial<SpawnPoint>): string | null {
    const before = this.current.spawns[index];
    if (!before) return 'No such spawn point.';
    return this.commit(`change spawn-${index + 1}`, (m) => {
      const s = m.spawns[index]!;
      if (patch.team !== undefined) s.team = patch.team;
      if (patch.x !== undefined) s.x = this.s(patch.x);
      if (patch.z !== undefined) s.z = this.s(patch.z);
      if (patch.y !== undefined) s.y = Math.max(0, patch.y);
      if (patch.yaw !== undefined) s.yaw = this.sYaw(patch.yaw);
    });
  }

  removeSpawn(index: number): string | null {
    if (!this.current.spawns[index]) return 'No such spawn point.';
    return this.commit(`remove spawn-${index + 1}`, (m) => { m.spawns.splice(index, 1); });
  }

  // Ball starts and flags
  addBallSpawn(at: MapPoint): string | null {
    const p: MapPoint = { x: this.s(at.x), z: this.s(at.z), ...(at.y ? { y: at.y } : {}) };
    return this.commit('add ball start', (m) => { (m.ballSpawns ??= []).push(p); });
  }

  /** Each team has one flag: placing it again moves it. */
  setFlag(team: 0 | 1, at: MapPoint): string | null {
    const f: FlagStand = { team, x: this.s(at.x), z: this.s(at.z), ...(at.y ? { y: at.y } : {}) };
    return this.commit('place flag', (m) => { m.flags = [...(m.flags ?? []).filter((x) => x.team !== team), f]; });
  }

  /** Types exact coordinates for a ball start or a flag. */
  changePoint(ref: Ref, patch: Partial<MapPoint>): string | null {
    return this.commit('change', (m) => {
      const p = itemsOf(m, ref.kind)[ref.index] as MapPoint | undefined;
      if (p) Object.assign(p, patch);
    });
  }

  // Images
  addImage(dataUrl: string, key?: string): string | null {
    if (!key) key = freshId('img', Object.keys(this.current.images));
    if (this.current.images[key] !== undefined) return 'That image key is already taken.';
    return this.commit(`add image ${key}`, (m) => { m.images[key!] = dataUrl; });
  }

  changeImage(key: string, dataUrl: string): string | null {
    if (this.current.images[key] === undefined) return 'No such image.';
    return this.commit(`change image ${key}`, (m) => { m.images[key] = dataUrl; });
  }

  removeImage(key: string): string | null {
    if (this.current.images[key] === undefined) return 'No such image.';
    if (this.current.signs.some((s) => s.image === key)) return 'An image in use by a sign cannot be removed.';
    return this.commit(`remove image ${key}`, (m) => { delete m.images[key]; });
  }

  // Signs
  addSign(image: string, init?: Partial<SignDef>): string | null {
    if (this.current.images[image] === undefined) return `Image ${image} is missing.`;
    const id = freshId('sign', this.current.signs.map((s) => s.id));
    const height = this.current.bounds.height;
    const sign: SignDef = {
      id,
      image,
      x: this.s(0),
      y: this.s(height / 2),
      z: this.s(this.current.bounds.minZ + 0.02),
      yaw: -Math.PI / 2, // into the room, off the -z wall
      width: this.s(3),
      height: this.s(1.5),
      ...init,
    };
    if (init?.yaw !== undefined) sign.yaw = init.yaw;
    else sign.yaw = this.sYaw(sign.yaw);
    return this.commit(`add sign ${id}`, (m) => { m.signs.push(sign); });
  }

  changeSign(id: string, patch: Partial<SignDef>): string | null {
    const before = this.current.signs.find((s) => s.id === id);
    if (!before) return 'No such sign.';
    return this.commit(`change sign ${id}`, (m) => {
      const s = m.signs.find((x) => x.id === id)!;
      if (patch.image !== undefined) s.image = patch.image;
      // Never snapped: a sign sits 2 cm off its wall, and the grid would push it back into the wall.
      if (patch.x !== undefined) s.x = patch.x;
      if (patch.y !== undefined) s.y = patch.y;
      if (patch.z !== undefined) s.z = patch.z;
      if (patch.yaw !== undefined) s.yaw = this.sYaw(patch.yaw);
      if (patch.width !== undefined) s.width = this.s(patch.width);
      if (patch.height !== undefined) s.height = this.s(patch.height);
    });
  }

  removeSign(id: string): string | null {
    if (!this.current.signs.some((s) => s.id === id)) return 'No such sign.';
    return this.commit(`remove sign ${id}`, (m) => { m.signs = m.signs.filter((s) => s.id !== id); });
  }

  // Fields
  setName(name: string): string | null {
    return this.commit('rename map', (m) => { m.name = name; });
  }

  setCourt(halfLength: number, halfWidth: number): string | null {
    return this.commit('change court', (m) => {
      m.court.halfLength = this.s(halfLength);
      m.court.halfWidth = this.s(halfWidth);
    });
  }

  /** The ground's size in metres about its middle, and how high balls can go. */
  setGround(length: number, width: number, height: number): string | null {
    return this.commit('change ground', (m) => {
      const b = m.bounds;
      const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
      const hx = this.s(length / 2), hz = this.s(width / 2);
      m.bounds = { minX: cx - hx, maxX: cx + hx, minZ: cz - hz, maxZ: cz + hz, height: this.s(height) };
      // An open arena has no court to set, so the court (default starts) follows the ground.
      if (m.open) m.court = { halfLength: Math.max(1, hx - 2), halfWidth: Math.max(1, hz - 2) };
    });
  }

  /** With a centerline (two halves) or without (anyone goes anywhere). */
  setOpen(open: boolean): string | null {
    return this.commit('change arena type', (m) => { if (open) m.open = true; else delete m.open; });
  }

  setBare(bare: boolean): string | null {
    return this.commit('change look', (m) => { if (bare) m.bare = true; else delete m.bare; });
  }
}

export type { MapDoc };
