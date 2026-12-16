/**
 * The DuoShan referee: `step(state, inputs)` advances one fixed tick.
 *
 * Pure and deterministic given the seed and inputs. It runs as the authority in
 * a Durable Object, locally for practice, and headless in tests. Rules follow
 * PROJECT_PLAN.md §4–§5 (Classic, free-for-all, Capture the Flag).
 */
import { CLASSIC_GYM, centerlineX, type ArenaDef, type Box, type SpawnPoint } from './arena';
import {
  add, angleBetween, clamp, closestOnSegment, copy, dist, distXZ, dot, lenXZ, lerp, len, norm, reflect,
  rightDir, scale, sub, v3, viewDir, type Vec3,
} from './math';
import { nextFloat, nextInt } from './rng';
import { BALLS, CTF, DT, FFA, GRAVITY, HANDLING, PLAYER, RULES, SCORE, SLOWMO, type BallType } from './tuning';
import type { Ball, Flag, GameState, MatchEndReason, Mode, Player, PlayerInput, SimEvent, Team } from './types';

// ---------------------------------------------------------------------------
// Setup

export interface GameOptions {
  seed: number;
  /** Players per team. */
  teamSize: number;
  /** Which player ids are humans (the rest are bots). */
  humans?: number[];
  names?: string[];
  ballTypes?: BallType[];
  arena?: ArenaDef;
  /** "Full slow motion" setup toggle (§4.7). */
  fullSlow?: boolean;
  /** Default 'classic'. The arena must allow it (`modesFor`). */
  mode?: Mode;
}

/** The modes an arena can play: free-for-all needs an open one, Capture the Flag also needs both flags. */
export function modesFor(arena: ArenaDef): Mode[] {
  if (!arena.open) return ['classic'];
  const flags = [0, 1].every((team) => arena.flags?.some((f) => f.team === team));
  return flags ? ['classic', 'ffa', 'ctf'] : ['classic', 'ffa'];
}

/** Bot and guest display names (§9.1); also the pool for `guestName`. */
export const BOT_NAMES = [
  'Swift Otter', 'Rubber Duck', 'Captain Bounce', 'Noodle Arms', 'Dodge Lord', 'Sneaky Panda', 'Big Kev',
  'Slippy Socks', 'Lefty', 'The Wall', 'Turbo Nan', 'Gym Ghost', 'Mr. Whistle', 'Sir Catchalot', 'Tiny Tim', 'Boomer',
];

export function defaultBallTypes(players: number): BallType[] {
  const n = players <= 6 ? 4 : players <= 10 ? 6 : 8;
  const mix: BallType[] = ['standard', 'speed', 'bounce', 'heavy', 'standard', 'speed', 'standard', 'bounce'];
  return mix.slice(0, n);
}

export function createGame(opts: GameOptions): GameState {
  const arena = opts.arena ?? CLASSIC_GYM;
  const mode = opts.mode ?? 'classic';
  if (!modesFor(arena).includes(mode)) throw new Error(`${arena.name} cannot play ${mode}`);
  const humans = new Set(opts.humans ?? []);
  const players: Player[] = [];
  const count = mode === 'ffa' ? Math.min(FFA.maxPlayers, opts.teamSize * 2) : opts.teamSize * 2;
  for (let i = 0; i < count; i++) {
    const team = (i % 2) as Team;
    players.push({
      id: i,
      name: opts.names?.[i] ?? (humans.has(i) ? 'You' : BOT_NAMES[i % BOT_NAMES.length]!),
      team,
      bot: !humans.has(i),
      pos: v3(), vel: v3(), yaw: 0, pitch: 0,
      onGround: true, crouching: false, sprinting: false,
      slideT: 0, slideCooldown: 0, diveT: 0, diveCooldown: 0,
      stamina: PLAYER.staminaMax, staminaIdle: 0,
      life: 'active', tripT: 0, tripImmuneT: 0, outOrder: 0, reviveT: 0, protectT: 0,
      held: -1,
      action: { kind: 'none' }, catchCooldown: 0, dashCooldown: 0,
      forceT: 0, forceDur: 0, forceVel: v3(),
      prevPrimary: false, prevUse: false, useShield: false, prevJump: false, prevDodge: false,
      kos: 0, catches: 0, blocks: 0, coins: 0, score: 0,
    });
  }
  const ballTypes = opts.ballTypes ?? defaultBallTypes(players.length);
  const state: GameState = {
    mode,
    tick: 0, time: 0, rng: { s: opts.seed | 0 }, arena, players, balls: [],
    phase: 'countdown', phaseT: RULES.countdown, round: 1, score: [0, 0],
    outCounter: 0, firstKoThisRound: false, events: [], ballTypes,
    dt: DT, timeScale: opts.fullSlow ? SLOWMO.scale : 1, slowT: 0, fullSlow: !!opts.fullSlow,
    targetTimer: SLOWMO.targetEvery, target: null,
    matchClock: RULES.matchSeconds, roundT: 0, backLine: arena.court.halfLength, suddenDeath: false,
    lastStand: false, flags: [],
  };
  resetRound(state);
  return state;
}

/** The map's own spawn point for this player, if the map sets any for its team. */
function mapSpawn(state: GameState, p: Player): SpawnPoint | undefined {
  const all = state.arena.spawns ?? [];
  const own = all.filter((s) => s.team === p.team);
  if (own.length === 0) {
    // "Anyone" points only make sense where no half belongs to a team.
    const any = state.arena.open ? all.filter((s) => s.team === 2) : [];
    return any[p.id % Math.max(1, any.length)];
  }
  const idx = state.players.filter((q) => q.team === p.team).indexOf(p);
  return own[idx % own.length];
}

function spawnYaw(state: GameState, p: Player): number {
  return mapSpawn(state, p)?.yaw ?? (p.team === 0 ? 0 : Math.PI);
}

function spawnPoint(state: GameState, p: Player): Vec3 {
  const s = mapSpawn(state, p);
  if (s) return v3(s.x, s.y ?? 0, s.z);
  const teamPlayers = state.players.filter((q) => q.team === p.team);
  const idx = teamPlayers.indexOf(p);
  const n = teamPlayers.length;
  const hw = state.arena.court.halfWidth - 0.8;
  const z = n === 1 ? 0 : -hw + (2 * hw * idx) / (n - 1);
  const x = (state.arena.court.halfLength - 1.2) * (p.team === 0 ? -1 : 1);
  return v3(x, 0, z);
}

/** Put a player at a spawn. Free-for-all: whichever is furthest from `others`. */
function enter(state: GameState, p: Player, others: Player[]): void {
  p.vel = v3();
  if (state.mode !== 'ffa') {
    p.pos = spawnPoint(state, p);
    p.yaw = spawnYaw(state, p);
    return;
  }
  const spots = ffaSpawns(state);
  let best = spots[nextInt(state.rng, spots.length)]!;
  let bestD = -1;
  if (others.length) {
    for (const s of spots) {
      const d = Math.min(...others.map((q) => dist(q.pos, v3(s.x, s.y ?? 0, s.z))));
      if (d > bestD) { bestD = d; best = s; }
    }
  }
  p.pos = v3(best.x, best.y ?? 0, best.z);
  p.yaw = best.yaw;
}

/** Every spawn on the map, whoever's it is. Too few for everyone: also a ring around the ground, clear of boxes, facing in. */
function ffaSpawns(state: GameState): Omit<SpawnPoint, 'team'>[] {
  const { spawns = [], boxes, court } = state.arena;
  if (spawns.length >= state.players.length) return spawns;
  const ring: Omit<SpawnPoint, 'team'>[] = [];
  const r = PLAYER.radius;
  for (let i = 0; i < 32; i++) {
    const a = (i / 32) * Math.PI * 2;
    const x = Math.cos(a) * (court.halfLength - 1.2);
    const z = Math.sin(a) * (court.halfWidth - 0.8);
    const blocked = boxes.some((b) => x > b.min.x - r && x < b.max.x + r && z > b.min.z - r && z < b.max.z + r && b.min.y < PLAYER.height);
    if (!blocked) ring.push({ x, z, yaw: Math.atan2(z, -x) });
  }
  return spawns.length + ring.length ? [...spawns, ...ring] : [{ x: 0, z: 0, yaw: 0 }];
}

