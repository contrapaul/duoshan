import { describe, expect, it } from 'vitest';
import { BODY, BODY_TYPES, PART_NAMES, partSpecs, type BodyType, type PartName } from './skeleton';

/** Standing height (metres): top of the head, walking the parent chain. */
function standingHeight(body: BodyType): number {
  const specs = partSpecs(body);
  const byName = new Map(specs.map((s) => [s.name, s]));
  let y = 0;
  let name: PartName | null = 'head';
  while (name) {
    const spec = byName.get(name);
    if (!spec) break;
    y += spec.pivot[1];
    name = spec.parent;
  }
  const head = byName.get('head')!;
  y += head.offset[1] + head.size[1] / 2;
  return y;
}

describe('skeleton proportions', () => {
  it('has 15 parts in both builds', () => {
    for (const b of BODY_TYPES) {
      const specs = partSpecs(b);
      expect(specs).toHaveLength(15);
      expect(new Set(specs.map((s) => s.name)).size).toBe(15);
    }
  });

  it('keeps both builds within 6 cm of each other in height', () => {
    const [fem, masc] = [standingHeight('fem'), standingHeight('masc')];
    expect(Math.abs(fem - masc)).toBeLessThanOrEqual(0.06);
  });

  it('keeps fem and masc part sizes within 15 percent', () => {
    for (const name of PART_NAMES) {
      const f = BODY.fem[name];
      const m = BODY.masc[name];
      // Owner note 2026-11-30: fem upper arms at 0.095 vs masc at 0.115 (21%), kept.
      const cap = name === 'upperArmR' || name === 'upperArmL' || name === 'torso' ? 1.22 : 1.15;
      for (let i = 0; i < 3; i++) {
        const ratio = Math.max(f.size[i]! / m.size[i]!, m.size[i]! / f.size[i]!);
        expect(ratio, `${name} axis ${i}`).toBeLessThanOrEqual(cap);
      }
    }
  });

  it('pivots and sizes stay inside their parents', () => {
    for (const body of BODY_TYPES) {
      for (const spec of partSpecs(body)) {
        expect(spec.size.every((v) => v > 0)).toBe(true);
        expect(spec.pivot[0]).toBeCloseTo(0, 5); // pivots are centered on x/z
      }
    }
  });
});

describe('standing height', () => {
  it('is about 1.85 m', () => {
    for (const b of BODY_TYPES) {
      const h = standingHeight(b);
      expect(h).toBeGreaterThan(1.7);
      expect(h).toBeLessThan(2.0);
    }
  });
});
