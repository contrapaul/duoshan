import type { ArenaDef } from './arena';
import type { Vec3 } from './math';
import type { Rng } from './rng';
import type { BallType } from './tuning';

export type Team = 0 | 1; // 0 = Blue (x < 0), 1 = Red (x > 0)

/** Classic (§5.1), free-for-all (§5.3) or Capture the Flag (§5.6). In free-for-all `Player.team` means nothing: ask `hostile`. */
export type Mode = 'classic' | 'ffa' | 'ctf';

/** A flag in Capture the Flag. At home when nobody carries it and dropT is 0. */
export interface Flag {
  team: Team;
  home: Vec3;
  pos: Vec3;
  /** Player id, or -1. */
  carrier: number;
  /** > 0: lying where it was dropped, seconds until it goes home. */
  dropT: number;
}

/** One tick of intent from a human or a bot. Bots use exactly this interface. */
export interface PlayerInput {
  /** -1..1 strafe (right positive) and forward. */
  moveX: number;
  moveZ: number;
  yaw: number;
  pitch: number;
  sprint: boolean;
  crouch: boolean;
  jump: boolean;
  /** Left mouse: pick up / catch / throw. Held state; the sim detects edges. */
  primary: boolean;
  /** Right mouse, held: block stance. */
  secondary: boolean;
  /** E: pick up / catch with empty hands; hold with a ball to raise it as a shield. */
  use: boolean;
  /** Tumble dodge in the held direction (forward if none). The sim detects the press. */
  dodge: boolean;
}

export const NO_INPUT: PlayerInput = {
  moveX: 0, moveZ: 0, yaw: 0, pitch: 0, sprint: false, crouch: false, jump: false, primary: false, secondary: false, use: false, dodge: false,
};

export type Life = 'active' | 'tripped' | 'out';

export type Action =
  | { kind: 'none' }
  | { kind: 'pickup'; t: number; ballId: number }
  | { kind: 'aim'; t: number; released: boolean }
  | { kind: 'catch'; t: number }
  | { kind: 'block'; t: number };

export interface Player {
  id: number;
  name: string;
  team: Team;
  bot: boolean;
  pos: Vec3; // feet
  vel: Vec3;
  yaw: number;
  pitch: number;
  onGround: boolean;
  crouching: boolean;
  sprinting: boolean;
  slideT: number; // > 0 while sliding
  slideCooldown: number;
  /** > 0 while diving or rolling (seconds left). forceVel holds the direction at full speed. */
  diveT: number;
  diveCooldown: number;
  stamina: number;
  staminaIdle: number; // seconds since stamina was last used
  life: Life;
  tripT: number; // remaining trip + get-up time
  tripImmuneT: number; // > 0: can't be tripped (just got up)
  outOrder: number; // for first-out-first-in revives
  reviveT: number; // > 0: waiting to re-enter
  protectT: number; // spawn protection
  held: number; // ball id or -1
  action: Action;
  catchCooldown: number;
  dashCooldown: number;
  /** Forced movement (dash, shove): velocity eases out over forceDur. */
  forceT: number;
  forceDur: number;
  forceVel: Vec3;
  prevPrimary: boolean;
  prevUse: boolean;
  /** E was pressed while already holding a ball: holding E keeps the shield up. */
  useShield: boolean;
  prevJump: boolean;
  prevDodge: boolean;
  /** Dodgecoins earned this session (target hits). */
  coins: number;
  /** In-match score (§6.1). */
  score: number;
  // Stats (in-match score, §6.1).
  kos: number;
  catches: number;
  blocks: number;
}

export type BallState = 'rest' | 'held' | 'live' | 'dead';

export interface Ball {
  id: number;
  type: BallType;
  pos: Vec3;
  vel: Vec3;
  state: BallState;
  holder: number; // player id when held
  thrower: number; // last thrower, -1 if none
  throwerTeam: Team | -1;
  /** Players this live ball has already knocked out (for double KOs). */
  hits: number[];
  deflectedBy: number; // blocker id if deflected while live, else -1
  /** Thrower's movement at release ('slide', 'airborne'), for special KOs. */
  flags: string[];
  /** Near misses in progress: closest distance so far to each nearby opponent, and who has already dodged it. */
  near: { id: number; d: number }[];
  dodged: number[];
  /** Environment bounces survived while live (bounce ball). */
  bounces: number;
  /** Seconds at rest. Modes without rounds send a forgotten ball back to its start. */
  idleT: number;
  /** Pre-integration positions for the defender-favoured catch/block rewind (newest last). */
  hist: Vec3[];
}