export function resetRound(state: GameState): void {
  for (const p of state.players) {
    enter(state, p, state.players.slice(0, p.id));
    p.pitch = 0;
    p.life = 'active';
    p.tripT = 0; p.tripImmuneT = 0; p.reviveT = 0; p.protectT = 0; p.outOrder = 0;
    p.held = -1; p.action = { kind: 'none' };
    p.slideT = 0; p.slideCooldown = 0; p.diveT = 0; p.diveCooldown = 0; p.stamina = PLAYER.staminaMax;
    p.dashCooldown = 0; p.forceT = 0;
    p.crouching = false; p.sprinting = false; p.onGround = true;
  }
  state.balls = state.ballTypes.map((type, i) => ({
    id: i, type,
    pos: ballStart(state, i),
    vel: v3(), state: 'rest', holder: -1, thrower: -1, throwerTeam: -1, hits: [], deflectedBy: -1, flags: [], near: [], dodged: [], bounces: 0, idleT: 0, hist: [],
  }));
  state.firstKoThisRound = false;
  state.roundT = 0;
  state.backLine = state.arena.court.halfLength;
  state.outCounter = 0;
  state.lastStand = false;
  state.flags = state.mode !== 'ctf' ? [] : ([0, 1] as const).map((team) => {
    const f = state.arena.flags!.find((g) => g.team === team)!;
    const home = v3(f.x, f.y ?? 0, f.z);
    return { team, home, pos: copy(home), carrier: -1, dropT: 0 };
  });
}

function ballStart(state: GameState, i: number): Vec3 {
  const n = state.ballTypes.length;
  const hw = state.arena.court.halfWidth - 0.5;
  return ballSpawn(state.arena, BALLS[state.ballTypes[i]!].radius, i, n === 1 ? 0 : -hw + (2 * hw * i) / (n - 1));
}

/** Balls start on the map's own ball starts, or else in a row along the centerline. */
function ballSpawn(arena: ArenaDef, r: number, i: number, z: number): Vec3 {
  const pads = arena.ballSpawns;
  if (pads?.length) {
    const s = pads[i % pads.length]!;
    // More balls than starts: the extra ones sit beside the first, not inside it.
    const lap = Math.floor(i / pads.length);
    const a = lap * 2.4;
    const d = lap ? 0.7 : 0;
    return v3(s.x + Math.cos(a) * d, (s.y ?? 0) + r, s.z + Math.sin(a) * d);
  }
  return v3(centerlineX(arena, z), r, z);
}

// ---------------------------------------------------------------------------
// Geometry helpers (also used by bots and the renderer)

export const playerHeight = (p: Player): number =>
  p.life === 'tripped' ? 0.5 : p.diveT > 0 ? PLAYER.diveHeight : p.crouching || p.slideT > 0 ? PLAYER.crouchHeight : PLAYER.height;

export function eyePos(p: Player): Vec3 {
  const h = p.crouching || p.slideT > 0 || p.diveT > 0 ? PLAYER.eyeCrouch : PLAYER.eyeStand;
  return v3(p.pos.x, p.pos.y + h, p.pos.z);
}

export function handPos(p: Player): Vec3 {
  const f = viewDir(p.yaw, p.pitch);
  const r = rightDir(p.yaw);
  const e = eyePos(p);
  return v3(e.x + f.x * 0.45 + r.x * 0.3, e.y + f.y * 0.45 - 0.25, e.z + f.z * 0.45 + r.z * 0.3);
}

/** Where the held ball sits in block stance: a solid shield in front of the chest (§4.3.3). */
export function shieldPos(p: Player): Vec3 {
  const f = viewDir(p.yaw, p.pitch);
  const e = eyePos(p);
  const k = HANDLING.shieldForward;
  return v3(e.x + f.x * k, e.y - 0.3 + f.y * k, e.z + f.z * k);
}

/** True once the shield is raised (block stance held past the raise time). */
export function shieldUp(state: GameState, p: Player): boolean {
  if (p.action.kind !== 'block' || p.held < 0 || p.life !== 'active') return false;
  return p.action.t >= BALLS[state.balls[p.held]!.type].blockWindup;
}

/** Opponents are on the other half of the court; the centerline sign for a team. */
export const teamSign = (team: Team): number => (team === 0 ? -1 : 1);

/** How far a point is inside a team's own half (negative = over the centerline). An open arena is everyone's half. */
export function sideDepth(state: GameState, team: Team, x: number, z: number): number {
  if (state.arena.open) return Infinity;
  return (x - centerlineX(state.arena, z)) * teamSign(team);
}

/** Can these two knock each other out? In free-for-all everyone else is an opponent. */
export function hostile(state: GameState, a: Player, b: Player): boolean {
  return state.mode === 'ffa' ? a.id !== b.id : a.team !== b.team;
}

/** A live ball does nothing to whoever threw it, nor to their team. */
export function harmless(state: GameState, ball: Ball, p: Player): boolean {
  return state.mode === 'ffa' ? ball.thrower === p.id : ball.throwerTeam === p.team;
}

/** The flag this player is carrying, if any. */
export const carriedFlag = (state: GameState, p: Player): Flag | undefined => state.flags.find((f) => f.carrier === p.id);

export function aliveCount(state: GameState, team: Team): number {
  return state.players.filter((p) => p.team === team && (p.life !== 'out' || p.reviveT > 0)).length;
}

// ---------------------------------------------------------------------------
// Step

export function step(state: GameState, inputs: readonly PlayerInput[]): SimEvent[] {
  state.events = [];
  state.tick++;
  updateTimeScale(state);
  state.time += state.dt;

  // §5.1 match clock: real time, never below 0. Slow motion must not stretch it.
  if (state.phase === 'countdown' || state.phase === 'play' || state.phase === 'round_end') {
    state.matchClock = Math.max(0, state.matchClock - DT);
    if (state.mode === 'ffa') {
      if (state.matchClock <= 0) endFfa(state, 'time');
    } else if (state.matchClock <= 0 && !state.suddenDeath) {
      if (state.score[0] !== state.score[1]) {
        const winner = (state.score[0] > state.score[1] ? 0 : 1) as Team;
        state.phase = 'match_end';
        state.phaseT = RULES.roundEndPause;
        state.events.push({ t: 'match_end', winner, reason: 'time' });
      } else {
        state.suddenDeath = true;
      }
    }
  }

  if (state.phase === 'round_end' || state.phase === 'match_end') {
    state.phaseT -= DT;
    if (state.phaseT <= 0) {
      if (state.phase === 'match_end') {
        state.score = [0, 0];
        for (const p of state.players) { p.score = 0; p.kos = 0; p.catches = 0; p.blocks = 0; }
        state.matchClock = RULES.matchSeconds;
        state.suddenDeath = false;
      }
      state.round = state.phase === 'match_end' ? 1 : state.round + 1;
      resetRound(state);
      state.phase = 'countdown';
      state.phaseT = RULES.countdown;
    }
  } else if (state.phase === 'countdown') {
    state.phaseT -= DT;
    if (state.phaseT <= 0) {
      state.phase = 'play';
      state.events.push({ t: 'round_start', round: state.round });
    }
  }

  if (state.phase === 'play') {
    // §5.1 overtime: round game time shrinks the back line from overtimeStart.
    state.roundT += state.dt;
    const half = state.arena.court.halfLength;
    if (state.roundT >= RULES.overtimeStart && !state.arena.open) {
      state.backLine = Math.max(RULES.overtimeMinBackLine, half - RULES.overtimeShrinkRate * (state.roundT - RULES.overtimeStart));
    } else {
      state.backLine = half;
    }
  }

  const playing = state.phase === 'play' || state.phase === 'round_end';
  for (const p of state.players) {
    const input = inputs[p.id];
    if (input) applyLook(p, input);
    if (p.life === 'out') {
      updateRevive(state, p);
      continue;
    }
    if (playing) movePlayer(state, p, input);
    if (state.phase === 'play' && p.life === 'active' && input) updateActions(state, p, input);
    if (input) {
      p.prevPrimary = input.primary;
      p.prevUse = input.use;
      p.prevJump = input.jump;
      p.prevDodge = input.dodge;
    }
  }
  if (playing) {
    collidePlayers(state);
    checkCenterline(state);
    if (state.phase === 'play' && state.backLine < state.arena.court.halfLength) clampToBackLine(state);
  }
  updateBalls(state);
  if (state.phase === 'play') {
    updateTarget(state);
    if (state.mode === 'classic') checkRoundEnd(state);
    else if (state.mode === 'ffa') updateFfa(state);
    else updateFlags(state);
  }
  return state.events;
}

