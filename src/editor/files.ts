/**
 * A map file as it leaves and comes back. Export writes `<name>.duoshan-map.json`;
 * import runs validateMap and returns every error. Kept DOM-free so it is testable.
 */
import { validateMap, type MapDoc } from '../sim/map';

export const MAP_FILE_EXT = '.duoshan-map.json';

export function exportFileName(map: MapDoc): string {
  const slug = map.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${slug || 'map'}${MAP_FILE_EXT}`;
}

export function serializeMap(map: MapDoc): string {
  return JSON.stringify(map, null, 2);
}

export interface ReadResult {
  map?: MapDoc;
  errors: string[];
}

export function readMapFile(text: string): ReadResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { errors: [`not a map file: ${(e as Error).message}`] };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { errors: ['not a map file: it is not an object'] };
  }
  const result = validateMap(data);
  if (!result.ok) return { errors: result.errors };
  return { map: result.map, errors: [] };
}