export type SimEvent =
  | { t: 'throw'; player: number; ball: number; charge: number }
  | { t: 'pickup'; player: number; ball: number }
  | { t: 'catch'; player: number; ball: number; thrower: number }
  | { t: 'block'; player: number; ball: number; broke: boolean }
  | { t: 'dash'; player: number }
  | { t: 'dive'; player: number }
  | { t: 'slowmo'; cause: 'big_oof' | 'target'; seconds: number }
  | { t: 'target_spawn' }
  | { t: 'target_hit'; player: number; coins: number }
  | { t: 'target_gone' }
  /** ballVel: the ball's velocity at contact (hit and heavy_catch), so every client can throw the body around the same way. */
  | { t: 'ko'; player: number; by: number; ball: number; cause: 'hit' | 'catch' | 'line' | 'heavy_catch'; point: Vec3; impulse: Vec3; seed: number; special: string[]; ballVel?: Vec3 }
  | { t: 'trip'; player: number; cause: 'wall' | 'collision' | 'heavy' | 'speedball'; impulse: Vec3; seed: number }
  | { t: 'getup'; player: number }
  | { t: 'revive'; player: number }
  | { t: 'bounce'; ball: number; speed: number; surface: 'floor' | 'wall' | 'player' }
  | { t: 'catch_whiff'; player: number }
  | { t: 'dodge'; player: number; ball: number }
  | { t: 'round_start'; round: number }
  | { t: 'round_end'; winner: Team; score: [number, number] }
  /** Free-for-all: respawns are off from here. */
  | { t: 'last_stand' }
  /** Capture the Flag. `team` is the flag's own team. flag_return by player -1: it went home by itself. */
  | { t: 'flag_take' | 'flag_drop' | 'flag_return'; player: number; team: Team }
  | { t: 'capture'; player: number; score: [number, number] }
  /**
   * winner: a Team, or in free-for-all a player id (-1: a draw).
   * reason: first to RULES.roundsToWin or CTF.capturesToWin, ahead when the clock ran out, the sudden-death
   * knockout or capture (§5.1, §5.6), or one player left in the last stand (§5.3).
   */
  | { t: 'match_end'; winner: number; reason: MatchEndReason };

export type MatchEndReason = 'rounds' | 'time' | 'sudden_death' | 'captures' | 'last_stand';

export type Phase = 'countdown' | 'play' | 'round_end' | 'match_end';

export interface GameState {
  mode: Mode;
  tick: number;
  time: number;
  rng: Rng;
  arena: ArenaDef;
  players: Player[];
  balls: Ball[];
  phase: Phase;
  phaseT: number;
  round: number;
  /** Round wins, or captures in Capture the Flag. */
  score: [number, number];
  outCounter: number;
  firstKoThisRound: boolean;
  events: SimEvent[];
  /** Ball type mix used on round reset. */
  ballTypes: BallType[];
  /** Game seconds this tick (DT × timeScale). Slow motion scales everything in play. */
  dt: number;
  timeScale: number;
  /** Real seconds of slow motion remaining. */
  slowT: number;
  /** "Full slow motion" setup toggle: the whole match is slow; random triggers are off. */
  fullSlow: boolean;
  /** Real seconds of play until the next target appears. */
  targetTimer: number;
  target: { pos: Vec3; vz: number; t: number } | null;
  /** Real seconds left on the match clock (§5.1, 10:00). Counts real time, so slow motion does not stretch it. */
  matchClock: number;
  /** Game seconds the current round has been in play. Overtime starts at 2:30 (§5.1). */
  roundT: number;
  /** Metres from the centerline to each team's back boundary. court.halfLength until overtime shrinks it. */
  backLine: number;
  /** The clock ran out with the score tied: the next knockout (Capture the Flag: the next capture) ends the match. */
  suddenDeath: boolean;
  /** Free-for-all: the closing stretch with no respawns. */
  lastStand: boolean;
  /** Capture the Flag: Blue's flag, then Red's. Empty in other modes. */
  flags: Flag[];
}
