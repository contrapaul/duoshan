/**
 * One movement command per sim tick, both ends. Pure: no DOM, no Workers API.
 *
 * The client sends exactly one command for every sim tick of real time
 * (`CommandClock`), and the referee applies exactly one command per tick
 * (`CommandQueue`). So the referee moves you by the same steps the client
 * predicted, and an ack means the same position on both ends. Before this the
 * referee used whatever input arrived last on its own clock, and the
 * difference showed up as constant small corrections ("skating").
 */
import { DT } from '../sim/tuning';
import { NO_INPUT, type PlayerInput } from '../sim/types';
import { latch, NO_LATCH, withLatched, type Latched } from './protocol';

/** At most this many commands per frame, so a stalled tab does not flood the referee. */
const MAX_PER_FRAME = 6;
/**
 * Commands the referee holds before dropping the oldest. The queue grows by
 * itself to cover network jitter (a late packet makes the referee repeat the
 * last command once, and the backlog then stays queued); this caps the extra
 * delay that adds, at 133 ms.
 */
export const MAX_QUEUE = 8;
/**
 * Every this many ticks, if the queue never ran below 3 commands (this tick's
 * plus two spare), one is dropped: the jitter cushion shrinks back once the
 * network calms down, but keeps one spare command (16 ms) so a slightly late
 * packet does not starve it.
 */
export const SHRINK_TICKS = 60;
/**
 * With nothing queued the last command repeats (a late packet), but only this
 * many ticks (100 ms): after that the player stops moving, so a stalled or
 * hidden tab does not keep running across the court.
 */
export const MAX_REPEAT = 6;

/** Client side: turns render frames into one command per sim tick. */
export class CommandClock {
  private acc = 0;
  private pressed: Latched = NO_LATCH;

  /** How far into the next tick the last frame was, 0..1. */
  get alpha(): number {
    return this.acc / DT;
  }

  /** Called once per render frame with the frame's input; returns the commands to send now. */
  frame(dt: number, input: PlayerInput): PlayerInput[] {
    // A click between two ticks still reaches the next command.
    this.pressed = latch(this.pressed, input);
    this.acc += dt;
    const out: PlayerInput[] = [];
    while (this.acc >= DT && out.length < MAX_PER_FRAME) {
      this.acc -= DT;
      out.push(withLatched(input, this.pressed));
      this.pressed = NO_LATCH;
    }
    if (out.length === MAX_PER_FRAME) this.acc = 0;
    return out;
  }
}

/** Referee side: one player's queued commands. */
export class CommandQueue {
  private queue: { seq: number; input: PlayerInput }[] = [];
  private last = -1;
  private input: PlayerInput = NO_INPUT;
  /** Presses from dropped commands, carried into the next applied one. */
  private dropped: Latched = NO_LATCH;
  private minDepth = Infinity;
  private ticks = 0;
  private starved = 0;
  /** Seq of the newest command applied: sent back as the ack. */
  applied = -1;

  push(seq: number, input: PlayerInput): void {
    if (seq <= this.last) return; // duplicate or out of order
    this.last = seq;
    this.queue.push({ seq, input });
  }

  /** The command for this tick. With nothing queued, the last one repeats (see MAX_REPEAT). */
  next(): PlayerInput {
    this.minDepth = Math.min(this.minDepth, this.queue.length);
    if (++this.ticks >= SHRINK_TICKS) {
      if (this.minDepth >= 3) this.drop();
      this.ticks = 0;
      this.minDepth = Infinity;
    }
    while (this.queue.length > MAX_QUEUE) this.drop();
    const c = this.queue.shift();
    if (!c) return ++this.starved > MAX_REPEAT ? { ...this.input, moveX: 0, moveZ: 0, jump: false } : this.input;
    this.starved = 0;
    this.applied = c.seq;
    this.input = withLatched(c.input, this.dropped);
    this.dropped = NO_LATCH;
    return this.input;
  }

  private drop(): void {
    this.dropped = latch(this.dropped, this.queue.shift()!.input);
  }

  /** Commands waiting (for diagnostics). */
  get depth(): number {
    return this.queue.length;
  }
}
