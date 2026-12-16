/**
 * Arrow keys nudge the selection. From the dart repo (src/editor/nudge.ts).
 * Up and Down move it away from and toward the camera, Left and Right across,
 * PageUp and PageDown up and down. "Away" is the grid axis nearest the
 * camera's heading, so a nudge always stays on the grid.
 */
import type { Offset } from './doc';

export function nudgeOffset(key: string, forwardX: number, forwardZ: number, step: number): Offset | undefined {
  if (key === 'PageUp') return { x: 0, y: step, z: 0 };
  if (key === 'PageDown') return { x: 0, y: -step, z: 0 };
  // Looking straight down counts as facing -z.
  const alongX = Math.abs(forwardX) > Math.abs(forwardZ);
  const fx = alongX ? Math.sign(forwardX) : 0;
  const fz = alongX ? 0 : forwardZ === 0 ? -1 : Math.sign(forwardZ);
  switch (key) {
    case 'ArrowUp': return { x: fx * step + 0, y: 0, z: fz * step + 0 };
    case 'ArrowDown': return { x: -fx * step + 0, y: 0, z: -fz * step + 0 };
    case 'ArrowRight': return { x: -fz * step + 0, y: 0, z: fx * step + 0 };
    case 'ArrowLeft': return { x: fz * step + 0, y: 0, z: -fx * step + 0 };
    default: return undefined;
  }
}