/** Slow motion eases the whole match's time scale; the tick rate never changes (§4.7). */
function updateTimeScale(state: GameState): void {
  state.slowT = Math.max(0, state.slowT - DT);
  const want = state.fullSlow || state.slowT > 0 ? SLOWMO.scale : 1;
  const stepMax = SLOWMO.easeRate * DT;
  state.timeScale += clamp(want - state.timeScale, -stepMax, stepMax);
  state.dt = DT * state.timeScale;
}

function startSlowmo(state: GameState, cause: 'big_oof' | 'target', seconds: number): void {
  if (state.fullSlow) return;
  state.slowT = Math.max(state.slowT, seconds);
  state.events.push({ t: 'slowmo', cause, seconds });
}

/** A target appears every 90 s of play above the centerline; hitting it starts slow motion. */
function updateTarget(state: GameState): void {
  if (state.fullSlow) return;
  const tg = state.target;
  if (!tg) {
    state.targetTimer -= DT;
    if (state.targetTimer <= 0) {
      state.targetTimer = SLOWMO.targetEvery;
      const z = (nextFloat(state.rng) - 0.5) * 6;
      state.target = { pos: v3(centerlineX(state.arena, z), 4 + nextFloat(state.rng) * 2, z), vz: 1.2, t: SLOWMO.targetUp };
      state.events.push({ t: 'target_spawn' });
    }
    return;
  }
  tg.t -= DT;
  tg.pos.z += tg.vz * state.dt;
  if (Math.abs(tg.pos.z) > 3.5) tg.vz = -Math.sign(tg.pos.z) * Math.abs(tg.vz);
  tg.pos.x = centerlineX(state.arena, tg.pos.z); // stays over the centerline
  if (tg.t <= 0) {
    state.target = null;
    state.events.push({ t: 'target_gone' });
  }
}

/**
 * One tick of the local player's own movement and actions (charge, block,
 * pickup, catch), for client-side prediction in online play. Same code path
 * as `step` for that player, without player-to-player collisions or ball
 * flight. Actions run against a scratch copy of the balls and the random
 * stream: a predicted pickup or throw changes only `p`, never the shared
 * state, because the referee owns the balls. Events are discarded.
 */
export function stepOwnPlayer(state: GameState, p: Player, input: PlayerInput): void {
  const n = state.events.length;
  applyLook(p, input);
  if (p.life === 'out') return;
  if (state.phase === 'play' || state.phase === 'round_end') movePlayer(state, p, input);
  if (state.phase === 'play' && p.life === 'active') {
    const { balls, rng } = state;
    state.balls = balls.map((b) => ({ ...b, pos: copy(b.pos), vel: copy(b.vel) }));
    state.rng = { ...rng };
    updateActions(state, p, input);
    state.balls = balls;
    state.rng = rng;
  }
  p.prevPrimary = input.primary;
  p.prevUse = input.use;
  p.prevJump = input.jump;
  p.prevDodge = input.dodge;
  state.events.length = n;
}

function applyLook(p: Player, input: PlayerInput): void {
  p.yaw = input.yaw;
  p.pitch = clamp(input.pitch, -1.45, 1.45);
}

// ---------------------------------------------------------------------------
// Movement

function movePlayer(state: GameState, p: Player, input: PlayerInput | undefined): void {
  const DT = state.dt;
  p.slideCooldown = Math.max(0, p.slideCooldown - DT);
  p.dashCooldown = Math.max(0, p.dashCooldown - DT);
  p.diveCooldown = Math.max(0, p.diveCooldown - DT);
  p.protectT = Math.max(0, p.protectT - DT);
  p.tripImmuneT = Math.max(0, p.tripImmuneT - DT);
  const horizSpeed = lenXZ(p.vel);
  // Not from block stance: the shield's cost is mobility (§4.3.3).
  if (input?.dodge && !p.prevDodge && p.action.kind !== 'block' && state.phase === 'play' && p.life === 'active' && p.onGround &&
      p.diveT <= 0 && p.slideT <= 0 && p.forceT <= 0 && p.diveCooldown <= 0 && p.stamina >= PLAYER.diveStaminaCost) {
    startDive(state, p, input);
  }
  const blocking = p.action.kind === 'block';

  if (p.life === 'tripped') {
    p.tripT -= DT;
    const decay = Math.max(0, 1 - 4 * DT);
    p.vel.x *= decay;
    p.vel.z *= decay;
    p.sprinting = false;
    p.crouching = false;
    if (p.tripT <= 0) {
      p.life = 'active';
      p.vel = v3();
      p.tripImmuneT = PLAYER.tripImmunity;
      state.events.push({ t: 'getup', player: p.id });
    }
  } else if (p.diveT > 0) {
    // Committed: no steering. Full speed in flight, slowing through the roll.
    p.diveT = Math.max(0, p.diveT - DT);
    const roll = clamp((1 - p.diveT / PLAYER.diveTime - PLAYER.diveFlight) / (1 - PLAYER.diveFlight), 0, 1);
    const k = lerp(PLAYER.diveSpeed, PLAYER.diveExitSpeed, roll) / PLAYER.diveSpeed;
    p.vel.x = p.forceVel.x * k;
    p.vel.z = p.forceVel.z * k;
    if (p.diveT <= 0) p.diveCooldown = PLAYER.diveCooldown;
  } else if (p.forceT > 0) {
    // Dash or shove: forced velocity that eases out.
    p.forceT -= DT;
    const k = 0.5 + 0.5 * Math.max(0, p.forceT) / p.forceDur;
    p.vel.x = p.forceVel.x * k;
    p.vel.z = p.forceVel.z * k;
  } else if (input && state.phase === 'play') {
    const wantCrouch = input.crouch && !blocking;
    const moving = Math.abs(input.moveX) + Math.abs(input.moveZ) > 0.1;
    // Slide: crouch pressed while sprinting fast on the ground.
    if (wantCrouch && !p.crouching && p.sprinting && p.onGround && p.slideT <= 0 && p.slideCooldown <= 0 &&
        horizSpeed >= PLAYER.slideMinSpeedFrac * PLAYER.sprintSpeed) {
      p.slideT = PLAYER.slideTime;
      const d = norm(v3(p.vel.x, 0, p.vel.z));
      p.vel.x = d.x * PLAYER.slideSpeed;
      p.vel.z = d.z * PLAYER.slideSpeed;
      p.stamina = Math.max(0, p.stamina - PLAYER.slideStaminaCost);
      p.staminaIdle = 0;
    }
    p.crouching = wantCrouch;

    if (p.slideT > 0) {
      p.slideT -= DT;
      const d = norm(v3(p.vel.x, 0, p.vel.z));
      const speed = lerp(PLAYER.crouchSpeed, PLAYER.slideSpeed, Math.max(0, p.slideT) / PLAYER.slideTime);
      p.vel.x = d.x * speed;
      p.vel.z = d.z * speed;
      if (p.slideT <= 0) p.slideCooldown = PLAYER.slideCooldown;
      p.sprinting = false;
    } else {
      p.sprinting = input.sprint && input.moveZ > 0.1 && p.stamina > 0 && !wantCrouch && !blocking;
      const max = blocking ? PLAYER.walkSpeed : wantCrouch ? PLAYER.crouchSpeed : p.sprinting
        ? clamp(horizSpeed + PLAYER.sprintAccel * DT, PLAYER.runSpeed, PLAYER.sprintSpeed) : PLAYER.runSpeed;
      const f = viewDir(p.yaw, 0);
      const r = rightDir(p.yaw);
      let wx = f.x * input.moveZ + r.x * input.moveX;
      let wz = f.z * input.moveZ + r.z * input.moveX;
      const wl = Math.hypot(wx, wz);
      if (wl > 1) { wx /= wl; wz /= wl; }
      const accel = (wl > 0.1 ? PLAYER.groundAccel : PLAYER.groundDecel) * (p.onGround ? 1 : PLAYER.airControl) * DT;
      const dx = wx * max - p.vel.x;
      const dz = wz * max - p.vel.z;
      const dl = Math.hypot(dx, dz);
      const k = dl > accel ? accel / dl : 1;
      p.vel.x += dx * k;
      p.vel.z += dz * k;
      if (p.sprinting && moving) { p.stamina = Math.max(0, p.stamina - DT); p.staminaIdle = 0; }
    }
    if (!(p.sprinting && moving) && p.slideT <= 0) {
      p.staminaIdle += DT;
      if (p.staminaIdle >= PLAYER.staminaRegenDelay) {
        p.stamina = Math.min(PLAYER.staminaMax, p.stamina + (PLAYER.staminaMax / PLAYER.staminaRegenTime) * DT);
      }
    }
    if (input.jump && !p.prevJump && p.onGround && p.slideT <= 0) {
      // A/D + Space is a sidestep dash; otherwise (or if it isn't available) a normal jump (§4.2).
      const side = Math.abs(input.moveX) > 0.3 ? Math.sign(input.moveX) : 0;
      const canDash = side !== 0 && !blocking && !wantCrouch && p.dashCooldown <= 0 && p.stamina >= PLAYER.dashStaminaCost;
      if (canDash) {
        const r = rightDir(p.yaw);
        p.forceVel = v3(r.x * side * PLAYER.dashSpeed, 0, r.z * side * PLAYER.dashSpeed);
        p.forceT = p.forceDur = PLAYER.dashTime;
        p.dashCooldown = PLAYER.dashCooldown;
        p.stamina -= PLAYER.dashStaminaCost;
        p.staminaIdle = 0;
        state.events.push({ t: 'dash', player: p.id });
      } else {
        p.vel.y = PLAYER.jumpSpeed;
        p.onGround = false;
      }
    }
  } else {
    // Countdown / no input: stand still.
    p.vel.x = 0;
    p.vel.z = 0;
  }

  if (p.forceT > 0 && !(input && state.phase === 'play')) p.forceT = 0;
  p.vel.y -= GRAVITY * DT;
  const prevY = p.pos.y;
  p.pos = add(p.pos, scale(p.vel, DT));
  p.onGround = false;
  if (p.pos.y <= 0) {
    p.pos.y = 0;
    if (p.vel.y < 0) p.vel.y = 0;
    p.onGround = true;
  }
  collidePlayerWorld(state, p, prevY);
}

