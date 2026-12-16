/**
 * The map file (PROJECT_PLAN.md §15.2, "Plan change 2026-11-30"). The map
 * builder edits it, practice and rooms play it, and the referee loads the
 * collision part through `toArena`. Signs and their images are render-only.
 *
 * Frozen contract for the swarm: change it only through the lead.
 */
import type { ArenaDef, Box, SpawnPoint } from './arena';

export const MAP_VERSION = 1;

export const MAP_LIMITS = {
  boxes: 400,
  spawnsPerTeam: 16,
  ballSpawns: 32,
  signs: 32,
  images: 16,
  /** Length of one image's data URL (about 300 KB of picture). */
  imageChars: 400_000,
  /** Hall size in metres along x and z, and height. */
  halfExtent: 60,
  height: 30,
  nameChars: 40,
};

/** An image on a wall: a flat rectangle centred at (x, y, z), facing along yaw. */
export interface SignDef {
  id: string;
  /** Key into MapDoc.images. */
  image: string;
  x: number;
  y: number;
  z: number;
  /** yaw 0: the picture faces +x. Same convention as SpawnPoint. */
  yaw: number;
  width: number;
  height: number;
}

export interface MapDoc extends ArenaDef {
  version: number;
  /** [Paul] decides whether maps show an author; the builder may leave it empty. */
  author?: string;
  spawns: SpawnPoint[];
  signs: SignDef[];
  /** id -> data URL (image/png, image/jpeg or image/webp). Inline only. */
  images: Record<string, string>;
}

export type MapResult = { ok: true; map: MapDoc } | { ok: false; errors: string[] };

const KINDS: Box['kind'][] = ['wall', 'bleacher', 'stage', 'obstacle'];
const IMAGE_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

/** A built-in arena as a map document (no spawns, signs or images). */
export function mapFromArena(a: ArenaDef): MapDoc {
  return { ...structuredClone(a), version: MAP_VERSION, spawns: structuredClone(a.spawns ?? []), signs: [], images: {} };
}

