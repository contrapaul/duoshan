/**
 * Starting values from PROJECT_PLAN.md §18.1 and §4.5. Every number here is a
 * playtest starting point, not a final value.
 */

export const TICK_HZ = 60;
export const DT = 1 / TICK_HZ;
export const GRAVITY = 9.81;

export const PLAYER = {
  radius: 0.3,
  height: 1.8,
  crouchHeight: 1.1,
  eyeStand: 1.62,
  eyeCrouch: 0.95,
  runSpeed: 5.0,
  sprintSpeed: 7.0,
  crouchSpeed: 2.2,
  /** How fast a sprint builds from run speed to sprint speed (m/s²): about 0.25 s. Steering is not slowed. */
  sprintAccel: 8,
  /** Speeding up toward the wanted velocity (m/s²). */
  groundAccel: 60,
  /** Stopping, when no direction is held (m/s²). */
  groundDecel: 70,
  airControl: 0.3,
  jumpSpeed: Math.sqrt(2 * GRAVITY * 0.6),
  staminaMax: 3.0,
  staminaRegenDelay: 1.0,
  staminaRegenTime: 4.0,
  slideMinSpeedFrac: 0.8,
  slideSpeed: 8.0,
  slideTime: 0.8,
  slideCooldown: 1.0,
  slideStaminaCost: 0.5,
  tripTime: 1.5,
  getUpTime: 0.6,
  tripSpeedThreshold: 6.0,
  wallTripAngleDeg: 30,
  /** After getting up you can't be tripped again for this long (no trip loops against walls or crowds). */
  tripImmunity: 2.0,
  /** Sidestep dash (A/D + Space): ~2.5 m over 0.2 s. Speed eases out, so peak = 2.5 / (0.2 × 0.75). */
  dashTime: 0.2,
  dashSpeed: 16.7,
  dashCooldown: 0.8,
  dashStaminaCost: 0.4,
  /**
   * Tumble dodge (dive, then roll to your feet), in the held direction. About
   * 4.5 m. You can still be hit, but you are low; your hands are busy throughout.
   */
  diveTime: 0.75,
  diveSpeed: 7.0,
  /** Speed coming out of the roll. */
  diveExitSpeed: 4.0,
  /** Share of the dive at full speed (the flight) before it slows through the roll. */
  diveFlight: 0.42,
  /** Hitbox height while diving. */
  diveHeight: 0.9,
  diveCooldown: 1.0,
  diveStaminaCost: 0.8,
  /** Block stance caps movement at walking speed. */
  walkSpeed: 2.5,
};

export const HANDLING = {
  pickupRange: 1.6,
  pickupAngleDeg: 75,
  pickupTime: 0.15,
  /** Empty-handed, you pick up a ball this close to your feet without pressing anything. Wider than the heavy-ball trip. */
  walkPickupRange: 0.6,
  /** Hold time for a full charge, wind-up included. */
  maxCharge: 0.6,
  catchWindow: 0.35,
  catchCooldown: 0.5,
  catchRadius: 0.7,
  catchConeDeg: 35,
  /**
   * Defender-favoured rewind: a catch or shield block succeeds if the ball was
   * inside the volume on any of the last N ticks (200 ms at 60 Hz). Makes a
   * catch you saw on your screen count; 0 restores the current-tick behaviour.
   */
  catchRewindTicks: 12,
  /** Block stance: the held ball becomes a solid shield this far in front of the chest. */
  shieldForward: 0.45,
  inheritVelocity: 0.5,
  /** A live ball passing within this many metres of a player's body without hitting them is a "Dodge". */
  dodgeMargin: 0.6,
};

export type BallType = 'standard' | 'speed' | 'heavy' | 'bounce';

export interface BallDef {
  type: BallType;
  radius: number;
  speedQuick: number;
  speedAimed: number;
  gravityScale: number;
  restitution: number;
  rollingDrag: number;
  windup: number;
  /** Time to raise the shield in block stance with this ball held. */
  blockWindup: number;
  spreadQuickDeg: number;
  spreadAimedDeg: number;
  catchable: boolean;
  /** Hitting a shield knocks the shield ball out of the blocker's hands and shoves them (heavy). */
  breaksShield: boolean;
  catchRadiusScale: number;
  catchConeDeg: number;
  /** Knockout ragdoll impulse (cosmetic): 0 limp, 1 small, 3 dramatic. */
  koImpulse: number;
  /** After an environment bounce, above this speed the ball can still trip/push (speed ball only). */
  fastDeadMinSpeed: number;
  /** Environment bounces a thrown ball survives while staying live (bounce ball: 2). */
  liveBounces: number;
}

