/**
 * Client-side prediction of your own player in online play. Pure: no DOM.
 *
 * Your movement runs locally every frame through the sim's own movement code
 * (`stepOwnMovement`), so it responds at once instead of a round trip later.
 * Each snapshot says which of your inputs the referee has applied (the ack).
 * The predictor restarts from the referee's position at that input, replays
 * the inputs sent since, and eases out any small difference so a correction
 * never shows as a jump. The referee stays authoritative.
 */
import { stepOwnMovement } from '../sim/game';
import { DT } from '../sim/tuning';
import type { GameState, Player, PlayerInput } from '../sim/types';
import type { Vec3 } from '../sim/math';

/** A correction bigger than this is a teleport (respawn, round reset): snap, don't glide. */
const SNAP_M = 2;
/** How fast a correction fades (per second). */
const SMOOTH = 12;
/** Inputs kept for replay; older ones are dropped if acks stop coming. */
const MAX_PENDING = 180;

interface Sent {
  seq: number;
  input: PlayerInput;
  dt: number;
  /** The predicted player and tick remainder after this input. */
  after: Player;
  acc: number;
}

/** Fields the referee sends for every player each snapshot. */
type Wire = Pick<Player, 'pos' | 'vel' | 'onGround' | 'crouching' | 'sprinting' | 'life' | 'stamina' | 'tripT' | 'action' | 'held' | 'slideT'>;

function clone(p: Player): Player {
  return structuredClone(p);
}

export class LocalPredictor {
  private self: Player | undefined;
  private acc = 0;
  private sent: Sent[] = [];
  private offset = { x: 0, y: 0, z: 0 };
  /** How far the last snapshot moved your prediction, metres (the on-screen "fix" readout). */
  lastCorrection = 0;

  /** The predicted player, or undefined before the first snapshot. */
  get player(): Player | undefined {
    return this.self;
  }

  /** Where to draw yourself: the prediction plus any correction still fading out. */
  get display(): Vec3 | undefined {
    const p = this.self;
    if (!p) return undefined;
    return { x: p.pos.x + this.offset.x, y: p.pos.y + this.offset.y, z: p.pos.z + this.offset.z };
  }

  /**
   * One frame: the input just sent (with its seq) moves the predicted player
   * by `dt` real seconds, in whole sim ticks. `ctx` supplies phase, arena and
   * time scale (the newest snapshot's state).
   */
  advance(ctx: GameState, seq: number, input: PlayerInput, dt: number): void {
    const p = this.self;
    if (!p) return;
    this.acc = run(ctx, p, input, dt, this.acc);
    this.sent.push({ seq, input, dt, after: clone(p), acc: this.acc });
    if (this.sent.length > MAX_PENDING) this.sent.shift();
    const k = Math.exp(-SMOOTH * dt);
    this.offset.x *= k; this.offset.y *= k; this.offset.z *= k;
  }

  /** A new snapshot: `server` is your player as the referee has it, after input `ack`. */
  reconcile(ctx: GameState, server: Wire & Player, ack: number): void {
    const before = this.display;
    const i = this.sent.findIndex((s) => s.seq === ack);
    // Start from what we predicted at the acked input (it holds timers the
    // wire does not carry), corrected to the referee's wire fields.
    const base = i >= 0 ? clone(this.sent[i]!.after) : clone(server);
    let acc = i >= 0 ? this.sent[i]!.acc : 0;
    base.pos = { ...server.pos };
    base.vel = { ...server.vel };
    base.onGround = server.onGround;
    base.crouching = server.crouching;
    base.sprinting = server.sprinting;
    base.life = server.life;
    base.stamina = server.stamina;
    base.tripT = server.tripT;
    base.action = structuredClone(server.action);
    base.held = server.held;
    if (server.slideT <= 0) base.slideT = 0;
    else if (base.slideT <= 0) base.slideT = server.slideT;
    // Replay everything sent after the ack.
    if (i >= 0) this.sent.splice(0, i + 1);
    else this.sent = this.sent.filter((s) => s.seq > ack);
    for (const s of this.sent) {
      acc = run(ctx, base, s.input, s.dt, acc);
      s.after = clone(base);
      s.acc = acc;
    }
    this.self = base;
    this.acc = acc;
    if (!before) return;
    const ox = before.x - base.pos.x, oy = before.y - base.pos.y, oz = before.z - base.pos.z;
    this.lastCorrection = Math.hypot(ox, oy, oz);
    if (Math.hypot(ox, oy, oz) > SNAP_M || base.life !== 'active') this.offset = { x: 0, y: 0, z: 0 };
    else this.offset = { x: ox, y: oy, z: oz };
  }
}

/** Step `p` by `dt` seconds of real time in whole ticks; returns the leftover. */
function run(ctx: GameState, p: Player, input: PlayerInput, dt: number, acc: number): number {
  acc += dt;
  ctx.dt = DT * ctx.timeScale;
  while (acc >= DT) {
    stepOwnMovement(ctx, p, input);
    acc -= DT;
  }
  return acc;
}
