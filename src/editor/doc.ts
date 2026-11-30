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
import { mapFromArena } from '../sim/map';
import { ARENAS } from '../sim/arena';
import type { Box, SpawnPoint } from '../sim/arena';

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

/** A copy of the Full Court built-in with a fresh id and the name "New map". */
export function newMap(): MapDoc {
  const m = mapFromArena(ARENAS[0]!);
  m.id = freshId('map', []);
  m.name = 'New map';
  m.author = undefined;
  return m;
}

export type BoxKind = Box['kind'];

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

  // Boxes
  addBox(kind: BoxKind = 'obstacle', at?: { x: number; z: number }): string | null {
    const { minX, maxX, minZ, maxZ } = this.current.bounds;
    const cx = at?.x ?? (minX + maxX) / 2;
    const cz = at?.z ?? (minZ + maxZ) / 2;
    const size = 1;
    const box: Box = {
      kind,
      min: { x: this.s(cx - size / 2), y: 0, z: this.s(cz - size / 2) },
      max: { x: this.s(cx + size / 2), y: kind === 'wall' ? this.current.bounds.height : 2, z: this.s(cz + size / 2) },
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
  addSpawn(team: 0 | 1, at?: { x: number; z: number }): string | null {
    const { minX, maxX, minZ, maxZ } = this.current.bounds;
    const x = at?.x ?? (team === 0 ? minX + 2 : maxX - 2);
    const z = at?.z ?? (minZ + maxZ) / 2;
    const spawn: SpawnPoint = { team, x: this.s(x), z: this.s(z), yaw: team === 0 ? 0 : Math.PI };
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
      if (patch.yaw !== undefined) s.yaw = this.sYaw(patch.yaw);
    });
  }

  removeSpawn(index: number): string | null {
    if (!this.current.spawns[index]) return 'No such spawn point.';
    return this.commit(`remove spawn-${index + 1}`, (m) => { m.spawns.splice(index, 1); });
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
      yaw: Math.PI / 2,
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
      if (patch.x !== undefined) s.x = this.s(patch.x);
      if (patch.y !== undefined) s.y = this.s(patch.y);
      if (patch.z !== undefined) s.z = this.s(patch.z);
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

  setBounds(b: { minX: number; maxX: number; minZ: number; maxZ: number; height: number }): string | null {
    return this.commit('change bounds', (m) => {
      m.bounds = {
        minX: this.s(b.minX), maxX: this.s(b.maxX),
        minZ: this.s(b.minZ), maxZ: this.s(b.maxZ),
        height: this.s(b.height),
      };
    });
  }

  /**
   * Clones a box, spawn point or sign with a fresh id (boxes/spawns stay bare
   * entries), pushed GRID metres along +x and +z. Signs get a fresh id; signs
   * sharing an image keep that image reference.
   */
  duplicate(what: 'box' | 'spawn' | 'sign', indexOrId: number | string): string | null {
    const cur = this.current;
    if (what === 'box') {
      const b = cur.boxes[indexOrId as number];
      if (!b) return 'No such box.';
      const copy: Box = clone(b);
      copy.min.x = this.s(copy.min.x + GRID); copy.min.z = this.s(copy.min.z + GRID);
      copy.max.x = this.s(copy.max.x + GRID); copy.max.z = this.s(copy.max.z + GRID);
      return this.commit(`duplicate box-${(indexOrId as number) + 1}`, (m) => { m.boxes.push(copy); });
    }
    if (what === 'spawn') {
      const s = cur.spawns[indexOrId as number];
      if (!s) return 'No such spawn point.';
      const copy: SpawnPoint = { ...s, x: this.s(s.x + GRID), z: this.s(s.z + GRID) };
      return this.commit(`duplicate spawn-${(indexOrId as number) + 1}`, (m) => { m.spawns.push(copy); });
    }
    const s = cur.signs.find((x) => x.id === indexOrId);
    if (!s) return 'No such sign.';
    const copy: SignDef = { ...s, id: freshId('sign', cur.signs.map((x) => x.id)), x: this.s(s.x + GRID), z: this.s(s.z + GRID) };
    return this.commit(`duplicate sign ${s.id}`, (m) => { m.signs.push(copy); });
  }
}

export type { MapDoc };