/** What the referee needs (collision, court, centerline, spawns) plus the few render hints an arena carries. */
export function toArena(m: MapDoc): ArenaDef {
  const a: ArenaDef = { id: m.id, name: m.name, court: m.court, bounds: m.bounds, boxes: m.boxes, spawns: m.spawns };
  if (m.centerline) a.centerline = m.centerline;
  if (m.basketballLines) a.basketballLines = m.basketballLines;
  if (m.open) a.open = true;
  if (m.bare) a.bare = true;
  if (m.ballSpawns) a.ballSpawns = m.ballSpawns;
  if (m.flags) a.flags = m.flags;
  return structuredClone(a);
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const obj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Checks an untrusted map (an import, a stored file, a room request). Lists every error. */
export function validateMap(input: unknown): MapResult {
  const e: string[] = [];
  if (!obj(input)) return { ok: false, errors: ['the map is not an object'] };
  const m = input;
  const L = MAP_LIMITS;
  const inHall = (x: unknown, lim = L.halfExtent) => num(x) && Math.abs(x) <= lim;

  if (m.version !== MAP_VERSION) e.push(`version must be ${MAP_VERSION}`);
  if (typeof m.id !== 'string' || !m.id) e.push('id is missing');
  if (typeof m.name !== 'string' || !m.name || m.name.length > L.nameChars) e.push(`name must be 1 to ${L.nameChars} characters`);
  if (m.author !== undefined && (typeof m.author !== 'string' || m.author.length > L.nameChars)) e.push('author is too long');

  const c = m.court;
  if (!obj(c) || !num(c.halfLength) || !num(c.halfWidth) || c.halfLength <= 0 || c.halfWidth <= 0
    || c.halfLength > L.halfExtent || c.halfWidth > L.halfExtent) e.push('court size is invalid');
  const b = m.bounds;
  if (!obj(b) || !inHall(b.minX) || !inHall(b.maxX) || !inHall(b.minZ) || !inHall(b.maxZ) || !num(b.height)
    || (b.minX as number) >= (b.maxX as number) || (b.minZ as number) >= (b.maxZ as number) || b.height <= 0 || b.height > L.height) e.push('bounds are invalid');

  if (!Array.isArray(m.boxes)) e.push('boxes must be a list');
  else {
    if (m.boxes.length > L.boxes) e.push(`too many boxes (${m.boxes.length} of ${L.boxes})`);
    m.boxes.forEach((x: unknown, i) => {
      if (!obj(x) || !KINDS.includes(x.kind as Box['kind'])) { e.push(`box ${i}: kind must be one of ${KINDS.join(', ')}`); return; }
      const lo = x.min as Record<string, unknown>, hi = x.max as Record<string, unknown>;
      const ok = obj(lo) && obj(hi) && [lo.x, lo.z, hi.x, hi.z].every((v) => inHall(v, L.halfExtent + 2))
        && inHall(lo.y, L.height) && inHall(hi.y, L.height);
      if (!ok) { e.push(`box ${i}: corners are invalid`); return; }
      if (x.colour !== undefined && (typeof x.colour !== 'string' || !/^#[0-9a-f]{6}$/i.test(x.colour))) e.push(`box ${i}: colour must look like #a1b2c3`);
      if ((lo.x as number) >= (hi.x as number) || (lo.y as number) >= (hi.y as number) || (lo.z as number) >= (hi.z as number)) e.push(`box ${i}: min must be below max on every axis`);
    });
  }

  if (m.centerline !== undefined) {
    const pts = m.centerline;
    if (!Array.isArray(pts) || pts.some((p: unknown) => !obj(p) || !inHall(p.x) || !inHall(p.z))) e.push('centerline points are invalid');
    else for (let i = 1; i < pts.length; i++) if ((pts[i] as { z: number }).z < (pts[i - 1] as { z: number }).z) { e.push('centerline points must be sorted by z'); break; }
  }

  for (const k of ['open', 'bare']) if (m[k] !== undefined && typeof m[k] !== 'boolean') e.push(`${k} must be true or false`);

  /** A spot in the hall, at or above the ground. */
  const spot = (s: Record<string, unknown>) => obj(b) && num(s.x) && num(s.z) && s.x >= (b.minX as number) && s.x <= (b.maxX as number)
    && s.z >= (b.minZ as number) && s.z <= (b.maxZ as number) && (s.y === undefined || (num(s.y) && s.y >= 0 && s.y < (b.height as number)));

  if (!Array.isArray(m.spawns)) e.push('spawns must be a list');
  else {
    for (const team of [0, 1, 2]) {
      const n = m.spawns.filter((s: unknown) => obj(s) && s.team === team).length;
      if (n > L.spawnsPerTeam) e.push(`too many spawn points for team ${team} (${n} of ${L.spawnsPerTeam})`);
    }
    m.spawns.forEach((s: unknown, i) => {
      if (!obj(s) || (s.team !== 0 && s.team !== 1 && s.team !== 2) || !num(s.yaw)) { e.push(`spawn ${i}: invalid`); return; }
      if (!spot(s)) e.push(`spawn ${i}: outside the hall`);
    });
  }

  if (m.ballSpawns !== undefined) {
    if (!Array.isArray(m.ballSpawns) || m.ballSpawns.length > L.ballSpawns) e.push(`ball starts must be a list of at most ${L.ballSpawns}`);
    else m.ballSpawns.forEach((s: unknown, i) => { if (!obj(s) || !spot(s)) e.push(`ball start ${i}: outside the hall`); });
  }
  if (m.flags !== undefined) {
    if (!Array.isArray(m.flags)) e.push('flags must be a list');
    else {
      m.flags.forEach((s: unknown, i) => { if (!obj(s) || (s.team !== 0 && s.team !== 1) || !spot(s)) e.push(`flag ${i}: invalid or outside the hall`); });
      for (const team of [0, 1]) if (m.flags.filter((s: unknown) => obj(s) && s.team === team).length > 1) e.push(`only one ${team ? 'Red' : 'Blue'} flag per map`);
    }
  }

  const images = m.images;
  if (!obj(images)) e.push('images must be an object');
  else {
    const keys = Object.keys(images);
    if (keys.length > L.images) e.push(`too many images (${keys.length} of ${L.images})`);
    for (const k of keys) {
      const v = images[k];
      if (typeof v !== 'string' || !IMAGE_RE.test(v)) e.push(`image ${k}: must be an inline png, jpeg or webp data URL`);
      else if (v.length > L.imageChars) e.push(`image ${k}: too large (${v.length} of ${L.imageChars} characters)`);
    }
  }

  if (!Array.isArray(m.signs)) e.push('signs must be a list');
  else {
    if (m.signs.length > L.signs) e.push(`too many signs (${m.signs.length} of ${L.signs})`);
    m.signs.forEach((s: unknown, i) => {
      if (!obj(s) || typeof s.id !== 'string' || !inHall(s.x) || !inHall(s.y, L.height) || !inHall(s.z) || !num(s.yaw)
        || !num(s.width) || !num(s.height) || s.width <= 0 || s.height <= 0 || s.width > 2 * L.halfExtent || s.height > L.height) { e.push(`sign ${i}: invalid`); return; }
      if (!obj(images) || typeof s.image !== 'string' || !(s.image in images)) e.push(`sign ${i}: image ${String(s.image)} is missing`);
    });
  }

  return e.length ? { ok: false, errors: e } : { ok: true, map: m as unknown as MapDoc };
}
