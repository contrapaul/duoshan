import { describe, expect, it } from 'vitest';
import { botInputs, createBrain, type BotBrain } from '../bots/bot';
import { CLASSIC_GYM, type ArenaDef, type Box } from './arena';
import { createGame, modesFor, step } from './game';
import { dist, v3 } from './math';
import { CTF, FFA, RULES, SCORE } from './tuning';
import { NO_INPUT, type GameState, type Mode, type Player, type PlayerInput, type SimEvent } from './types';

const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Box =>
  ({ kind: 'obstacle', min: { x: x0, y: y0, z: z0 }, max: { x: x1, y: y1, z: z1 } });

const OPEN: ArenaDef = {
  id: 'test.open', name: 'Open', open: true, bare: true,
  court: { halfLength: 14, halfWidth: 8 },
  bounds: { minX: -15, maxX: 15, minZ: -10, maxZ: 10, height: 30 },
  boxes: [],
  flags: [{ team: 0, x: -11, z: 0 }, { team: 1, x: 11, z: 0 }],
};

const idle = (s: GameState): PlayerInput[] => s.players.map((p) => ({ ...NO_INPUT, yaw: p.yaw, pitch: p.pitch }));

/** A match in play, with everyone and every ball parked out of the way along the far edge. */
function playing(mode: Mode, teamSize = 2, arena = OPEN): GameState {
  const s = createGame({ seed: 1, teamSize, humans: [0], arena, mode });
  while (s.phase !== 'play') step(s, idle(s));
  s.players.forEach((p, i) => { p.pos = v3(-7 + i * 2, 0, 8); });
  s.balls.forEach((b, i) => { b.pos = v3(-7 + i * 2, 0.17, -9); });
  return s;
}

function run(s: GameState, seconds: number, input: (s: GameState) => PlayerInput[] = idle): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < Math.round(seconds * 60); i++) out.push(...step(s, input(s)));
  return out;
}

/** Put a live ball thrown by `by` straight onto `at`. */
function hit(s: GameState, by: Player, at: Player): SimEvent[] {
  const b = s.balls[0]!;
  Object.assign(b, { state: 'live', holder: -1, thrower: by.id, throwerTeam: by.team, hits: [], hist: [], bounces: 0, deflectedBy: -1 });
  b.pos = v3(at.pos.x, at.pos.y + 1, at.pos.z - 0.6);
  b.vel = v3(0, 0, 18);
  const events = run(s, 0.1);
  Object.assign(b, { state: 'rest', pos: v3(0, 0.17, -9), vel: v3() });
  return events;
}

/** `by` throws straight at `catcher`, who catches it. */
function caught(s: GameState, by: Player, catcher: Player): SimEvent[] {
  const b = s.balls[0]!;
  catcher.yaw = Math.PI / 2; // facing -z
  catcher.action = { kind: 'catch', t: 0 };
  Object.assign(b, { state: 'live', holder: -1, thrower: by.id, throwerTeam: by.team, hits: [], hist: [], bounces: 0, deflectedBy: -1 });
  b.pos = v3(catcher.pos.x, 1.4, catcher.pos.z - 0.9);
  b.vel = v3(0, 0, 18);
  return run(s, 0.05);
}

describe('which modes a map can play', () => {
  it('needs an open arena, and both flags for Capture the Flag', () => {
    expect(modesFor(CLASSIC_GYM)).toEqual(['classic']);
    expect(modesFor(OPEN)).toEqual(['classic', 'ffa', 'ctf']);
    expect(modesFor({ ...OPEN, flags: [OPEN.flags![0]!] })).toEqual(['classic', 'ffa']);
    expect(() => createGame({ seed: 1, teamSize: 1, mode: 'ffa' })).toThrow();
  });

  it('an open arena still plays Classic teams unless told otherwise', () => {
    const s = createGame({ seed: 1, teamSize: 1, arena: OPEN });
    expect(s.mode).toBe('classic');
    expect(s.flags).toEqual([]);
  });
});

