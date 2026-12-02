/**
 * Snapshot interpolation for online play. Pure: no DOM.
 *
 * Snapshots arrive about 30 times a second, but not evenly: on real networks
 * some are 100 to 300 ms late and then several arrive at once. Drawing each one
 * as it lands makes everything freeze and jump. Instead the client keeps a short
 * buffer and draws other players and balls slightly in the past, blending
 * between the two snapshots either side of that moment. The delay adapts to how
 * late snapshots have recently been.
 */
import { TICK_HZ } from '../sim/tuning';
import type { Snapshot } from './snapshot';

const TICK_MS = 1000 / TICK_HZ;
/** The referee sends a snapshot every 2 ticks. */
const SNAP_MS = 2 * TICK_MS;
export const MIN_DELAY_MS = 50;
export const MAX_DELAY_MS = 300;
/** A body that moves further than this between two snapshots teleported (round reset): don't slide it. */
const TELEPORT_M = 2;

export interface Frame {
  /** Older snapshot: the render state. */
  a: Snapshot;
  /** Newer snapshot to blend toward (may equal a). */
  b: Snapshot;
  /** Blend 0..1 from a to b. */
  t: number;
  /** The server tick being drawn (fractional). */
  tick: number;
}

export class SnapBuffer {
  private snaps: Snapshot[] = [];
  /** Local arrival time minus server send time, at its lowest recently (ms). */
  private offset = NaN;
  /** How late snapshots have recently arrived beyond the best case (ms). */
  private late = 0;
  private delay = 100;
  /** The server tick being drawn; advances smoothly. */
  private drawn = NaN;

  get newest(): Snapshot | undefined {
    return this.snaps[this.snaps.length - 1];
  }

  get delayMs(): number {
    return this.delay;
  }

  push(snap: Snapshot, nowMs: number): void {
    const last = this.newest;
    if (last && snap.tick <= last.tick) return; // duplicate or out of order
    this.snaps.push(snap);
    if (this.snaps.length > 60) this.snaps.shift();
    const o = nowMs - snap.tick * TICK_MS;
    if (Number.isNaN(this.offset) || o < this.offset) this.offset = o;
    else this.offset += (o - this.offset) * 0.002; // follow slow clock drift upward
    const late = o - this.offset;
    // Rise at once to a new worst case, then forget it over several seconds.
    this.late = late > this.late ? late : this.late * 0.995 + late * 0.005;
  }

  /** What to draw at local time `nowMs`. `dtMs` is the frame time since the last call. */
  frame(nowMs: number, dtMs: number): Frame | undefined {
    if (this.snaps.length === 0) return undefined;
    this.delay = Math.min(MAX_DELAY_MS, Math.max(MIN_DELAY_MS, SNAP_MS + this.late));
    const target = (nowMs - this.offset - this.delay) / TICK_MS;
    // The drawn time never skips: it runs a little slower or faster than real
    // time to reach the target, and waits (rather than guessing) when no newer
    // snapshot has arrived. Only a big gap (a stall of half a second) snaps.
    if (Number.isNaN(this.drawn) || Math.abs(target - this.drawn) > 30) this.drawn = target;
    else this.drawn += (dtMs / TICK_MS) * Math.min(1.25, Math.max(0.75, 1 + (target - this.drawn) * 0.1));
    const s = this.snaps;
    this.drawn = Math.min(this.drawn, s[s.length - 1]!.tick);
    const tick = this.drawn;
    // Drop snapshots that are entirely in the past (keep the one just before `tick`).
    while (s.length > 2 && s[1]!.tick <= tick) s.shift();
    const a = s[0]!;
    if (tick <= a.tick || s.length === 1) return { a, b: a, t: 0, tick };
    const b = s[1]!;
    return { a, b, t: Math.min(1, (tick - a.tick) / (b.tick - a.tick)), tick };
  }
}

export interface Placed { x: number; y: number; z: number; yaw: number }

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return a + d * t;
}

function blend(pa: { x: number; y: number; z: number }, pb: { x: number; y: number; z: number }, t: number): { x: number; y: number; z: number } {
  if (Math.hypot(pb.x - pa.x, pb.y - pa.y, pb.z - pa.z) > TELEPORT_M) return t < 0.5 ? pa : pb;
  return { x: lerp(pa.x, pb.x, t), y: lerp(pa.y, pb.y, t), z: lerp(pa.z, pb.z, t) };
}

/** Player positions and facing at the frame's moment, indexed by player id. */
export function placePlayers(f: Frame): Placed[] {
  const out: Placed[] = [];
  for (const pa of f.a.players) {
    const pb = f.b.players.find((q) => q.id === pa.id) ?? pa;
    out[pa.id] = { ...blend(pa, pb, f.t), yaw: lerpAngle(pa.yaw, pb.yaw, f.t) };
  }
  return out;
}

/** Ball positions at the frame's moment, indexed by ball id. */
export function placeBalls(f: Frame): { x: number; y: number; z: number }[] {
  const out: { x: number; y: number; z: number }[] = [];
  for (const ba of f.a.balls) {
    const bb = f.b.balls.find((q) => q.id === ba.id) ?? ba;
    out[ba.id] = blend(ba, bb, f.t);
  }
  return out;
}

/**
 * Referee events wait here until the snapshot being drawn includes them. They
 * are sent the tick they happen, before that tick's snapshot, so they are
 * tagged one tick after the newest snapshot received; any later snapshot
 * already shows their effect. Playing a knockout earlier would find the player
 * still standing in the drawn state, and the view would drop the new ragdoll.
 */
export class EventQueue<E> {
  private q: { tick: number; events: E[] }[] = [];

  push(newestTick: number, events: E[]): void {
    this.q.push({ tick: newestTick + 1, events });
  }

  /** Event batches the drawn snapshot (`drawnTick`) has reached, oldest first. */
  due(drawnTick: number): E[][] {
    const out: E[][] = [];
    while (this.q.length > 0 && this.q[0]!.tick <= drawnTick) out.push(this.q.shift()!.events);
    return out;
  }
}
