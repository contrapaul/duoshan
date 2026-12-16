/**
 * Things that will play badly, though the map is valid (validateMap refuses
 * the rest as you work). Each names the thing to select. Idea from the dart
 * repo's Problems list.
 */
import { centerlineX } from '../sim/arena';
import type { MapDoc } from '../sim/map';
import { PLAYER } from '../sim/tuning';
import type { Ref } from './doc';

export interface Problem { text: string; ref?: Ref }

const TEAM = ['Blue', 'Red', 'Anyone'];

export function problemsOf(m: MapDoc): Problem[] {
  const out: Problem[] = [];
  const inBox = (x: number, y: number, z: number, r: number, h: number) =>
    m.boxes.some((b) => x > b.min.x - r && x < b.max.x + r && z > b.min.z - r && z < b.max.z + r && y < b.max.y - 0.01 && y + h > b.min.y + 0.01);

  m.spawns.forEach((s, index) => {
    const ref: Ref = { kind: 'spawn', index };
    const name = `${TEAM[s.team]} spawn ${index + 1}`;
    if (inBox(s.x, s.y ?? 0, s.z, PLAYER.radius, PLAYER.height)) out.push({ text: `${name} is inside a box`, ref });
    if (m.open) return;
    if (s.team === 2) out.push({ text: `${name} is ignored: only arenas with no centre line use it`, ref });
    else if ((s.x - centerlineX(m, s.z)) * (s.team === 0 ? -1 : 1) <= 0) out.push({ text: `${name} is over the centre line, so players there are out at once`, ref });
  });
  const count = (team: number) => m.spawns.filter((s) => s.team === team).length;
  if (m.open) {
    if (!m.spawns.length) out.push({ text: 'No spawn points: teams start in a row at each end' });
    else if (!count(2) && !count(0) !== !count(1)) out.push({ text: `${count(0) ? 'Red' : 'Blue'} has no spawn points and starts in a row at its end` });
    if (!m.ballSpawns?.length) out.push({ text: 'No ball starts: balls start in a row across the middle' });
  }
  (m.ballSpawns ?? []).forEach((p, index) => {
    if (inBox(p.x, p.y ?? 0, p.z, 0.1, 0.2)) out.push({ text: `Ball start ${index + 1} is inside a box`, ref: { kind: 'ball', index } });
  });
  (m.flags ?? []).forEach((p, index) => {
    if (inBox(p.x, p.y ?? 0, p.z, 0.1, 1)) out.push({ text: `${TEAM[p.team]} flag is inside a box`, ref: { kind: 'flag', index } });
  });
  if (m.flags?.length === 1) out.push({ text: `Only ${TEAM[m.flags[0]!.team]} has a flag: Capture the Flag needs both`, ref: { kind: 'flag', index: 0 } });
  const g = m.bounds;
  m.boxes.forEach((b, index) => {
    if (b.max.x <= g.minX || b.min.x >= g.maxX || b.max.z <= g.minZ || b.min.z >= g.maxZ) out.push({ text: `Box ${index + 1} is off the ground`, ref: { kind: 'box', index } });
  });
  return out;
}