describe('free-for-all', () => {
  it('holds at most 8 players, all starting apart, even with few spawn points', () => {
    for (const spawns of [undefined, [{ team: 0 as const, x: 0, z: 0, yaw: 1 }, { team: 2 as const, x: 3, z: 3, yaw: 2 }]]) {
      const s = createGame({ seed: 3, teamSize: 8, arena: { ...OPEN, spawns }, mode: 'ffa' });
      expect(s.players).toHaveLength(FFA.maxPlayers);
      for (const a of s.players) for (const b of s.players) if (a.id < b.id) expect(dist(a.pos, b.pos)).toBeGreaterThan(1);
    }
  });

  it('never starts anyone inside a box when it makes up spawn points', () => {
    const boxes = [box(-15, 0, -10, 0, 3, 10)];
    const s = createGame({ seed: 3, teamSize: 2, arena: { ...OPEN, boxes }, mode: 'ffa' });
    for (const p of s.players) expect(p.pos.x).toBeGreaterThan(0);
  });

  it('anyone can knock out anyone, but not themselves', () => {
    const s = playing('ffa');
    const [a, , c] = s.players as [Player, Player, Player, Player];
    expect(a.team).toBe(c.team); // same slot parity: would be teammates in Classic
    hit(s, a, c);
    expect(c.life).toBe('out');
    expect(a.kos).toBe(1);
    expect(a.score).toBeGreaterThanOrEqual(SCORE.ko);
    hit(s, a, a);
    expect(a.life).toBe('active');
  });

  it('a knocked-out player comes back after 6 s, away from the others', () => {
    const s = playing('ffa');
    const [a, , c] = s.players as [Player, Player, Player, Player];
    hit(s, a, c);
    run(s, RULES.respawn - 0.3);
    expect(c.life).toBe('out');
    const events = run(s, 0.3);
    expect(events).toContainEqual({ t: 'revive', player: c.id });
    expect(c.life).toBe('active');
    for (const q of s.players) if (q !== c) expect(dist(q.pos, c.pos)).toBeGreaterThan(4);
  });

  it('a catch puts the thrower out and scores, and brings nobody back early', () => {
    const s = playing('ffa');
    const [a, b, c, d] = s.players as [Player, Player, Player, Player];
    hit(s, a, d);
    caught(s, a, b);
    expect(a.life).toBe('out');
    expect(b.score).toBe(SCORE.catch);
    expect(d.reviveT).toBeGreaterThan(RULES.respawn - 1);
    expect(c.life).toBe('active');
  });

  it('one player left does not end the brawl', () => {
    const s = playing('ffa');
    for (const p of s.players.slice(1)) hit(s, s.players[0]!, p);
    expect(s.phase).toBe('play');
  });

  it('last stand: no more respawns, but players already waiting still return', () => {
    const s = playing('ffa');
    const [a, b, c] = s.players as [Player, Player, Player, Player];
    s.matchClock = FFA.lastStand + 2;
    hit(s, a, b);
    const events = run(s, 2.5);
    expect(events).toContainEqual({ t: 'last_stand' });
    run(s, 5);
    expect(b.life).toBe('active');
    hit(s, a, c);
    run(s, RULES.respawn + 1);
    expect(c.life).toBe('out');
  });

  it('the last one standing gets the bonus, and the highest score wins', () => {
    const s = playing('ffa');
    const [a, b, c, d] = s.players as [Player, Player, Player, Player];
    s.matchClock = FFA.lastStand;
    run(s, 0.1);
    b.score = 2000;
    hit(s, a, b);
    hit(s, a, c);
    const before = a.score;
    const events = hit(s, a, d);
    expect(a.score).toBeGreaterThanOrEqual(before + SCORE.ko + SCORE.lastStand);
    expect(events).toContainEqual({ t: 'match_end', winner: b.id, reason: 'last_stand' });
  });

  it('time up: highest score wins, then most knockouts, else a draw; nobody gets the bonus', () => {
    const end = (set: (s: GameState) => void) => {
      const s = playing('ffa');
      set(s);
      s.matchClock = 0.01;
      const e = run(s, 0.1).find((x) => x.t === 'match_end');
      return e?.t === 'match_end' ? [e.winner, e.reason] : undefined;
    };
    expect(end((s) => { s.players[2]!.score = 100; })).toEqual([2, 'time']);
    expect(end((s) => { s.players[1]!.score = s.players[2]!.score = 100; s.players[1]!.kos = 1; })).toEqual([1, 'time']);
    expect(end(() => {})).toEqual([-1, 'time']);
  });

  it('the next match starts clean', () => {
    const s = playing('ffa');
    s.players[0]!.score = 100;
    s.matchClock = 0.01;
    run(s, RULES.roundEndPause + 0.5);
    expect(s.phase).toBe('countdown');
    expect(s.lastStand).toBe(false);
    expect(s.players[0]!.score).toBe(0);
    expect(s.matchClock).toBeGreaterThan(500);
  });
});