/** Tumble dodge (§4.2): dive in the held direction, hands busy until you are back on your feet. A held ball stays held. */
function startDive(state: GameState, p: Player, input: PlayerInput): void {
  const f = viewDir(p.yaw, 0);
  const r = rightDir(p.yaw);
  const still = Math.hypot(input.moveX, input.moveZ) < 0.1;
  const mz = still ? 1 : input.moveZ;
  const d = norm(v3(f.x * mz + r.x * input.moveX, 0, f.z * mz + r.z * input.moveX));
  p.forceVel = scale(d, PLAYER.diveSpeed);
  p.diveT = PLAYER.diveTime;
  p.stamina -= PLAYER.diveStaminaCost;
  p.staminaIdle = 0;
  p.sprinting = false;
  p.crouching = false;
  if (p.action.kind === 'catch') p.catchCooldown = HANDLING.catchCooldown;
  p.action = { kind: 'none' };
  state.events.push({ t: 'dive', player: p.id });
}

function collidePlayerWorld(state: GameState, p: Player, prevY: number): void {
  const r = PLAYER.radius;
  const h = playerHeight(p);
  for (const b of state.arena.boxes) {
    if (p.pos.y >= b.max.y || p.pos.y + h <= b.min.y) continue;
    const cx = clamp(p.pos.x, b.min.x, b.max.x);
    const cz = clamp(p.pos.z, b.min.z, b.max.z);
    const dx = p.pos.x - cx;
    const dz = p.pos.z - cz;
    const d2 = dx * dx + dz * dz;
    if (d2 >= r * r) continue;
    // Step up onto low boxes, or land on them from above.
    const stepUp = b.max.y - p.pos.y;
    // Jumping into the underside of a bridge or platform stops you, it does not push you out sideways.
    if (p.vel.y > 0 && prevY + h <= b.min.y + 0.05) {
      p.pos.y = b.min.y - h;
      p.vel.y = 0;
      continue;
    }
    if ((stepUp <= 0.35 || prevY >= b.max.y - 0.05) && p.vel.y <= 0.5) {
      p.pos.y = b.max.y;
      if (p.vel.y < 0) p.vel.y = 0;
      p.onGround = true;
      continue;
    }
    let nx: number;
    let nz: number;
    let pen: number;
    if (d2 > 1e-12) {
      const d = Math.sqrt(d2);
      nx = dx / d; nz = dz / d; pen = r - d;
    } else {
      // Centre inside the box footprint: push out along the shallowest axis.
      const opts = [
        { nx: -1, nz: 0, pen: p.pos.x - b.min.x + r }, { nx: 1, nz: 0, pen: b.max.x - p.pos.x + r },
        { nx: 0, nz: -1, pen: p.pos.z - b.min.z + r }, { nx: 0, nz: 1, pen: b.max.z - p.pos.z + r },
      ].sort((a, c) => a.pen - c.pen)[0]!;
      nx = opts.nx; nz = opts.nz; pen = opts.pen;
    }
    const speed = Math.hypot(p.vel.x, p.vel.z);
    const into = -(p.vel.x * nx + p.vel.z * nz);
    p.pos.x += nx * pen;
    p.pos.z += nz * pen;
    if (into > 0) {
      p.vel.x += nx * into;
      p.vel.z += nz * into;
    }
    // Sprinting head-on into a wall trips you (§4.2). Only a real sprint counts, not a
    // dash, slide or shove, so brushing past cover never flips anyone.
    if (p.life === 'active' && p.sprinting && p.forceT <= 0 && speed >= PLAYER.tripSpeedThreshold &&
        into >= speed * Math.cos((PLAYER.wallTripAngleDeg * Math.PI) / 180)) {
      trip(state, p, 'wall', v3(nx * 2, 1.5, nz * 2));
    }
  }
  // The edge of the ground holds you in where a map has no wall there.
  const { minX, maxX, minZ, maxZ } = state.arena.bounds;
  if (p.pos.x < minX + r) { p.pos.x = minX + r; p.vel.x = Math.max(0, p.vel.x); }
  if (p.pos.x > maxX - r) { p.pos.x = maxX - r; p.vel.x = Math.min(0, p.vel.x); }
  if (p.pos.z < minZ + r) { p.pos.z = minZ + r; p.vel.z = Math.max(0, p.vel.z); }
  if (p.pos.z > maxZ - r) { p.pos.z = maxZ - r; p.vel.z = Math.min(0, p.vel.z); }
}

function collidePlayers(state: GameState): void {
  const ps = state.players.filter((p) => p.life !== 'out');
  const r2 = PLAYER.radius * 2;
  for (let i = 0; i < ps.length; i++) {
    for (let j = i + 1; j < ps.length; j++) {
      const a = ps[i]!;
      const b = ps[j]!;
      if (a.pos.y > b.pos.y + playerHeight(b) || b.pos.y > a.pos.y + playerHeight(a)) continue;
      const dx = b.pos.x - a.pos.x;
      const dz = b.pos.z - a.pos.z;
      const d = Math.hypot(dx, dz);
      if (d >= r2 || d < 1e-6) continue;
      const nx = dx / d;
      const nz = dz / d;
      const pen = (r2 - d) / 2;
      a.pos.x -= nx * pen; a.pos.z -= nz * pen;
      b.pos.x += nx * pen; b.pos.z += nz * pen;
      const closing = (a.vel.x - b.vel.x) * nx + (a.vel.z - b.vel.z) * nz;
      if (closing >= PLAYER.tripSpeedThreshold) {
        for (const [p, s] of [[a, -1], [b, 1]] as const) {
          if (p.life !== 'active') continue;
          const stability = p.slideT > 0 || p.diveT > 0 ? 0.9 : !p.onGround ? 0.3 : p.sprinting ? 0.35 : p.crouching ? 0.9 : 0.7;
          if (nextFloat(state.rng) > stability) trip(state, p, 'collision', v3(nx * s * 3, 1, nz * s * 3));
        }
      }
      // Exchange the closing velocity.
      if (closing > 0) {
        a.vel.x -= nx * closing * 0.5; a.vel.z -= nz * closing * 0.5;
        b.vel.x += nx * closing * 0.5; b.vel.z += nz * closing * 0.5;
      }
    }
  }
}

