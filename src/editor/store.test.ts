import { describe, it, expect } from 'vitest';
import { saveMap, listMaps, loadLocalMap, deleteMap, memoryStorage } from './store';
import { exportFileName, serializeMap, readMapFile } from './files';
import { newMap } from './doc';
import { validateMap } from '../sim/map';

describe('store', () => {
  it('saves, loads, lists newest first and deletes', () => {
    const s = memoryStorage();
    const a = newMap(); a.id = 'map-a'; a.name = 'Alpha';
    const b = newMap(); b.id = 'map-b'; b.name = 'Beta';
    expect(saveMap(s, a, 1000).ok).toBe(true);
    expect(saveMap(s, b, 2000).ok).toBe(true);
    expect(loadLocalMap(s, 'map-a')?.name).toBe('Alpha');
    expect(listMaps(s).map((m) => m.id)).toEqual(['map-b', 'map-a']);
    expect(deleteMap(s, 'map-a')).toBe(true);
    expect(loadLocalMap(s, 'map-a')).toBeUndefined();
  });

  it('reports quota errors instead of throwing', () => {
    const s = memoryStorage();
    s.setItem = () => { throw new Error('quota'); };
    const r = saveMap(s, newMap());
    expect(r.ok).toBe(false);
    expect(r.error).toBe('quota');
  });

  it('loadLocalMap returns undefined for garbage', () => {
    const s = memoryStorage();
    s.setItem('duoshan.map.bad', 'not json');
    expect(loadLocalMap(s, 'bad')).toBeUndefined();
  });
});

describe('files', () => {
  it('exports a slugged file name', () => {
    const m = newMap();
    m.name = 'The Pit, take 2';
    expect(exportFileName(m)).toBe('the-pit-take-2.duoshan-map.json');
  });

  it('round-trips through serialize and readMapFile', () => {
    const m = newMap();
    const text = serializeMap(m);
    const r = readMapFile(text);
    expect(r.errors).toEqual([]);
    expect(r.map?.id).toBe(m.id);
  });

  it('import of a bad file lists every error', () => {
    const r = readMapFile('{"version": 99}');
    expect(r.map).toBeUndefined();
    expect(r.errors.length).toBeGreaterThan(3);
    expect(readMapFile('not json').errors[0]).toMatch(/not a map file/);
  });

  it('validation of a clean map passes', () => {
    expect(validateMap(newMap()).ok).toBe(true);
  });
});