describe('capture the flag', () => {
  const take = (s: GameState, p: Player) => {
    const f = s.flags[1 - p.team]!;
    p.pos = { ...f.pos };
    const e = run(s, 0.05);
    expect(f.carrier).toBe(p.id);
    return e;
  };

  it('touching the enemy flag takes it and drops your ball; your own flag stays put', () => {
    const s = playing('ctf');
    const p = s.players[0]!;
    p.held = 2;
    Object.assign(s.balls[2]!, { state: 'held', holder: p.id });
    p.pos = { ...s.flags[0]!.pos };
    run(s, 0.05);
    expect(s.flags[0]!.carrier).toBe(-1);
    expect(take(s, p)).toContainEqual({ t: 'flag_take', player: p.id, team: 1 });
    expect(p.held).toBe(-1);
    expect(s.balls[2]!.state).not.toBe('held');
  });

  it('the carrier cannot pick up, catch or block, but can still move', () => {
    const s = playing('ctf');
    const p = s.players[0]!;
    take(s, p);
    s.balls[0]!.state = 'rest';
    s.balls[0]!.pos = v3(p.pos.x, 0.17, p.pos.z);
    const x = p.pos.x;
    run(s, 0.5, (g) => g.players.map((q) => ({ ...NO_INPUT, yaw: Math.PI, primary: q === p && g.tick % 20 < 10, use: q === p, moveZ: q === p ? 1 : 0 })));
    expect(p.held).toBe(-1);
    expect(p.action.kind).toBe('none');
    expect(p.pos.x).toBeLessThan(x - 1);
    expect(s.flags[1]!.pos).toEqual(p.pos);
  });

  it('a knocked-out or tripped carrier drops the flag where they were, on the ground', () => {
    const s = playing('ctf', 2, { ...OPEN, boxes: [box(-3, 0, -3, 3, 1, 3)] });
    const p = s.players[0]!;
    take(s, p);
    p.pos = v3(0, 2, 0); // in the air over a box
    const events = hit(s, s.players[1]!, p);
    expect(events).toContainEqual({ t: 'flag_drop', player: p.id, team: 1 });
    expect(s.flags[1]!.carrier).toBe(-1);
    expect(s.flags[1]!.pos.y).toBeCloseTo(1);

    const t = playing('ctf');
    take(t, t.players[0]!);
    t.players[0]!.life = 'tripped';
    t.players[0]!.tripT = 2;
    run(t, 0.05);
    expect(t.flags[1]!.carrier).toBe(-1);
  });

  it('a dropped flag: its own team returns it, the enemy can take it again, else it goes home after 15 s', () => {
    const dropped = () => {
      const s = playing('ctf');
      Object.assign(s.flags[1]!, { pos: v3(0, 0, 0), dropT: CTF.returnSeconds });
      return s;
    };
    const a = dropped();
    a.players[1]!.pos = v3(0.3, 0, 0);
    expect(run(a, 0.05)).toContainEqual({ t: 'flag_return', player: 1, team: 1 });
    expect(a.flags[1]!.pos).toEqual(v3(11, 0, 0));

    const b = dropped();
    b.players[2]!.pos = v3(0.3, 0, 0);
    run(b, 0.05);
    expect(b.flags[1]!.carrier).toBe(2);

    const c = dropped();
    run(c, CTF.returnSeconds - 0.5);
    expect(c.flags[1]!.pos).toEqual(v3(0, 0, 0));
    expect(run(c, 1)).toContainEqual({ t: 'flag_return', player: -1, team: 1 });
    expect(c.flags[1]!.pos).toEqual(v3(11, 0, 0));
  });

  it('cannot be taken from a different floor', () => {
    const s = playing('ctf', 2, { ...OPEN, boxes: [box(8, 2.5, -3, 14, 3, 3)], flags: [OPEN.flags![0]!, { team: 1, x: 11, y: 3, z: 0 }] });
    s.players[0]!.pos = v3(11, 0, 0);
    run(s, 0.1);
    expect(s.flags[1]!.carrier).toBe(-1);
  });

  it('scores at your own stand, but only while your own flag is home', () => {
    const s = playing('ctf');
    const p = s.players[0]!;
    take(s, p);
    Object.assign(s.flags[0]!, { pos: v3(0, 0, 5), dropT: 5 });
    p.pos = v3(-11, 0, 0);
    run(s, 0.1);
    expect(s.score).toEqual([0, 0]);
    Object.assign(s.flags[0]!, { pos: v3(-11, 0, 0), dropT: 0 });
    expect(run(s, 0.05)).toContainEqual({ t: 'capture', player: 0, score: [1, 0] });
    expect(p.score).toBe(SCORE.capture);
    expect(s.flags[1]!).toMatchObject({ carrier: -1, pos: v3(11, 0, 0) });
    expect(s.phase).toBe('play'); // play goes on
  });

  it('first to 3 wins', () => {
    const s = playing('ctf');
    s.score = [2, 2];
    take(s, s.players[0]!);
    s.players[0]!.pos = v3(-11, 0, 0);
    expect(run(s, 0.05)).toContainEqual({ t: 'match_end', winner: 0, reason: 'captures' });
  });

  it('time up: most captures wins; tied, the next capture wins even with your flag away, and knockouts do not', () => {
    const won = playing('ctf');
    won.score = [0, 1];
    won.matchClock = 0.01;
    expect(run(won, 0.1)).toContainEqual({ t: 'match_end', winner: 1, reason: 'time' });

    const s = playing('ctf');
    s.matchClock = 0.01;
    run(s, 0.1);
    expect(s.suddenDeath).toBe(true);
    hit(s, s.players[1]!, s.players[2]!);
    expect(s.phase).toBe('play');
    Object.assign(s.flags[0]!, { pos: v3(0, 0, 5), dropT: 5 });
    take(s, s.players[0]!);
    s.players[0]!.pos = v3(-11, 0, 0);
    expect(run(s, 0.05)).toContainEqual({ t: 'match_end', winner: 0, reason: 'sudden_death' });
  });

  it('respawns after 6 s, and a catch brings the first-out teammate back early', () => {
    const s = playing('ctf', 3);
    const [a, b, c] = s.players as Player[];
    hit(s, b!, c!);
    expect(c!.reviveT).toBeGreaterThan(5);
    caught(s, b!, a!);
    expect(b!.life).toBe('out');
    expect(c!.reviveT).toBeLessThanOrEqual(RULES.reviveDelay);
    run(s, RULES.reviveDelay + 0.1);
    expect(c!.life).toBe('active');
    run(s, RULES.respawn);
    expect(b!.life).toBe('active');
  });

  it('everyone out at once does not end anything, and teammates cannot hit each other', () => {
    const s = playing('ctf');
    hit(s, s.players[0]!, s.players[2]!);
    expect(s.players[2]!.life).toBe('active');
    hit(s, s.players[0]!, s.players[1]!);
    hit(s, s.players[0]!, s.players[3]!);
    expect(s.phase).toBe('play');
  });
});