/** §5.1: a player behind the back line is pushed back, never a knockout. */
function clampToBackLine(state: GameState): void {
  for (const p of state.players) {
    if (p.life === 'out') continue;
    if (p.team === 0) {
      if (p.pos.x < -state.backLine) { p.pos.x = -state.backLine; if (p.vel.x < 0) p.vel.x = 0; }
    } else if (p.pos.x > state.backLine) {
      p.pos.x = state.backLine;
      if (p.vel.x > 0) p.vel.x = 0;
    }
  }
}

function checkCenterline(state: GameState): void {
  for (const p of state.players) {
    if (p.life === 'out') continue;
    if (sideDepth(state, p.team, p.pos.x, p.pos.z) < 0) knockOut(state, p, -1, -1, 'line', copy(p.pos), v3());
  }
}

// ---------------------------------------------------------------------------
// Ball handling: pickup, throw, catch, block (§4.3)

function updateActions(state: GameState, p: Player, input: PlayerInput): void {
  const DT = state.dt;
  p.catchCooldown = Math.max(0, p.catchCooldown - DT);
  if (p.diveT > 0 || carriedFlag(state, p)) return; // a flag takes both hands (§5.6)
  const pressed = input.primary && !p.prevPrimary;
  const released = !input.primary && p.prevPrimary;
  // E picks up or catches, like left click with empty hands (§4.3).
  const usePressed = input.use && !p.prevUse;

  // E pressed while already holding a ball raises the shield for as long as E is held.
  // (Holding E through a pickup doesn't: the press was used to pick the ball up.)
  if (usePressed && p.held >= 0) p.useShield = true;
  if (!input.use || p.held < 0) p.useShield = false;
  const shieldHeld = input.secondary || p.useShield;
  // Block stance lasts exactly as long as RMB (or E) is held with a ball (§4.3.3).
  if (shieldHeld && p.held >= 0 && (p.action.kind === 'none' || p.action.kind === 'aim')) {
    p.action = { kind: 'block', t: 0 };
  } else if (!shieldHeld && p.action.kind === 'block') {
    p.action = { kind: 'none' };
  }

  if ((pressed || usePressed) && p.action.kind === 'none' && p.held < 0) {
    const ball = findPickup(state, p);
    if (ball) p.action = { kind: 'pickup', t: 0, ballId: ball.id };
    else if (p.catchCooldown <= 0) p.action = { kind: 'catch', t: 0 };
  } else if (pressed && p.action.kind === 'none' && p.held >= 0) {
    p.action = { kind: 'aim', t: 0, released: false };
  }
  if (released && p.action.kind === 'aim') p.action.released = true;
  // Hands free and walking over a ball: scoop it up.
  if (p.action.kind === 'none' && p.held < 0 && p.onGround) {
    const ball = ballUnderfoot(state, p);
    if (ball) p.action = { kind: 'pickup', t: 0, ballId: ball.id };
  }

  const a = p.action;
  switch (a.kind) {
    case 'pickup': {
      a.t += DT;
      if (a.t >= HANDLING.pickupTime) {
        const ball = state.balls[a.ballId];
        if (ball && (ball.state === 'rest' || ball.state === 'dead') && distXZ(ball.pos, p.pos) <= HANDLING.pickupRange + 0.5) {
          ball.state = 'held';
          ball.holder = p.id;
          ball.vel = v3();
          p.held = ball.id;
          p.protectT = 0;
          state.events.push({ t: 'pickup', player: p.id, ball: ball.id });
        }
        p.action = { kind: 'none' };
      }
      break;
    }
    case 'aim': {
      a.t += DT;
      const ball = state.balls[p.held];
      if (!ball) { p.action = { kind: 'none' }; break; }
      const def = BALLS[ball.type];
      if (a.released && a.t >= def.windup) {
        const charge = clamp((a.t - def.windup) / (HANDLING.maxCharge - def.windup), 0, 1);
        throwBall(state, p, ball, charge);
        p.action = { kind: 'none' };
      }
      break;
    }
    case 'catch': {
      a.t += DT;
      if (a.t > HANDLING.catchWindow) {
        p.catchCooldown = HANDLING.catchCooldown;
        p.action = { kind: 'none' };
        state.events.push({ t: 'catch_whiff', player: p.id });
      }
      break;
    }
    case 'block':
      a.t += DT;
      break;
    case 'none':
      break;
  }

}

/** The nearest loose ball at the player's feet, whichever way they face. */
export function ballUnderfoot(state: GameState, p: Player): Ball | undefined {
  let best: Ball | undefined;
  let bestD = HANDLING.walkPickupRange;
  for (const b of state.balls) {
    if ((b.state !== 'rest' && b.state !== 'dead') || Math.abs(b.pos.y - p.pos.y) > 0.5) continue;
    const d = distXZ(b.pos, p.pos);
    if (d < bestD) { bestD = d; best = b; }
  }
  return best;
}

export function findPickup(state: GameState, p: Player): Ball | undefined {
  let best: Ball | undefined;
  let bestD = Infinity;
  const f = viewDir(p.yaw, 0);
  for (const b of state.balls) {
    if (b.state !== 'rest' && b.state !== 'dead') continue;
    if (b.pos.y > p.pos.y + 2.2) continue;
    const d = distXZ(b.pos, p.pos);
    if (d > HANDLING.pickupRange) continue;
    const to = v3(b.pos.x - p.pos.x, 0, b.pos.z - p.pos.z);
    if (d > 0.5 && angleBetween(f, to) > (HANDLING.pickupAngleDeg * Math.PI) / 180) continue;
    if (d < bestD) { bestD = d; best = b; }
  }
  return best;
}

function throwBall(state: GameState, p: Player, ball: Ball, charge: number): void {
  const def = BALLS[ball.type];
  const spread = (lerp(def.spreadQuickDeg, def.spreadAimedDeg, charge) * Math.PI) / 180;
  const f = viewDir(p.yaw, p.pitch);
  // Random direction inside the spread cone.
  const up = Math.abs(f.y) < 0.99 ? v3(0, 1, 0) : v3(1, 0, 0);
  const u = norm(cross(f, up));
  const w = cross(u, f);
  const ang = spread * Math.sqrt(nextFloat(state.rng));
  const phi = nextFloat(state.rng) * Math.PI * 2;
  const dir = norm(add(scale(f, Math.cos(ang)), add(scale(u, Math.sin(ang) * Math.cos(phi)), scale(w, Math.sin(ang) * Math.sin(phi)))));
  const speed = lerp(def.speedQuick, def.speedAimed, charge);
  ball.vel = add(scale(dir, speed), v3(p.vel.x * HANDLING.inheritVelocity, 0, p.vel.z * HANDLING.inheritVelocity));
  const e = eyePos(p);
  ball.pos = v3(e.x + f.x * 0.4, e.y + f.y * 0.4 - 0.1, e.z + f.z * 0.4);
  ball.state = 'live';
  ball.holder = -1;
  ball.thrower = p.id;
  ball.throwerTeam = p.team;
  ball.hits = [];
  ball.hist = []; // fresh trajectory: the rewind window starts at the throw
  ball.near = [];
  ball.dodged = [];
  ball.bounces = 0;
  ball.deflectedBy = -1;
  ball.flags = [...(p.slideT > 0 ? ['slide'] : []), ...(!p.onGround ? ['airborne'] : [])];
  p.held = -1;
  p.protectT = 0;
  state.events.push({ t: 'throw', player: p.id, ball: ball.id, charge });
}

const cross = (a: Vec3, b: Vec3): Vec3 => v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);

function dropBall(p: Player, ball: Ball): void {
  ball.state = 'dead';
  ball.holder = -1;
  ball.pos = handPos(p);
  ball.vel = v3(p.vel.x, 0, p.vel.z);
  p.held = -1;
  if (p.action.kind === 'aim' || p.action.kind === 'block') p.action = { kind: 'none' };
}

