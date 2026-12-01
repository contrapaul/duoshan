import { describe, expect, it } from 'vitest';
import { DT } from '../sim/tuning';
import { NO_INPUT } from '../sim/types';
import { CommandClock, CommandQueue, MAX_QUEUE, MAX_REPEAT, SHRINK_TICKS } from './commands';

describe('CommandClock', () => {
  it('sends one command per sim tick whatever the frame rate', () => {
    for (const fps of [30, 50, 60, 144]) {
      const c = new CommandClock();
      let n = 0;
      for (let i = 0; i < fps * 2; i++) n += c.frame(1 / fps, NO_INPUT).length;
      expect(Math.abs(n - 2 / DT)).toBeLessThanOrEqual(1);
    }
  });

  it('keeps a click made on a frame with no tick', () => {
    const c = new CommandClock();
    expect(c.frame(DT / 2, { ...NO_INPUT, primary: true })).toHaveLength(0);
    const out = c.frame(DT / 2, NO_INPUT);
    expect(out).toHaveLength(1);
    expect(out[0]!.primary).toBe(true);
    expect(c.frame(DT, NO_INPUT)[0]!.primary).toBe(false);
  });
});

describe('CommandQueue', () => {
  it('applies one command per tick in order and acks it', () => {
    const q = new CommandQueue();
    q.push(0, { ...NO_INPUT, moveX: 1 });
    q.push(1, { ...NO_INPUT, moveX: -1 });
    expect(q.next().moveX).toBe(1);
    expect(q.applied).toBe(0);
    expect(q.next().moveX).toBe(-1);
    expect(q.applied).toBe(1);
  });

  it('repeats the last command when starved, without acking anything new', () => {
    const q = new CommandQueue();
    q.push(0, { ...NO_INPUT, moveZ: 1 });
    q.next();
    expect(q.next().moveZ).toBe(1);
    expect(q.applied).toBe(0);
  });

  it('stops moving you after a short starve, but keeps buttons held', () => {
    const q = new CommandQueue();
    q.push(0, { ...NO_INPUT, moveZ: 1, primary: true });
    q.next();
    for (let i = 0; i < MAX_REPEAT; i++) q.next();
    const late = q.next();
    expect(late.moveZ).toBe(0);
    expect(late.primary).toBe(true);
  });

  it('ignores duplicates and drops the oldest past the cap, keeping their clicks', () => {
    const q = new CommandQueue();
    q.push(0, { ...NO_INPUT, use: true });
    q.push(0, NO_INPUT);
    for (let i = 1; i <= MAX_QUEUE; i++) q.push(i, NO_INPUT);
    expect(q.depth).toBe(MAX_QUEUE + 1);
    const first = q.next();
    expect(q.applied).toBe(1);
    expect(first.use).toBe(true);
  });

  it('shrinks a backlog that is no longer needed, one command a second', () => {
    const q = new CommandQueue();
    let seq = 0;
    for (let i = 0; i < 6; i++) q.push(seq++, NO_INPUT); // a burst after a stall
    for (let t = 0; t < SHRINK_TICKS * 8; t++) {
      q.push(seq++, NO_INPUT); // then a steady one per tick
      q.next();
    }
    expect(q.depth).toBe(1); // one spare left
  });
});
