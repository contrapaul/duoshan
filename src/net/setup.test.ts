import { describe, expect, it } from 'vitest';
import { newMap } from '../editor/doc';
import { FULL_COURT } from '../sim/arena';
import { createGame } from '../sim/game';
import { MAP_LIMITS, mapFromArena, toArena } from '../sim/map';
import { MAX_ROOM_REQUEST, roomSetup } from './protocol';

const open = () => ({ ...newMap(), flags: [{ team: 0 as const, x: -9, z: 0 }, { team: 1 as const, x: 9, z: 0 }] });

describe('room setup', () => {
  it('plays Classic in Classic Gym when nothing is asked for', () => {
    expect(roomSetup({})).toEqual({ ok: true, setup: { mode: 'classic' } });
  });

  it('takes an open map with any mode it can play, without its pictures', () => {
    const map = { ...open(), images: { a: 'data:image/png;base64,AAAA' }, signs: [{ id: 's', image: 'a', x: 0, y: 1, z: 0, yaw: 0, width: 1, height: 1 }] };
    for (const mode of ['classic', 'ffa', 'ctf'] as const) {
      const r = roomSetup({ mode, map });
      if (!r.ok) throw new Error(r.error);
      expect(JSON.stringify(r.setup)).not.toContain('data:image');
      expect(createGame({ seed: 1, teamSize: 2, ...r.setup }).mode).toBe(mode);
    }
  });

  it('refuses bad maps and modes the map cannot play', () => {
    expect(roomSetup({ map: { boxes: 'no' } }).ok).toBe(false);
    expect(roomSetup({ mode: 'nonsense' }).ok).toBe(false);
    expect(roomSetup({ mode: 'ffa' }).ok).toBe(false);
    expect(roomSetup({ mode: 'ffa', map: mapFromArena(FULL_COURT) }).ok).toBe(false);
    expect(roomSetup({ mode: 'ctf', map: { ...open(), flags: [] } }).ok).toBe(false);
  });

  it('fits a map at every limit into one request', () => {
    const map = open();
    const c = 12.345;
    map.boxes = Array.from({ length: MAP_LIMITS.boxes }, () => ({ kind: 'obstacle' as const, colour: '#a1b2c3', min: { x: -c, y: c, z: -c }, max: { x: c, y: c + 1.001, z: c } }));
    map.spawns = Array.from({ length: 48 }, (_, i) => ({ team: (i % 3) as 0 | 1 | 2, x: c, y: c, z: -c, yaw: 3.141592653589793 }));
    expect(JSON.stringify({ teamSize: 2, mode: 'ctf', map: mapFromArena(toArena(map)) }).length).toBeLessThan(MAX_ROOM_REQUEST);
  });
});
