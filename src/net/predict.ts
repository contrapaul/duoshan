/**
 * Client-side prediction of your own player in online play. Pure: no DOM.
 *
 * Your movement and actions (charge, block, pickup, catch) run locally every
 * tick through the sim's own code (`stepOwnPlayer`), so they respond at once
 * instead of a round trip later.
 * Each snapshot says which of your inputs the referee has applied (the ack).
 * The predictor restarts from the referee's position at that input, replays
 * the inputs sent since, and eases out any small difference so a correction
 * never shows as a jump. The referee stays authoritative.
 */
import { ballUnderfoot, findPickup, stepOwnPlayer } from '../sim/game';
import { DT, PLAYER } from '../sim/tuning';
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
type Wire = Pick<Player, 'pos' | 'vel' | 'onGround' | 'crouching' | 'sprinting' | 'life' | 'stamina' | 'tripT' | 'action' | 'held' | 'slideT' | 'diveT'>;

function clone(p: Player): Player {
  return structuredClone(p);
}

export class LocalPredictor {
  private self: Player | undefined;
  private acc = 0;
  /** Your position one tick ago, so frames between ticks can be drawn between the two. */
  private prevPos: Vec3 = { x: 0, y: 0, z: 0 };
  private sent: Sent[] = [];
  private offset = { x: 0, y: 0, z: 0 };
  /** How far the last snapshot moved your prediction, metres (the on-screen "fix" readout). */
  lastCorrection = 0;
  /**
   * The aim you released when the prediction threw: shown (with the ball in
   * hand) until the referee's throw arrives, so the arm does not drop first.
   */
  thrownFrom: Player['action'] | undefined;
  /** The ball the prediction threw: still loose or held in the referee's last word, so it must not be picked up again. */
  private thrownBall = -1;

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

  /** Like `display`, but `alpha` (0..1) of the way from the last tick to this one: smooth at any frame rate. */
  displayAt(alpha: number): Vec3 | undefined {
    const d = this.display;
    if (!d) return undefined;
    const p = this.self!.pos, q = this.prevPos, k = 1 - alpha;
    return { x: d.x + (q.x - p.x) * k, y: d.y + (q.y - p.y) * k, z: d.z + (q.z - p.z) * k };
  }

  /**
   * One frame: the input just sent (with its seq) moves the predicted player
   * by `dt` real seconds, in whole sim ticks. `ctx` supplies phase, arena and
   * time scale (the newest snapshot's state).
   */
  advance(ctx: GameState, seq: number, input: PlayerInput, dt: number): void {
    const p = this.self;
    if (!p) return;
    this.prevPos = { ...p.pos };
    this.acc = this.run(ctx, p, input, dt, this.acc);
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
    const grabbing = base.action.kind === 'pickup' ? base.action.ballId : undefined;
    base.action = structuredClone(server.action);
    // The wire does not say which ball is being picked up.
    if (base.action.kind === 'pickup' && base.action.ballId < 0) {
      base.action.ballId = grabbing ?? (ballUnderfoot(ctx, base) ?? findPickup(ctx, base))?.id ?? -1;
    }
    base.held = server.held;
    if (server.held < 0) this.thrownFrom = undefined;
    this.thrownBall = -1; // the replay sets it again if the throw is still on its way
    if (server.slideT <= 0) base.slideT = 0;
    else if (base.slideT <= 0) base.slideT = server.slideT;
    if (server.diveT <= 0) base.diveT = 0;
    else if (base.diveT <= 0) {
      // A dive we did not predict: take its direction from the referee's velocity.
      base.diveT = server.diveT;
      const v = Math.hypot(server.vel.x, server.vel.z) || 1;
      base.forceVel = { x: (server.vel.x / v) * PLAYER.diveSpeed, y: 0, z: (server.vel.z / v) * PLAYER.diveSpeed };
    }
    // Replay everything sent after the ack.
    if (i >= 0) this.sent.splice(0, i + 1);
    else this.sent = this.sent.filter((s) => s.seq > ack);
    for (const s of this.sent) {
      acc = this.run(ctx, base, s.input, s.dt, acc);
      s.after = clone(base);
      s.acc = acc;
    }
    // The correction moves the last tick too, so drawing between ticks stays smooth.
    const old = this.self?.pos ?? base.pos;
    this.prevPos = this.self
      ? { x: this.prevPos.x + base.pos.x - old.x, y: this.prevPos.y + base.pos.y - old.y, z: this.prevPos.z + base.pos.z - old.z }
      : { ...base.pos };
    this.self = base;
    this.acc = acc;
    if (!before) return;
    const ox = before.x - base.pos.x, oy = before.y - base.pos.y, oz = before.z - base.pos.z;
    this.lastCorrection = Math.hypot(ox, oy, oz);
    if (Math.hypot(ox, oy, oz) > SNAP_M || base.life !== 'active') this.offset = { x: 0, y: 0, z: 0 };
    else this.offset = { x: ox, y: oy, z: oz };
  }

  /** Step `p` by `dt` seconds of real time in whole ticks; returns the leftover. */
  private run(ctx: GameState, p: Player, input: PlayerInput, dt: number, acc: number): number {
    acc += dt;
    ctx.dt = DT * ctx.timeScale;
    while (acc >= DT) {
      const aim = p.action.kind === 'aim' && p.held >= 0 ? structuredClone(p.action) : undefined;
      const { balls } = ctx;
      const held = p.held;
      if (this.thrownBall >= 0) ctx.balls = balls.map((b) => (b.id === this.thrownBall ? { ...b, state: 'live' } : b));
      stepOwnPlayer(ctx, p, input);
      ctx.balls = balls;
      if (aim && p.held < 0) { this.thrownFrom = aim; this.thrownBall = held; }
      acc -= DT;
    }
    return acc;
  }
}
