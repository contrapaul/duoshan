import { describe, expect, it } from 'vitest';
import { ARENAS } from './arena';
import { createGame } from './game';
import { MAP_LIMITS, MAP_VERSION, mapFromArena, toArena, validateMap, type MapDoc } from './map';

function sample(): MapDoc {
  const m = mapFromArena(ARENAS[1]!);
  m.spawns = [{ team: 0, x: -5, z: 1, yaw: 0 }, { team: 1, x: 5, z: -1, yaw: Math.PI }];
  m.images = { logo: 'data:image/png;base64,iVBORw0KGgo=' };
  m.signs = [{ id: 'sign-1', image: 'logo', x: 0, y: 4, z: -8.95, yaw: 0, width: 3, height: 1.5 }];
  return m;
}

describe('map format', () => {
  it('every built-in arena is a valid map', () => {
    for (const a of ARENAS) expect(validateMap(mapFromArena(a))).toEqual({ ok: true, map: mapFromArena(a) });
  });

  it('accepts spawns, signs and images, and survives a JSON round trip', () => {
    const m = sample();
    const r = validateMap(JSON.parse(JSON.stringify(m)));
    expect(r.ok).toBe(true);
  });

  it('the referee copy carries collision and spawns but no images or signs', () => {
    const a = toArena(sample());
    expect(a.spawns).toHaveLength(2);
    expect(JSON.stringify(a)).not.toContain('data:image');
    expect('signs' in a).toBe(false);
  });

  it('a game on a map uses its spawn points and facing', () => {
    const s = createGame({ seed: 1, teamSize: 2, arena: toArena(sample()) });
    const blue = s.players.filter((p) => p.team === 0);
    for (const p of blue) { expect(p.pos.x).toBe(-5); expect(p.pos.z).toBe(1); expect(p.yaw).toBe(0); }
    const red = s.players.find((p) => p.team === 1)!;
    expect(red.yaw).toBe(Math.PI);
  });

  it('refuses bad maps with every error, not just the first', () => {
    const m = sample() as unknown as Record<string, unknown>;
    m.version = 99;
    (m.boxes as unknown[]).push({ kind: 'lava', min: { x: 0, y: 0, z: 0 }, max: { x: -1, y: 1, z: 1 } });
    (m.signs as { image: string }[])[0]!.image = 'missing';
    (m.spawns as { x: number }[])[0]!.x = 999;
    const r = validateMap(m);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors.length).toBeGreaterThanOrEqual(4);
    expect(r.errors.join('\n')).toMatch(/version/);
    expect(r.errors.join('\n')).toMatch(/kind/);
    expect(r.errors.join('\n')).toMatch(/missing/);
    expect(r.errors.join('\n')).toMatch(/spawn/);
  });

  it('enforces the caps on boxes and image size', () => {
    const m = sample();
    m.images.big = 'data:image/png;base64,' + 'A'.repeat(MAP_LIMITS.imageChars);
    const r = validateMap(m);
    expect(r.ok).toBe(false);
    const many = mapFromArena(ARENAS[0]!);
    many.boxes = Array.from({ length: MAP_LIMITS.boxes + 1 }, () => ({ kind: 'obstacle' as const, min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 } }));
    expect(validateMap(many).ok).toBe(false);
  });

  it('refuses images that are not inline pictures (nothing is fetched from another host)', () => {
    const m = sample();
    m.images.logo = 'https://example.com/a.png';
    expect(validateMap(m).ok).toBe(false);
  });

  it('stamps the current version', () => {
    expect(mapFromArena(ARENAS[0]!).version).toBe(MAP_VERSION);
  });
});

describe('open arenas, ball starts and flags', () => {
  it('reach the referee, and older maps are unchanged by them', () => {
    const m: MapDoc = { ...sample(), open: true, bare: true, ballSpawns: [{ x: 1, y: 1, z: 1 }], flags: [{ team: 0, x: -5, z: 0 }, { team: 1, x: 5, z: 0 }] };
    expect(validateMap(m).ok).toBe(true);
    expect(toArena(m)).toMatchObject({ open: true, bare: true, ballSpawns: m.ballSpawns, flags: m.flags });
    expect(Object.keys(toArena(sample())).sort()).toEqual(['bounds', 'boxes', 'court', 'id', 'name', 'spawns']);
  });

  it('are refused when broken', () => {
    const bad = (patch: object) => validateMap({ ...sample(), ...patch });
    expect(bad({ open: 'yes' }).ok).toBe(false);
    expect(bad({ ballSpawns: [{ x: 999, z: 0 }] }).ok).toBe(false);
    expect(bad({ ballSpawns: [{ x: 0, y: -1, z: 0 }] }).ok).toBe(false);
    expect(bad({ flags: [{ team: 2, x: 0, z: 0 }] }).ok).toBe(false);
    expect(bad({ spawns: [{ team: 3, x: 0, z: 0, yaw: 0 }] }).ok).toBe(false);
  });
});