function trip(state: GameState, p: Player, cause: 'wall' | 'collision' | 'heavy' | 'speedball', impulse: Vec3): void {
  if (p.life !== 'active' || p.protectT > 0 || p.tripImmuneT > 0) return;
  p.life = 'tripped';
  p.tripT = PLAYER.tripTime + PLAYER.getUpTime;
  p.slideT = 0;
  p.diveT = 0;
  p.action = { kind: 'none' };
  if (p.held >= 0) dropBall(p, state.balls[p.held]!);
  state.events.push({ t: 'trip', player: p.id, cause, impulse, seed: nextInt(state.rng, 1 << 30) });
}

function knockOut(
  state: GameState, p: Player, byId: number, ballId: number,
  cause: Extract<SimEvent, { t: 'ko' }>['cause'], point: Vec3, impulse: Vec3, extra: string[] = [], ballVel?: Vec3,
): void {
  if (p.life === 'out') return;
  if (p.held >= 0) dropBall(p, state.balls[p.held]!);
  p.life = 'out';
  p.outOrder = ++state.outCounter;
  p.reviveT = state.mode === 'classic' || state.lastStand ? 0 : RULES.respawn;
  p.action = { kind: 'none' };
  p.slideT = 0;
  p.diveT = 0;
  const special: string[] = [];
  const by = byId >= 0 ? state.players[byId] : undefined;
  if (by && hostile(state, by, p)) {
    by.kos++;
    const ball = state.balls[ballId];
    if (ball && cause === 'hit') {
      special.push(...ball.flags);
      // hits already includes this player, so a second entry means one throw took out two.
      if (ball.hits.length >= 2) special.push('double');
      if (ball.deflectedBy >= 0) special.push('bounce_out');
      if (ball.bounces > 0) special.push('bank_shot');
    }
    if (!state.firstKoThisRound) special.push('first');
    // A catch is scored as a catch (below), not as a knockout.
    if (cause !== 'catch') by.score += SCORE.ko + special.reduce((sum, s) => sum + (SCORE.special[s] ?? 0), 0);
  }
  special.push(...extra);
  state.firstKoThisRound = true;
  const ev: SimEvent = { t: 'ko', player: p.id, by: byId, ball: ballId, cause, point, impulse, seed: nextInt(state.rng, 1 << 30), special };
  if (ballVel) ev.ballVel = copy(ballVel);
  state.events.push(ev);
  // §5.1 sudden death: the next knockout of any player ends the match.
  if (state.mode === 'classic' && state.suddenDeath && (state.phase === 'play' || state.phase === 'round_end')) {
    state.phase = 'match_end';
    state.phaseT = RULES.roundEndPause;
    state.events.push({ t: 'match_end', winner: (1 - p.team) as Team, reason: 'sudden_death' });
  }
}

function updateRevive(state: GameState, p: Player): void {
  if (p.reviveT <= 0) return;
  p.reviveT -= state.dt;
  if (p.reviveT <= 0) {
    p.life = 'active';
    enter(state, p, state.players.filter((q) => q !== p && q.life !== 'out'));
    p.protectT = RULES.spawnProtection;
    state.events.push({ t: 'revive', player: p.id });
  }
}

/** A catch brings back the first teammate out. With respawns on, they skip the rest of their wait. */
function reviveFirstOut(state: GameState, team: Team): void {
  if (state.mode === 'ffa') return;
  const waiting = state.players
    .filter((q) => q.team === team && q.life === 'out' && (q.reviveT <= 0 || q.reviveT > RULES.reviveDelay))
    .sort((a, b) => a.outOrder - b.outOrder);
  const first = waiting[0];
  if (first) first.reviveT = RULES.reviveDelay;
}

function checkRoundEnd(state: GameState): void {
  for (const team of [0, 1] as const) {
    if (aliveCount(state, team) === 0) {
      const winner = (1 - team) as Team;
      state.score[winner]++;
      const matchWon = state.score[winner] >= RULES.roundsToWin;
      for (const p of state.players) if (p.team === winner) p.score += SCORE.roundWin + (matchWon ? SCORE.matchWin : 0);
      state.events.push({ t: 'round_end', winner, score: [state.score[0], state.score[1]] });
      if (state.score[winner] >= RULES.roundsToWin) {
        state.phase = 'match_end';
        state.events.push({ t: 'match_end', winner, reason: 'rounds' });
      } else {
        state.phase = 'round_end';
      }
      state.phaseT = RULES.roundEndPause;
      if (state.target) { state.target = null; state.events.push({ t: 'target_gone' }); }
      return;
    }
  }
}

// ---------------------------------------------------------------------------
// Free-for-all (§5.3) and Capture the Flag (§5.6)

function endMatch(state: GameState, winner: number, reason: MatchEndReason): void {
  state.phase = 'match_end';
  state.phaseT = RULES.roundEndPause;
  state.events.push({ t: 'match_end', winner, reason });
  if (state.target) { state.target = null; state.events.push({ t: 'target_gone' }); }
}

/** Best first: score, then knockouts. */
export const byScore = (a: Player, b: Player): number => b.score - a.score || b.kos - a.kos;

function endFfa(state: GameState, reason: MatchEndReason): void {
  const [first, second] = [...state.players].sort(byScore);
  endMatch(state, second && byScore(first!, second) === 0 ? -1 : first!.id, reason);
}

function updateFfa(state: GameState): void {
  if (!state.lastStand) {
    if (state.matchClock > FFA.lastStand) return;
    state.lastStand = true;
    state.events.push({ t: 'last_stand' });
  }
  // Anyone knocked out before the last stand began is still on their way back in.
  const left = state.players.filter((p) => p.life !== 'out' || p.reviveT > 0);
  if (left.length > 1) return;
  if (left[0]) left[0].score += SCORE.lastStand;
  endFfa(state, 'last_stand');
}

const touching = (p: Player, at: Vec3): boolean =>
  p.life === 'active' && distXZ(p.pos, at) <= CTF.touchRadius && Math.abs(p.pos.y - at.y) <= CTF.touchHeight;

export const flagHome = (f: Flag): boolean => f.carrier < 0 && f.dropT <= 0;

function sendHome(f: Flag): void {
  f.pos = copy(f.home);
  f.carrier = -1;
  f.dropT = 0;
}

/** The top of whatever is under this point: the ground or a box. */
function surfaceUnder(arena: ArenaDef, at: Vec3): number {
  return Math.max(0, ...arena.boxes
    .filter((b) => at.x >= b.min.x && at.x <= b.max.x && at.z >= b.min.z && at.z <= b.max.z && b.max.y <= at.y + 0.1)
    .map((b) => b.max.y));
}

function updateFlags(state: GameState): void {
  for (const f of state.flags) {
    const carrier = state.players[f.carrier];
    if (carrier) {
      f.pos = copy(carrier.pos);
      if (carrier.life === 'active') continue;
      f.pos.y = surfaceUnder(state.arena, f.pos);
      f.carrier = -1;
      f.dropT = CTF.returnSeconds;
      state.events.push({ t: 'flag_drop', player: carrier.id, team: f.team });
    }
    if (f.dropT > 0) {
      f.dropT -= state.dt;
      const saver = state.players.find((p) => p.team === f.team && touching(p, f.pos));
      if (saver || f.dropT <= 0) {
        sendHome(f);
        state.events.push({ t: 'flag_return', player: saver?.id ?? -1, team: f.team });
        continue;
      }
    }
    const taker = state.players.find((p) => p.team !== f.team && touching(p, f.pos));
    if (!taker) continue;
    f.carrier = taker.id;
    f.dropT = 0;
    f.pos = copy(taker.pos);
    if (taker.held >= 0) dropBall(taker, state.balls[taker.held]!);
    taker.action = { kind: 'none' };
    taker.protectT = 0;
    state.events.push({ t: 'flag_take', player: taker.id, team: f.team });
  }
  for (const f of state.flags) {
    const carrier = state.players[f.carrier];
    if (!carrier) continue;
    const own = state.flags[carrier.team]!;
    // Your own flag must be home to score, except in sudden death, so two stolen flags cannot stall the match.
    if (!touching(carrier, own.home) || !(flagHome(own) || state.suddenDeath)) continue;
    sendHome(f);
    carrier.score += SCORE.capture;
    const won = ++state.score[carrier.team] >= CTF.capturesToWin;
    state.events.push({ t: 'capture', player: carrier.id, score: [state.score[0], state.score[1]] });
    if (!won && !state.suddenDeath) continue;
    for (const p of state.players) if (p.team === carrier.team) p.score += SCORE.matchWin;
    endMatch(state, carrier.team, state.suddenDeath ? 'sudden_death' : 'captures');
    return;
  }
}

