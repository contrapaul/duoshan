import { describe, it, expect } from 'vitest';
import { MapEditor, newMap } from './doc';
import { validateMap } from '../sim/map';
import { toArena } from '../sim/map';
import { createGame } from '../sim/game';
import { drawnBoxes } from './draw';
import { problemsOf } from './problems';
import { nudgeOffset } from './nudge';
import { resizeFace } from './doc';

const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWj';

function editor() {
  return new MapEditor(newMap());
}

describe('newMap', () => {
  it('is bare ground with nothing on it and no centerline, and can be played as it is', () => {
    const m = newMap();
    expect(m).toMatchObject({ name: 'New map', open: true, bare: true, boxes: [], spawns: [], signs: [] });
    expect(validateMap(m).ok).toBe(true);
    expect(newMap().id).toMatch(/^map-/);
    const s = createGame({ seed: 1, teamSize: 3, arena: toArena(m) });
    expect(s.arena.open).toBe(true);
    expect(s.players.every((p) => Math.abs(p.pos.x) < 20 && Math.abs(p.pos.z) < 14)).toBe(true);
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
    expect(e.pasteItems(e.copyItems([{ kind: 'spawn', index: i }]), { x: 0.25, y: 0, z: 0 })).toEqual([{ kind: 'spawn', index: 1 }]);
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
    expect(e.pasteItems(e.copyItems([{ kind: 'sign', index: 0 }]), { x: 1, y: 0, z: 0 })).toHaveLength(1);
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

  it('sets name, court and ground', () => {
    const e = editor();
    expect(e.setName('Big court')).toBeNull();
    expect(e.map.name).toBe('Big court');
    expect(e.setCourt(12, 6)).toBeNull();
    expect(e.map.court).toEqual({ halfLength: 12, halfWidth: 6 });
    expect(e.setGround(50, 30, 12)).toBeNull();
    expect(e.map.bounds).toEqual({ minX: -25, maxX: 25, minZ: -15, maxZ: 15, height: 12 });
    e.undo();
    expect(e.map.bounds.height).toBe(30);
    e.undo();
    expect(e.map.court.halfLength).toBe(18);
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

describe('selections', () => {
  const boxes = [
    { kind: 'wall' as const, min: { x: 0, y: 0, z: 0 }, max: { x: 4, y: 3, z: 1 } },
    { kind: 'stage' as const, min: { x: 4, y: 0, z: 0 }, max: { x: 6, y: 1, z: 1 } },
  ];
  const refs = [{ kind: 'box' as const, index: 0 }, { kind: 'box' as const, index: 1 }, { kind: 'spawn' as const, index: 0 }];
  const built = () => { const e = editor(); e.addBoxes(boxes); e.addSpawn(0, { x: 2, y: 3, z: 0.5 }, 0); return e; };

  it('move, delete and undo as one step', () => {
    const e = built();
    expect(e.moveItems(refs, { x: 1.1, y: 0.5, z: 0 })).toBeNull();
    expect(e.map.boxes[1]!.min).toEqual({ x: 5, y: 0.5, z: 0 });
    expect(e.map.spawns[0]).toMatchObject({ x: 3, y: 3.5 });
    e.undo();
    expect(e.map.boxes).toEqual(boxes);
    expect(e.removeItems(refs)).toBeNull();
    expect(e.map.boxes.length + e.map.spawns.length).toBe(0);
    e.undo();
    expect(e.map.boxes).toEqual(boxes);
  });

  it('four quarter turns bring everything back, and one swaps the sides', () => {
    const e = built();
    const before = structuredClone(e.map);
    e.turnItems(refs);
    const b = e.map.boxes[0]!;
    expect([b.max.x - b.min.x, b.max.z - b.min.z]).toEqual([1, 4]);
    expect(e.map.spawns[0]!.yaw).toBeCloseTo(-Math.PI / 2);
    e.turnItems(refs); e.turnItems(refs); e.turnItems(refs);
    const size = (m: typeof before) => m.boxes.map((x) => [x.max.x - x.min.x, x.max.y - x.min.y, x.max.z - x.min.z]);
    expect(size(e.map)).toEqual(size(before));
    // The middle of a 6 x 1 group is off the grid, so it may settle one half-cell away, never more.
    expect(Math.abs(e.map.boxes[0]!.min.x - before.boxes[0]!.min.x)).toBeLessThanOrEqual(0.5);
  });

  it('colours boxes, and refuses anything that is not a colour', () => {
    const e = built();
    expect(e.setColour(refs, '#c83030')).toBeNull();
    expect(e.map.boxes.map((b) => b.colour)).toEqual(['#c83030', '#c83030']);
    expect(e.setColour(refs, 'url(x)')).toMatch(/colour/);
  });

  it('each team has one flag: placing it again moves it', () => {
    const e = editor();
    e.setFlag(0, { x: -5, z: 0 });
    e.setFlag(1, { x: 5, z: 0 });
    e.setFlag(0, { x: -8, y: 1, z: 2 });
    expect(e.map.flags).toHaveLength(2);
    expect(e.map.flags!.find((f) => f.team === 0)).toEqual({ team: 0, x: -8, y: 1, z: 2 });
    expect(e.pasteItems(e.copyItems([{ kind: 'flag', index: 0 }]), { x: 1, y: 0, z: 0 })).toMatch(/only one/);
  });

  it('pulling a face moves that face alone and never turns the box inside out', () => {
    const b = boxes[0]!;
    expect(resizeFace(b, 'x', -1, 1.1, 0.25)).toMatchObject({ min: { x: -1 }, max: { x: 4 } });
    expect(resizeFace(b, 'y', 1, -99, 0.25).max.y).toBe(0.25);
  });
});

describe('drawing', () => {
  const at = (x: number, z: number, y = 0) => ({ x, y, z });
  const north = { x: 0, z: -1 };

  it('a wall follows the drag, a block fills it, and both stand on what was pressed', () => {
    const [w] = drawnBoxes('wall', at(0, 0), at(6, 1), north, 30);
    expect(w).toMatchObject({ min: { x: 0, y: 0, z: -0.25 }, max: { x: 6, y: 4, z: 0.25 } });
    const [b] = drawnBoxes('obstacle', at(3, 3, 1), at(1, 2, 1), north, 30);
    expect(b).toMatchObject({ min: { x: 1, y: 1, z: 2 }, max: { x: 3, y: 2.25, z: 3 } });
  });

  it('every tool makes valid boxes from a click and a drag either way', () => {
    for (const tool of ['wall', 'obstacle', 'stage', 'bleacher', 'stairs'] as const) {
      for (const to of [at(0, 0), at(5, 0), at(-5, 1), at(0.25, -6), at(3, 3)]) {
        const e = editor();
        expect(e.addBoxes(drawnBoxes(tool, at(0, 0), to, north, 30))).toBeNull();
        expect(e.map.boxes.length).toBeGreaterThan(0);
      }
    }
  });

  it('stairs climb the way you drag, in steps a player can walk up', () => {
    const s = drawnBoxes('stairs', at(0, 0), at(-4, 0), north, 30);
    expect(s).toHaveLength(8);
    expect(s[7]).toMatchObject({ min: { x: -4 }, max: { y: 2 } });
    s.forEach((b, i) => expect(b.max.y - (s[i - 1]?.max.y ?? 0)).toBeLessThanOrEqual(0.35));
  });
});

describe('problems', () => {
  it('a court warns of a spawn over the line; an open arena does not', () => {
    const e = editor();
    e.addSpawn(0, { x: 5, z: 0 });
    e.addSpawn(1, { x: 8, z: 0 });
    e.addBallSpawn({ x: 0, z: 0 });
    expect(problemsOf(e.map)).toEqual([]);
    e.setOpen(false);
    expect(problemsOf(e.map).map((p) => p.ref)).toEqual([{ kind: 'spawn', index: 0 }]);
  });

  it('finds a spawn inside a box, but not one standing on it', () => {
    const e = editor();
    e.addBoxes([{ kind: 'stage', min: { x: -1, y: 0, z: -1 }, max: { x: 1, y: 1, z: 1 } }]);
    e.addSpawn(2, { x: 0, z: 0 });
    e.addBallSpawn({ x: 5, z: 0 });
    expect(problemsOf(e.map)[0]?.text).toMatch(/inside a box/);
    e.changeSpawn(0, { y: 1 });
    expect(problemsOf(e.map)).toEqual([]);
  });
});

describe('nudge', () => {
  it('goes away from the camera on the grid axis nearest its heading', () => {
    expect(nudgeOffset('ArrowUp', 0.2, -0.9, 0.25)).toEqual({ x: 0, y: 0, z: -0.25 });
    expect(nudgeOffset('ArrowRight', 0.2, -0.9, 0.25)).toEqual({ x: 0.25, y: 0, z: 0 });
    expect(nudgeOffset('a', 0, 1, 1)).toBeUndefined();
  });
});
