import { describe, it, expect } from 'vitest';
import { MapEditor, newMap } from './doc';
import { validateMap } from '../sim/map';
import { ARENAS } from '../sim/arena';
import { mapFromArena } from '../sim/map';

const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWj';

function editor() {
  return new MapEditor(newMap());
}

describe('newMap', () => {
  it('is a copy of the Full Court with a fresh id and the name New map', () => {
    const m = newMap();
    const src = mapFromArena(ARENAS[0]!);
    expect(m.id).not.toBe(src.id);
    expect(m.name).toBe('New map');
    expect(m.court).toEqual(src.court);
    expect(m.boxes.length).toBe(src.boxes.length);
    expect(validateMap(m).ok).toBe(true);
  });
});

describe('commands and undo', () => {
  it('adds and removes a box', () => {
    const e = editor();
    const n0 = e.map.boxes.length;
    expect(e.addBox('obstacle')).toBeNull();
    expect(e.map.boxes.length).toBe(n0 + 1);
    expect(e.removeBox(e.map.boxes.length - 1)).toBeNull();
    expect(e.map.boxes.length).toBe(n0);
    e.undo();
    expect(e.map.boxes.length).toBe(n0 + 1);
    e.undo();
    expect(e.map.boxes.length).toBe(n0);
    e.redo();
    expect(e.map.boxes.length).toBe(n0 + 1);
    e.redo();
    expect(e.map.boxes.length).toBe(n0);
  });

  it('changes a box', () => {
    const e = editor();
    expect(e.addBox('obstacle')).toBeNull();
    const i = e.map.boxes.length - 1;
    expect(e.changeBox(i, { kind: 'stage' })).toBeNull();
    expect(e.map.boxes[i]!.kind).toBe('stage');
    e.undo();
    expect(e.map.boxes[i]!.kind).toBe('obstacle');
  });

  it('adds, changes, removes and duplicates a spawn point', () => {
    const e = editor();
    expect(e.addSpawn(0, { x: -10, z: 0 })).toBeNull();
    const i = e.map.spawns.length - 1;
    expect(e.map.spawns[i]).toMatchObject({ team: 0, x: -10, z: 0 });
    expect(e.changeSpawn(i, { x: -8 })).toBeNull();
    expect(e.map.spawns[i]!.x).toBe(-8);
    expect(e.duplicate('spawn', i)).toBeNull();
    expect(e.map.spawns.length).toBe(2);
    expect(e.map.spawns[1]!.x).toBe(-7.75); // -8 + 0.25 grid
    e.undo();
    expect(e.map.spawns.length).toBe(1);
    expect(e.removeSpawn(0)).toBeNull();
    expect(e.map.spawns.length).toBe(0);
    e.undo();
    expect(e.map.spawns.length).toBe(1);
  });

  it('adds, changes, removes and duplicates a sign and an image', () => {
    const e = editor();
    expect(e.addImage(TINY_PNG)).toBeNull();
    const img = Object.keys(e.map.images)[0]!;
    expect(e.addSign(img)).toBeNull();
    const sign = e.map.signs[0]!;
    expect(e.changeSign(sign.id, { width: 4 })).toBeNull();
    expect(e.map.signs[0]!.width).toBe(4);
    expect(e.duplicate('sign', sign.id)).toBeNull();
    expect(e.map.signs.length).toBe(2);
    const second = e.map.signs[1]!;
    expect(second.id).not.toBe(sign.id);
    expect(second.image).toBe(img);
    e.undo(); // undo duplicate
    expect(e.map.signs.length).toBe(1);
    expect(e.changeImage(img, TINY_PNG)).toBeNull();
    expect(e.removeImage('missing')).toMatch(/No such image/);
    expect(e.removeImage(img)).toMatch(/in use/);
    expect(e.removeSign(sign.id)).toBeNull();
    expect(e.removeImage(img)).toBeNull();
    expect(e.map.images[img]).toBeUndefined();
    e.undo();
    expect(e.map.images[img]).toBe(TINY_PNG);
    e.undo();
    expect(e.map.signs.length).toBe(1);
  });

  it('sets name, court and bounds', () => {
    const e = editor();
    expect(e.setName('Big court')).toBeNull();
    expect(e.map.name).toBe('Big court');
    expect(e.setCourt(12, 6)).toBeNull();
    expect(e.map.court).toEqual({ halfLength: 12, halfWidth: 6 });
    expect(e.setBounds({ minX: -20, maxX: 20, minZ: -12, maxZ: 12, height: 12 })).toBeNull();
    expect(e.map.bounds.height).toBe(12);
    e.undo();
    expect(e.map.bounds.height).toBe(10);
    e.undo();
    expect(e.map.court.halfLength).toBe(15);
    e.undo();
    expect(e.map.name).toBe('New map');
  });
});

describe('refusal', () => {
  it('refuses a change that breaks the map and keeps the document', () => {
    const e = editor();
    const before = JSON.stringify(e.map);
    expect(e.setCourt(0, 6)).not.toBeNull();
    expect(JSON.stringify(e.map)).toBe(before);
    expect(e.canUndo).toBe(false);
  });

  it('refuses an image that fails the validator', () => {
    const e = editor();
    expect(e.addImage('not-an-image')).not.toBeNull();
  });
});

describe('snapping', () => {
  it('snaps positions to the grid when on, and leaves them when off', () => {
    const e = editor();
    expect(e.addSpawn(0, { x: -9.7, z: 1.1 })).toBeNull();
    expect(e.map.spawns[0]!.x).toBe(-9.75);
    expect(e.map.spawns[0]!.z).toBe(1.0);
    e.setSnapping(false);
    expect(e.addSpawn(1, { x: -9.7, z: 1.1 })).toBeNull();
    expect(e.map.spawns[1]!.x).toBeCloseTo(-9.7);
  });

  it('a new change clears redo', () => {
    const e = editor();
    e.setName('One');
    e.undo();
    expect(e.canRedo).toBe(true);
    e.setName('Two');
    expect(e.canRedo).toBe(false);
  });
});
