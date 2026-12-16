/**
 * What a drag on the ground (or on top of something) makes. Pure, so it is
 * tested headless. `a` is where the press landed and `b` where it is now, both
 * already on the grid.
 */
import type { Box } from '../sim/arena';
import { BOX_HEIGHT, STAIR, stairBoxes, type BoxKind } from './doc';

export type DrawTool = BoxKind | 'stairs';

/** Footprint of a plain click, in metres (x, z). */
const CLICK_SIZE: Record<BoxKind, [number, number]> = { wall: [4, 0.5], obstacle: [1, 1], stage: [3, 3], bleacher: [4, 1] };
const WALL_THICK = 0.5;
const CLICK_STAIRS = { steps: 4, width: 2 };

export interface Spot { x: number; y: number; z: number }

/** `heading` is the camera's direction on the ground: clicked stairs climb away from you. */
export function drawnBoxes(tool: DrawTool, a: Spot, b: Spot, heading: { x: number; z: number }, roof: number): Box[] {
  const dx = b.x - a.x, dz = b.z - a.z;
  const click = Math.abs(dx) < 0.01 && Math.abs(dz) < 0.01;
  const room = roof - a.y;
  if (room <= 0) return [];
  if (tool === 'stairs') {
    const along = click ? heading : { x: dx, z: dz };
    const alongX = Math.abs(along.x) >= Math.abs(along.z);
    const dir = alongX ? (along.x >= 0 ? 0 : 2) : along.z >= 0 ? 1 : 3;
    const steps = click ? CLICK_STAIRS.steps : Math.max(1, Math.round(Math.abs(alongX ? dx : dz) / STAIR.run));
    const across = alongX ? dz : dx;
    const width = click ? CLICK_STAIRS.width : Math.max(1, Math.abs(across));
    // A straight drag keeps its line in the middle of the flight.
    const mid = Math.abs(across) >= 1 ? across / 2 : 0;
    const from = { x: a.x + (alongX ? 0 : mid), y: a.y, z: a.z + (alongX ? mid : 0) };
    return stairBoxes(from, dir, width, Math.min(steps * STAIR.rise, Math.floor(room / STAIR.rise) * STAIR.rise));
  }
  let x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), z0 = Math.min(a.z, b.z), z1 = Math.max(a.z, b.z);
  if (click) {
    const [w, d] = CLICK_SIZE[tool];
    x0 -= w / 2; x1 += w / 2; z0 -= d / 2; z1 += d / 2;
  } else if (tool === 'wall') {
    // A wall follows the drag's longer direction.
    if (x1 - x0 >= z1 - z0) { z0 = a.z - WALL_THICK / 2; z1 = a.z + WALL_THICK / 2; }
    else { x0 = a.x - WALL_THICK / 2; x1 = a.x + WALL_THICK / 2; }
  } else {
    if (x1 - x0 < 0.25) x1 = x0 + 0.25;
    if (z1 - z0 < 0.25) z1 = z0 + 0.25;
  }
  return [{ kind: tool, min: { x: x0, y: a.y, z: z0 }, max: { x: x1, y: a.y + Math.min(BOX_HEIGHT[tool], room), z: z1 } }];
}
