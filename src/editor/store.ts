/**
 * Local save of maps, in localStorage under keys `duoshan.map.<id>`. The
 * game calls `loadLocalMap(id)`. Storage is a minimal SyncStorage-like
 * object so the logic is testable headless; the page passes window.localStorage.
 */
import type { MapDoc } from '../sim/map';

export const KEY_PREFIX = 'duoshan.map.';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  key(i: number): string | null;
  readonly length: number;
}

export interface StoredMap {
  v: 1;
  savedAt: number;
  map: MapDoc;
}

export interface SaveResult {
  ok: boolean;
  error?: string;
}

function wrap(map: MapDoc, savedAt: number): string {
  const stored: StoredMap = { v: 1, savedAt, map };
  return JSON.stringify(stored);
}

export function keyFor(id: string): string {
  return `${KEY_PREFIX}${id}`;
}

/** Saves a map under its id. Catches quota and other storage errors. */
export function saveMap(storage: StorageLike, map: MapDoc, now = Date.now()): SaveResult {
  try {
    storage.setItem(keyFor(map.id), wrap(map, now));
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export function loadLocalMap(storage: StorageLike, id: string): MapDoc | undefined {
  let text: string | null;
  try {
    text = storage.getItem(keyFor(id));
  } catch {
    return undefined;
  }
  if (!text) return undefined;
  try {
    const data = JSON.parse(text) as StoredMap;
    if (data && data.v === 1 && data.map) return data.map as MapDoc;
  } catch {
    return undefined;
  }
  return undefined;
}

export interface ListedMap {
  id: string;
  name: string;
  savedAt: number;
}

/** Newest first. */
export function listMaps(storage: StorageLike): ListedMap[] {
  const out: ListedMap[] = [];
  let length: number;
  try {
    length = storage.length;
  } catch {
    return out;
  }
  for (let i = 0; i < length; i += 1) {
    const key = storage.key(i);
    if (!key || !key.startsWith(KEY_PREFIX)) continue;
    const id = key.slice(KEY_PREFIX.length);
    const map = loadLocalMap(storage, id);
    if (!map) continue;
    let savedAt = 0;
    try {
      const data = JSON.parse(storage.getItem(key)!) as StoredMap;
      savedAt = data.savedAt ?? 0;
    } catch { /* keep 0 */ }
    out.push({ id: map.id, name: map.name, savedAt });
  }
  return out.sort((a, b) => b.savedAt - a.savedAt);
}

export function deleteMap(storage: StorageLike, id: string): boolean {
  try {
    storage.removeItem(keyFor(id));
    return true;
  } catch {
    return false;
  }
}

/** A memory-backed StorageLike for tests and for callers that have none. */
export function memoryStorage(): StorageLike & { dump(): Record<string, string> } {
  const map = new Map<string, string>();
  return {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    key: (i) => [...map.keys()][i] ?? null,
    get length() { return map.size; },
    dump: () => Object.fromEntries(map),
  };
}