it('a ball nobody has touched for 20 s goes back to its start, except in Classic', () => {
  const at = { x: 5, z: 5 };
  for (const mode of ['ffa', 'classic'] as const) {
    const s = playing(mode, 1, { ...OPEN, ballSpawns: [at] });
    s.balls[0]!.pos = v3(-12, 4, -9); // as if stuck on something high
    run(s, RULES.idleBallSeconds + 0.5);
    expect(s.balls[0]!.pos.x).toBe(mode === 'ffa' ? 5 : -12);
  }
});

describe('bot matches', () => {
  const cover = [box(-6, 0, -4, -4, 1.2, 4), box(4, 0, -4, 6, 1.2, 4), box(-2, 0, -1, 2, 0.25, 1)];
  const match = (mode: Mode, seed: number) => {
    const s = createGame({ seed, teamSize: 4, arena: { ...OPEN, boxes: cover }, mode });
    const brains = new Map<number, BotBrain>(s.players.map((p) => [p.id, createBrain(p, 'medium', seed + p.id)]));
    const inputs = idle(s);
    const n: Record<string, number> = {};
    let end: SimEvent | undefined;
    for (let i = 0; i < 60 * 900 && !end; i++) {
      botInputs(s, brains, inputs);
      for (const e of step(s, inputs)) { n[e.t] = (n[e.t] ?? 0) + 1; if (e.t === 'match_end') end = e; }
    }
    return { n, end, time: s.time };
  };

  it('free-for-all runs to an end with a winner', () => {
    for (const seed of [1, 2, 3, 4]) {
      const { n, end } = match('ffa', seed);
      expect(end).toBeDefined();
      expect(n.ko).toBeGreaterThan(20);
      expect(n.last_stand).toBe(1);
    }
  });

  it('capture the flag: both teams take flags, some are captured, and it ends', () => {
    for (const seed of [1, 2, 3, 4]) {
      const { n, end } = match('ctf', seed);
      expect(end).toBeDefined();
      expect(n.flag_take).toBeGreaterThan(3);
      expect(n.capture).toBeGreaterThan(0);
      expect(n.ko).toBeGreaterThan(10);
    }
  });

  it('plays the same match twice from the same seed', () => {
    expect(match('ctf', 7)).toEqual(match('ctf', 7));
    expect(match('ffa', 7)).toEqual(match('ffa', 7));
  });
});