export const BALLS: Record<BallType, BallDef> = {
  standard: {
    type: 'standard', radius: 0.15, speedQuick: 18, speedAimed: 18, gravityScale: 1.0,
    restitution: 0.6, rollingDrag: 1.2, windup: 0.125, blockWindup: 0.1,
    spreadQuickDeg: 4.0, spreadAimedDeg: 1.2, catchable: true, breaksShield: false,
    catchRadiusScale: 1, catchConeDeg: 35, koImpulse: 0, fastDeadMinSpeed: Infinity, liveBounces: 0,
  },
  speed: {
    type: 'speed', radius: 0.135, speedQuick: 25, speedAimed: 29, gravityScale: 0.8,
    restitution: 0.7, rollingDrag: 0.7, windup: 0.125, blockWindup: 0.1,
    spreadQuickDeg: 6.0, spreadAimedDeg: 0.6, catchable: true, breaksShield: false,
    catchRadiusScale: 0.85, catchConeDeg: 30, koImpulse: 1, fastDeadMinSpeed: 12, liveBounces: 0,
  },
  heavy: {
    type: 'heavy', radius: 0.17, speedQuick: 13.5, speedAimed: 13.5, gravityScale: 1.6,
    restitution: 0.15, rollingDrag: 3.0, windup: 0.325, blockWindup: 0.25,
    spreadQuickDeg: 3.0, spreadAimedDeg: 1.5, catchable: false, breaksShield: true,
    catchRadiusScale: 1, catchConeDeg: 35, koImpulse: 3, fastDeadMinSpeed: Infinity, liveBounces: 0,
  },
  // Lime green test ball: very bouncy, and stays live for two floor/wall bounces (bank shots).
  bounce: {
    type: 'bounce', radius: 0.15, speedQuick: 17, speedAimed: 17, gravityScale: 1.0,
    restitution: 0.85, rollingDrag: 0.9, windup: 0.125, blockWindup: 0.1,
    spreadQuickDeg: 4.0, spreadAimedDeg: 1.2, catchable: true, breaksShield: false,
    catchRadiusScale: 1, catchConeDeg: 35, koImpulse: 1, fastDeadMinSpeed: Infinity, liveBounces: 2,
  },
};

export const RULES = {
  roundsToWin: 4,
  roundEndPause: 3,
  countdown: 2,
  reviveDelay: 1.0,
  /**
   * Classic: a knocked-out player lies on the court as a ragdoll this long,
   * then takes a seat on the bench (owner, 2026-12-02). Modes with respawn
   * will use their own value.
   */
  koRagdollSeconds: 5,
  /** Free-for-all and Capture the Flag: seconds out before you come back. */
  respawn: 6,
  /** Free-for-all and Capture the Flag have no rounds to reset the balls: one untouched this long goes back to its start. */
  idleBallSeconds: 20,
  spawnProtection: 1.0,
  /** Match length in real seconds (§5.1 match end). */
  matchSeconds: 600,
  /** Round game seconds before overtime shrink starts (§5.1 anti-stall). */
  overtimeStart: 150,
  /** Metres per game second the back line moves inward. */
  overtimeShrinkRate: 0.1,
  /** Minimum distance from the centerline to a team's back boundary. */
  overtimeMinBackLine: 3,
};

/** Free-for-all (PROJECT_PLAN.md §5.3). */
export const FFA = {
  maxPlayers: 8,
  /** Match clock left when respawns stop: 8:00 of brawl, then 2:00 of last stand. */
  lastStand: 120,
};

/** Capture the Flag (PROJECT_PLAN.md §5.6). */
export const CTF = {
  capturesToWin: 3,
  /** A dropped flag goes home by itself after this long. */
  returnSeconds: 15,
  /** Touching a flag or your stand: this close, and no further above or below than this. */
  touchRadius: 0.9,
  touchHeight: 1.2,
};

/** In-match score (PROJECT_PLAN.md §6.1). */
export const SCORE = {
  ko: 100,
  catch: 150,
  block: 50,
  roundWin: 100,
  matchWin: 300,
  capture: 200,
  /** Free-for-all: the last one standing. */
  lastStand: 500,
  special: { first: 50, double: 100, bounce_out: 75, slide: 50, airborne: 50, bank_shot: 50 } as Record<string, number>,
};

/** Slow motion (PROJECT_PLAN.md §4.7). Durations are real seconds. */
export const SLOWMO = {
  scale: 0.4,
  /** Time-scale change per real second (1 → 0.4 in 0.3 s). */
  easeRate: 2,
  /** A "Big oof" is a live ball hitting the head (top headZone metres of the body). */
  bigOofChance: 0.5,
  bigOofSeconds: 8,
  headZone: 0.3,
  targetEvery: 90,
  targetUp: 15,
  targetSeconds: 12,
  targetRadius: 0.5,
  targetCoins: 100,
};
