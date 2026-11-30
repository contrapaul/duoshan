import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildSigns, disposeSigns } from './signs';
import { MAP_LIMITS, mapFromArena } from '../sim/map';
import { ARENAS } from '../sim/arena';
import { validateMap } from '../sim/map';
import type { MapDoc, SignDef } from '../sim/map';

function sign(over: Partial<SignDef> = {}): SignDef {
  return { id: 's1', image: 'img1', x: 1, y: 2, z: 3, yaw: 0, width: 4, height: 2, ...over };
}

function mapWith(signs: SignDef[]): Pick<MapDoc, 'signs' | 'images'> {
  return { signs, images: { img1: 'data:image/png;base64,iVBORw0KGgo=' } };
}

describe('buildSigns', () => {
  it('makes one mesh per sign, capped at MAP_LIMITS.signs', () => {
    const signs = Array.from({ length: 40 }, (_, i) => sign({ id: `s${i}` }));
    const group = buildSigns(mapWith(signs));
    expect(group.children.length).toBe(32);
  });

  it('positions the mesh at the sign centre', () => {
    const group = buildSigns(mapWith([sign({ x: 1, y: 2, z: 3 })]));
    const m = group.children[0] as THREE.Mesh;
    expect(m).toBeDefined();
    expect(m.position.toArray()).toEqual([1, 2, 3]);
    m.updateMatrixWorld(true);
    const geo = m.geometry as THREE.PlaneGeometry;
    expect(geo.parameters.width).toBe(4);
    expect(geo.parameters.height).toBe(2);
  });

  it('names meshes sign:<id>', () => {
    const group = buildSigns(mapWith([sign({ id: 'alpha' })]));
    expect(group.children[0]!.name).toBe('sign:alpha');
  });

  it('faces +x at yaw 0, -z at yaw PI/2, -x at yaw PI', () => {
    for (const [yaw, expected] of [[0, [1, 0, 0]], [Math.PI / 2, [0, 0, -1]], [Math.PI, [-1, 0, 0]]] as const) {
      const group = buildSigns(mapWith([sign({ yaw })]));
      const m = group.children[0] as THREE.Mesh;
      m.updateMatrixWorld(true);
      const dir = new THREE.Vector3();
      m.getWorldDirection(dir);
      expect(dir.x).toBeCloseTo(expected[0], 5);
      expect(dir.y).toBeCloseTo(0, 5);
      expect(dir.z).toBeCloseTo(expected[2], 5);
    }
  });

  it('skips a sign whose image is missing', () => {
    const group = buildSigns({ signs: [sign({ image: 'nope' })], images: {} });
    expect(group.children.length).toBe(0);
  });

  it('fixtures stay valid for validateMap', () => {
    const doc = mapFromArena(ARENAS[1]!);
    doc.images.img1 = 'data:image/png;base64,iVBORw0KGgo=';
    doc.signs = [
      { id: 'a', image: 'img1', x: -13, y: 4, z: 0, yaw: 0, width: 4, height: 2 },
      { id: 'b', image: 'img1', x: 13, y: 4, z: 0, yaw: Math.PI, width: 4, height: 2 },
    ];
    const result = validateMap(doc);
    expect(result.ok).toBe(true);
  });
});

describe('signs review fixes', () => {
  it('a sign with a missing picture does not take a slot under the cap', () => {
    const images = { a: 'data:image/png;base64,AAAA' };
    const signs = [{ id: 'bad', image: 'nope', x: 0, y: 2, z: 0, yaw: 0, width: 1, height: 1 },
      ...Array.from({ length: MAP_LIMITS.signs }, (_, i) => ({ id: `s${i}`, image: 'a', x: 0, y: 2, z: 0, yaw: 0, width: 1, height: 1 }))];
    expect(buildSigns({ signs, images }).children).toHaveLength(MAP_LIMITS.signs);
  });

  it('disposeSigns empties the group', () => {
    const g = buildSigns({ signs: [{ id: 's', image: 'a', x: 0, y: 2, z: 0, yaw: 0, width: 1, height: 1 }], images: { a: 'data:image/png;base64,AAAA' } });
    disposeSigns(g);
    expect(g.children).toHaveLength(0);
  });
});