// ---------------------------------------------------------------------------
// Ball physics and contacts (§4.4 hit rules)

function updateBalls(state: GameState): void {
  for (const ball of state.balls) {
    if (ball.state === 'held') {
      const holder = state.players[ball.holder];
      if (!holder || holder.life === 'out') { ball.state = 'dead'; continue; }
      ball.pos = holder.action.kind === 'block' ? shieldPos(holder) : handPos(holder);
      ball.vel = copy(holder.vel);
      continue;
    }
    if (ball.state === 'rest') {
      ball.idleT += state.dt;
      if (state.mode !== 'classic' && ball.idleT > RULES.idleBallSeconds) { ball.pos = ballStart(state, ball.id); ball.idleT = 0; }
      continue;
    }
    ball.idleT = 0;
    // Record the pre-integration position once per tick for the defender-favoured
    // catch/shield rewind (HANDLING.catchRewindTicks of history = 200 ms).
    ball.hist.push(copy(ball.pos));
    if (ball.hist.length > HANDLING.catchRewindTicks) ball.hist.shift();
    const def = BALLS[ball.type];
    const speed = len(ball.vel);
    const n = clamp(Math.ceil((speed * state.dt) / def.radius), 1, 12);
    const sdt = state.dt / n;
    for (let s = 0; s < n; s++) if (substepBall(state, ball, sdt)) break;
  }
}

/** Returns true when the ball stops simulating this tick (caught or came to rest). */
function substepBall(state: GameState, ball: Ball, sdt: number): boolean {
  const def = BALLS[ball.type];
  const r = def.radius;
  ball.vel.y -= GRAVITY * def.gravityScale * sdt;
  ball.pos = add(ball.pos, scale(ball.vel, sdt));

  // Catch volumes and shields are in front of the body, so they are checked first.
  if (ball.state === 'live' && checkCatch(state, ball)) return true;
  collideBallShields(state, ball);
  if (ball.state === 'live') checkTarget(state, ball);

  // Floor.
  if (ball.pos.y < r) {
    ball.pos.y = r;
    if (ball.vel.y < -0.8) {
      const impact = -ball.vel.y;
      ball.vel.y = impact * def.restitution;
      ball.vel.x *= 0.9;
      ball.vel.z *= 0.9;
      envTouch(state, ball, impact, 'floor');
    } else {
      ball.vel.y = 0;
      if (ball.state === 'live') envTouch(state, ball, 0, 'floor');
      const sp = Math.hypot(ball.vel.x, ball.vel.z);
      const ns = Math.max(0, sp - def.rollingDrag * sdt);
      const k = sp > 1e-6 ? ns / sp : 0;
      ball.vel.x *= k;
      ball.vel.z *= k;
      if (ns < 0.05) {
        ball.vel = v3();
        ball.state = 'rest';
        ball.thrower = -1;
        ball.throwerTeam = -1;
        return true;
      }
    }
  }
  // Ceiling.
  if (ball.pos.y > state.arena.bounds.height - r) {
    ball.pos.y = state.arena.bounds.height - r;
    ball.vel.y = -Math.abs(ball.vel.y) * def.restitution;
    envTouch(state, ball, Math.abs(ball.vel.y), 'wall');
  }
  for (const b of state.arena.boxes) collideBallBox(state, ball, b);
  collideBallEdge(state, ball);
  collideBallPlayers(state, ball);
  return false;
}

function envTouch(state: GameState, ball: Ball, speed: number, surface: 'floor' | 'wall'): void {
  if (ball.state === 'live') {
    // A real bounce (not a roll) can be survived by balls with liveBounces (bounce ball: 2).
    if (speed > 2 && ball.bounces < BALLS[ball.type].liveBounces) ball.bounces++;
    else ball.state = 'dead';
  }
  if (speed > 1) state.events.push({ t: 'bounce', ball: ball.id, speed, surface });
}

function collideBallBox(state: GameState, ball: Ball, b: Box): void {
  const def = BALLS[ball.type];
  const r = def.radius;
  const c = v3(clamp(ball.pos.x, b.min.x, b.max.x), clamp(ball.pos.y, b.min.y, b.max.y), clamp(ball.pos.z, b.min.z, b.max.z));
  const d = sub(ball.pos, c);
  const dl = len(d);
  if (dl >= r) return;
  const n = dl > 1e-9 ? scale(d, 1 / dl) : v3(0, 1, 0);
  ball.pos = add(c, scale(n, r));
  const vn = dot(ball.vel, n);
  if (vn < 0) {
    ball.vel = sub(ball.vel, scale(n, (1 + def.restitution) * vn));
    ball.vel = scale(ball.vel, 0.95);
    envTouch(state, ball, -vn, n.y > 0.7 ? 'floor' : 'wall');
  }
}

/** Balls bounce off the edge of the ground where a map has no wall there. */
function collideBallEdge(state: GameState, ball: Ball): void {
  const def = BALLS[ball.type];
  const b = state.arena.bounds;
  for (const [k, lo, hi] of [['x', b.minX, b.maxX], ['z', b.minZ, b.maxZ]] as const) {
    const at = clamp(ball.pos[k], lo + def.radius, hi - def.radius);
    const out = ball.pos[k] - at;
    ball.pos[k] = at;
    if (out * ball.vel[k] > 0) {
      const impact = Math.abs(ball.vel[k]);
      ball.vel[k] *= -def.restitution;
      envTouch(state, ball, impact, 'wall');
    }
  }
}

function capsuleContact(p: Player, pos: Vec3): { point: Vec3; d: number } {
  const h = playerHeight(p);
  const r = PLAYER.radius;
  const a = v3(p.pos.x, p.pos.y + r, p.pos.z);
  const b = v3(p.pos.x, p.pos.y + Math.max(r, h - r), p.pos.z);
  const point = closestOnSegment(pos, a, b);
  return { point, d: dist(pos, point) };
}

function collideBallPlayers(state: GameState, ball: Ball): void {
  const def = BALLS[ball.type];
  for (const p of state.players) {
    if (p.life === 'out') continue;
    const live = ball.state === 'live';
    // Live balls pass harmlessly through the thrower's team (friendly fire off).
    if (live && harmless(state, ball, p)) continue;
    if (live && ball.hits.includes(p.id)) continue;
    const { point, d } = capsuleContact(p, ball.pos);
    if (live) trackNearMiss(state, ball, p, d - def.radius - PLAYER.radius);
    if (d >= def.radius + PLAYER.radius) continue;
    const n = norm(sub(ball.pos, point));
    const relVel = sub(ball.vel, p.vel);
    if (live && p.protectT <= 0) {
      ball.hits.push(p.id);
      const impulse = scale(ball.vel, def.koImpulse * 0.15);
      const bigOof = ball.pos.y > p.pos.y + playerHeight(p) - SLOWMO.headZone;
      knockOut(state, p, ball.thrower, ball.id, 'hit', point, impulse, bigOof ? ['big_oof'] : [], ball.vel);
      if (bigOof && nextFloat(state.rng) < SLOWMO.bigOofChance) startSlowmo(state, 'big_oof', SLOWMO.bigOofSeconds);
      // The ball stays live after a knockout and can take out a second player (§4.4 rule 3).
      ball.vel = scale(reflect(ball.vel, n), 0.35);
      ball.pos = add(point, scale(n, def.radius + PLAYER.radius + 0.01));
      continue;
    }
    // Harmless contact: bounce off the body.
    ball.pos = add(point, scale(n, def.radius + PLAYER.radius + 0.01));
    const vn = dot(relVel, n);
    if (vn < 0) {
      const impactSpeed = len(ball.vel);
      ball.vel = add(p.vel, scale(sub(relVel, scale(n, 1.3 * vn)), 0.6));
      if (live) ball.state = 'dead';
      state.events.push({ t: 'bounce', ball: ball.id, speed: impactSpeed, surface: 'player' });
      // A still-fast speed ball trips, knocks down or pushes (§4.5).
      if (ball.type === 'speed' && ball.state === 'dead' && impactSpeed >= def.fastDeadMinSpeed && p.life === 'active') {
        const heightOnBody = ball.pos.y - p.pos.y;
        const h = playerHeight(p);
        const dir = norm(v3(-n.x, 0, -n.z));
        if (heightOnBody > h - 0.35 || (heightOnBody < 0.8 && (p.sprinting || !p.onGround))) {
          trip(state, p, 'speedball', v3(dir.x * 3, 2, dir.z * 3));
        } else {
          p.vel.x += dir.x * 3;
          p.vel.z += dir.z * 3;
        }
      }
    }
  }
  // Heavy balls at rest trip players who run, sprint or slide over them, unless they are picking that ball up.
  if (ball.type === 'heavy' && (ball.state === 'rest' || (ball.state === 'dead' && len(ball.vel) < 2))) {
    for (const p of state.players) {
      if (p.life !== 'active' || !p.onGround) continue;
      if (p.action.kind === 'pickup' && p.action.ballId === ball.id) continue;
      if (distXZ(p.pos, ball.pos) < PLAYER.radius * 0.8 + def.radius && lenXZ(p.vel) > PLAYER.runSpeed * 0.8) {
        const d = norm(v3(p.vel.x, 0, p.vel.z));
        trip(state, p, 'heavy', v3(d.x * 4, 1, d.z * 4));
      }
    }
  }
}

