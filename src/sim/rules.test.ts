import { describe, expect, it } from 'vitest';
import { createBrain, botInputs, type BotBrain } from '../bots/bot';
import { createGame, resetRound, step } from './game';
import { v3 } from './math';
import { DT, RULES } from './tuning';
import { NO_INPUT, type GameState, type PlayerInput } from './types';

function idle(state: GameState): PlayerInput[] {
  return state.players.map((p) => ({ ...NO_INPUT, yaw: p.yaw, pitch: p.pitch }));
}

function live(state: GameState): void {
  while (state.phase !== 'play') step(state, idle(state));
}

describe('match clock', () => {
  it('counts real time, ignoring slow motion', () => {
    const s = createGame({ seed: 1, teamSize: 1 });
    live(s);
    s.slowT = 100; // force timeScale well below 1
    s.matchClock = 100;
    const start = s.matchClock;
    for (let i = 0; i < 60; i++) step(s, idle(s));
    expect(start - s.matchClock).toBeCloseTo(60 * DT, 5);
  });

  it('ends the match with reason "time" when a team leads at 0', () => {
    const s = createGame({ seed: 1, teamSize: 1 });
    live(s);
    s.score = [2, 1];
    s.matchClock = 0.01;
    const ev = step(s, idle(s));
    const end = ev.find((e) => e.t === 'match_end');
    expect(end && end.t === 'match_end' && end.reason).toBe('time');
    expect(s.phase).toBe('match_end');
    if (end && end.t === 'match_end') expect(end.winner).toBe(0);
  });

  it('enters sudden death when tied at 0 and the next KO ends the match', () => {
    const s = createGame({ seed: 1, teamSize: 1 });
    live(s);
    s.score = [1, 1];
    s.matchClock = 0.01;
    let ev = step(s, idle(s));
    expect(s.suddenDeath).toBe(true);
    expect(s.phase).not.toBe('match_end');
    expect(ev.some((e) => e.t === 'match_end')).toBe(false);
    // Force a centerline knockout of Blue's player.
    s.players[0]!.pos = v3(0.05, 0, 0);
    ev = step(s, idle(s));
    const end = ev.find((e) => e.t === 'match_end');
    expect(end && end.t === 'match_end' && end.reason).toBe('sudden_death');
    if (end && end.t === 'match_end') expect(end.winner).toBe(1); // knocked-out team (Blue) loses
    expect(s.phase).toBe('match_end');
  });

  it('resets matchClock and suddenDeath for a new match', () => {
    const s = createGame({ seed: 1, teamSize: 1 });
    live(s);
    s.score = [1, 1];
    s.matchClock = 0.01;
    step(s, idle(s));
    expect(s.suddenDeath).toBe(true);
    // Simulate the new-match reset path (match_end phase expires).
    s.phase = 'match_end';
    s.phaseT = 0.001;
    step(s, idle(s));
    expect(s.matchClock).toBe(RULES.matchSeconds);
    expect(s.suddenDeath).toBe(false);
    expect(s.roundT).toBe(0);
    expect(s.backLine).toBe(s.arena.court.halfLength);
  });
});

describe('overtime', () => {
  it('roundT resets at each round start', () => {
    const s = createGame({ seed: 1, teamSize: 1 });
    live(s);
    expect(s.roundT).toBeGreaterThanOrEqual(0);
    s.roundT = 42;
    resetRound(s);
    expect(s.roundT).toBe(0);
  });

  it('backLine starts shrinking at roundT = overtimeStart and stops at the minimum', () => {
    const s = createGame({ seed: 1, teamSize: 1 });
    live(s);
    const half = s.arena.court.halfLength;
    s.roundT = RULES.overtimeStart - 1;
    step(s, idle(s));
    expect(s.backLine).toBeCloseTo(half, 5);
    s.roundT = RULES.overtimeStart + 10;
    step(s, idle(s));
    expect(s.backLine).toBeLessThan(half);
    expect(s.backLine).toBeCloseTo(half - RULES.overtimeShrinkRate * 10, 1);
    s.roundT = RULES.overtimeStart + 1000;
    step(s, idle(s));
    expect(s.backLine).toBe(RULES.overtimeMinBackLine);
  });

  it('pushes a player behind the line back and keeps them active', () => {
    const s = createGame({ seed: 1, teamSize: 1 });
    live(s);
    const half = s.arena.court.halfLength;
    s.roundT = RULES.overtimeStart + 100; // shrinks both lines to the 3 m minimum
    const blue = s.players[0]!;
    blue.pos = v3(-half - 2, 0, 0);
    blue.vel = v3(-2, 0, 0);
    step(s, idle(s));
    expect(blue.pos.x).toBeGreaterThanOrEqual(-3.0001);
    expect(blue.vel.x).not.toBeLessThan(0);
    expect(blue.life).not.toBe('out');
    const red = s.players[1]!;
    red.pos = v3(half + 2, 0, 0);
    red.vel = v3(2, 0, 0);
    step(s, idle(s));
    expect(red.pos.x).toBeLessThanOrEqual(RULES.overtimeMinBackLine + 0.0001);
    expect(red.vel.x).not.toBeGreaterThan(0);
    expect(red.life).not.toBe('out');
  });
});

describe('full match', () => {
  it('bots fetch balls behind the back line, so play never stalls for long', () => {
    for (const seed of [1, 2, 5, 8]) {
      const s = createGame({ seed, teamSize: 3 });
      const brains = new Map<number, BotBrain>();
      for (const p of s.players) brains.set(p.id, createBrain(p, 'medium', seed + p.id));
      const inputs: PlayerInput[] = [];
      let last = 0, t = 0;
      for (; t < 5 * 60 * 60 && s.phase !== 'match_end'; t++) {
        botInputs(s, brains, inputs);
        if (step(s, inputs).some((e) => e.t === 'throw' || e.t === 'round_start')) last = t;
        expect(t - last, `seed ${seed}: ticks without a throw`).toBeLessThan(60 * 60);
      }
    }
  }, 60_000);

  it('a bot-only 3v3 match always ends within 12 real minutes', () => {
    const s = createGame({ seed: 42, teamSize: 3 });
    const brains = new Map<number, BotBrain>();
    for (const p of s.players) brains.set(p.id, createBrain(p, 'medium', 42));
    const inputs: PlayerInput[] = [];
    const cap = 12 * 60 * 60; // 12 real minutes = 720 s = 43200 ticks
    let ended = false;
    for (let t = 0; t < cap; t++) {
      botInputs(s, brains, inputs);
      step(s, inputs);
      if (s.phase === 'match_end') { ended = true; break; }
    }
    expect(ended).toBe(true);
  }, 180_000);
});
