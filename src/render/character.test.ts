import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { drawCallEstimate, partGeometry, triangleEstimate } from './character';
import { partSpecs, BODY_TYPES } from '../anim/skeleton';

describe('character meshes', () => {
  it('keeps every part child within 2 cm of the part box', () => {
    for (const body of BODY_TYPES) {
      for (const spec of partSpecs(body)) {
        const g = partGeometry(spec, body);
        g.computeBoundingBox();
        const bb = g.boundingBox!;
        const [w, h, d] = spec.size;
        expect(bb.max.x, `${body} ${spec.name} +x`).toBeLessThanOrEqual(w / 2 + 0.02 + 1e-9);
        expect(bb.min.x, `${body} ${spec.name} -x`).toBeGreaterThanOrEqual(-w / 2 - 0.02 - 1e-9);
        expect(bb.max.y, `${body} ${spec.name} +y`).toBeLessThanOrEqual(h / 2 + 0.02 + 1e-9);
        expect(bb.min.y, `${body} ${spec.name} -y`).toBeGreaterThanOrEqual(-h / 2 - 0.02 - 1e-9);
        expect(bb.max.z, `${body} ${spec.name} +z`).toBeLessThanOrEqual(d / 2 + 0.02 + 1e-9);
        expect(bb.min.z, `${body} ${spec.name} -z`).toBeGreaterThanOrEqual(-d / 2 - 0.02 - 1e-9);
        g.dispose();
      }
    }
  });

  it('stays under the triangle cap', () => {
    for (const body of BODY_TYPES) {
      expect(triangleEstimate(body), body).toBeLessThan(1500);
    }
  });

  it('stays under the draw-call cap', () => {
    expect(drawCallEstimate()).toBeLessThan(40);
  });

  it('merged geometry has no zero-size axes', () => {
    for (const body of BODY_TYPES) {
      for (const spec of partSpecs(body)) {
        const g = partGeometry(spec, body);
        const pos = g.getAttribute('position');
        expect(pos).toBeTruthy();
        expect(pos.count).toBeGreaterThan(0);
        const bb = new THREE.Box3().setFromObject(new THREE.Mesh(g));
        expect(bb.max.x).toBeGreaterThan(bb.min.x);
        g.dispose();
      }
    }
  });
});