/**
 * "Dodge" (§4.9): a live ball came within dodgeMargin of a player's body and is
 * now moving away without having hit them.
 */
function trackNearMiss(state: GameState, ball: Ball, p: Player, gap: number): void {
  if (p.life !== 'active' || ball.dodged.includes(p.id)) return;
  const near = ball.near.find((n) => n.id === p.id);
  if (!near) {
    if (gap < HANDLING.dodgeMargin) ball.near.push({ id: p.id, d: gap });
    return;
  }
  if (gap < near.d) { near.d = gap; return; }
  if (gap > near.d + 0.05) {
    ball.dodged.push(p.id);
    state.events.push({ t: 'dodge', player: p.id, ball: ball.id });
  }
}

/**
 * The defender-favoured rewind window: the current position plus the last
 * catchRewindTicks pre-integration positions (oldest first).
 */
function* rewindWindow(ball: Ball): Generator<Vec3> {
  for (let i = ball.hist.length - 1; i >= 0; i--) yield ball.hist[i]!;
  yield ball.pos;
}

/** Returns true if the ball was caught (and is now held). */
function checkCatch(state: GameState, ball: Ball): boolean {
  const def = BALLS[ball.type];
  for (const p of state.players) {
    if (p.life !== 'active' || harmless(state, ball, p) || ball.hits.includes(p.id)) continue;
    const a = p.action;
    if (a.kind !== 'catch' || a.t > HANDLING.catchWindow) continue;
    const f = viewDir(p.yaw, p.pitch);
    const e = eyePos(p);
    // A catch succeeds if the ball was inside the volume on any tick of the
    // rewind window: a catch you saw on your screen counts.
    let hit: Vec3 | undefined;
    for (const pos of rewindWindow(ball)) {
      const toBall = sub(pos, e);
      const center = v3(e.x + f.x * 0.5, e.y - 0.3 + f.y * 0.5, e.z + f.z * 0.5);
      const inReach = dist(pos, center) <= HANDLING.catchRadius * def.catchRadiusScale;
      const inView = angleBetween(f, toBall) <= (def.catchConeDeg * Math.PI) / 180;
      if (inReach && inView) { hit = pos; break; }
    }
    if (!hit) continue;
    const toBall = sub(hit, e);
    if (!def.catchable) {
      ball.hits.push(p.id);
      knockOut(state, p, ball.thrower, ball.id, 'heavy_catch', copy(ball.pos), scale(ball.vel, def.koImpulse * 0.15), [], ball.vel);
      return false;
    }
    const thrower = state.players[ball.thrower];
    ball.state = 'held';
    ball.holder = p.id;
    ball.vel = v3();
    p.held = ball.id;
    p.catches++;
    p.score += SCORE.catch;
    p.action = { kind: 'none' };
    if (def.type === 'speed') shove(p, norm(v3(-toBall.x, 0, -toBall.z)), 2, 0.2); // jarring
    state.events.push({ t: 'catch', player: p.id, ball: ball.id, thrower: ball.thrower });
    if (thrower && thrower.life !== 'out') knockOut(state, thrower, p.id, ball.id, 'catch', copy(thrower.pos), v3());
    reviveFirstOut(state, p.team);
    return true;
  }
  return false;
}

function shove(p: Player, dir: Vec3, speed: number, dur: number): void {
  p.forceVel = v3(dir.x * speed, 0, dir.z * speed);
  p.forceT = p.forceDur = dur;
}

/**
 * Physics blocking (§4.3.3): a raised shield is a solid sphere. Any ball that
 * touches it bounces off. A live ball stays live (bounce-outs) and can no longer
 * knock out the blocker. Heavy balls bounce off weightily, shove the blocker
 * back and knock the shield ball out of their hands.
 */
function collideBallShields(state: GameState, ball: Ball): void {
  const def = BALLS[ball.type];
  for (const p of state.players) {
    if (!shieldUp(state, p)) continue;
    if (ball.state === 'live' && harmless(state, ball, p)) continue; // passes through teammates
    const shield = state.balls[p.held]!;
    const sr = BALLS[shield.type].radius;
    const c = shieldPos(p);
    // Defender-favoured rewind: a block succeeds if the ball was inside the
    // shield volume on any tick of the rewind window.
    let hit: Vec3 | undefined;
    for (const pos of rewindWindow(ball)) {
      if (len(sub(pos, c)) < def.radius + sr) { hit = pos; break; }
    }
    if (!hit) continue;
    const d = sub(hit, c);
    const dl = len(d);
    const n = dl > 1e-9 ? scale(d, 1 / dl) : scale(viewDir(p.yaw, p.pitch), 1);
    ball.pos = add(c, scale(n, def.radius + sr + 0.01));
    const rel = sub(ball.vel, p.vel);
    const vn = dot(rel, n);
    if (vn >= 0) continue;
    const impact = len(ball.vel);
    // A heavy ball out-masses the shield: it changes direction far less.
    const give = def.breaksShield ? 0.55 : 1;
    const e = (def.restitution + BALLS[shield.type].restitution) / 2;
    ball.vel = sub(ball.vel, scale(n, (1 + e) * vn * give));
    ball.hist.length = 0; // trajectory changed: invalidate the stale rewind window
    if (ball.state === 'live') {
      ball.deflectedBy = p.id;
      if (!ball.hits.includes(p.id)) ball.hits.push(p.id);
      p.blocks++;
      p.score += SCORE.block;
      state.events.push({ t: 'block', player: p.id, ball: ball.id, broke: def.breaksShield });
    } else {
      state.events.push({ t: 'bounce', ball: ball.id, speed: impact, surface: 'player' });
    }
    const back = norm(v3(-n.x, 0, -n.z));
    if (def.breaksShield && impact > 4) {
      dropBall(p, shield);
      shove(p, back, 5, 0.4);
    } else if (def.type === 'speed' && impact > 12) {
      shove(p, back, 2, 0.2); // jarring
    }
  }
}

/** A live ball touching the slow-motion target (§4.7). */
function checkTarget(state: GameState, ball: Ball): void {
  const tg = state.target;
  if (!tg || dist(ball.pos, tg.pos) > SLOWMO.targetRadius + BALLS[ball.type].radius) return;
  state.target = null;
  const thrower = state.players[ball.thrower];
  if (thrower) thrower.coins += SLOWMO.targetCoins;
  state.events.push({ t: 'target_hit', player: ball.thrower, coins: SLOWMO.targetCoins });
  ball.state = 'dead';
  ball.vel = scale(ball.vel, 0.2);
  startSlowmo(state, 'target', SLOWMO.targetSeconds);
}
