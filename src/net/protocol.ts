/**
 * Shared room protocol (PROJECT_PLAN.md §9.1, §13.5, §13.6).
 *
 * Binary for gameplay (snapshot in snapshot.ts, input here), JSON control
 * messages for join/leave/events. Pure: runs in the browser, in the Durable
 * Objects, and headless in tests.
 */
import type { ArenaDef } from '../sim/arena';
import { CLASSIC_GYM } from '../sim/arena';
import { BOT_NAMES, modesFor } from '../sim/game';
import { toArena, validateMap } from '../sim/map';
import { nextInt, type Rng } from '../sim/rng';
import type { Mode, PlayerInput } from '../sim/types';
import type { SimEvent } from '../sim/types';

// ---------------------------------------------------------------------------
// Room codes (§9.1): 5 characters, unambiguous alphabet (no O/0/I/1).

export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function generateRoomCode(rng: Rng): string {
  let code = '';
  for (let i = 0; i < 5; i++) code += CODE_ALPHABET[nextInt(rng, CODE_ALPHABET.length)]!;
  return code;
}

/** A safe random guest display name, e.g. "Swift Otter 42" (§9.1). */
export function guestName(rng: Rng): string {
  return `${BOT_NAMES[nextInt(rng, BOT_NAMES.length)]} ${10 + nextInt(rng, 90)}`;
}

/** Clamp a guest-supplied name to something safe to store and display. */
export function cleanName(raw: string | undefined, rng: Rng): string {
  const name = (raw ?? '').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 20);
  return name.length >= 2 ? name : guestName(rng);
}

// ---------------------------------------------------------------------------
// Binary input packets (§13.5): one tick of PlayerInput, 12 bytes total.
// The server applies the newest packet it has for each human each tick;
// sequence numbers exist so reconciliation (Phase 2c) can replay inputs.

// Little-endian is pinned explicitly at every multi-byte DataView operation:
// some runtimes (e.g. certain Node 24 builds) default DataView to big-endian,
// and the worker and the browser must agree regardless of their defaults.

const TAU = Math.PI * 2;

export function encodeInput(seq: number, input: PlayerInput): ArrayBuffer {
  const buf = new ArrayBuffer(1 + 4 + 2 + 2 + 2 + 1);
  const v = new DataView(buf);
  v.setUint8(0, 2 /* MSG_INPUT */);
  v.setUint32(1, seq, true);
  v.setInt8(5, Math.round(Math.max(-1, Math.min(1, input.moveX)) * 127));
  v.setInt8(6, Math.round(Math.max(-1, Math.min(1, input.moveZ)) * 127));
  v.setUint16(7, Math.round((((input.yaw % TAU) + TAU) % TAU) / TAU * 65535), true);
  v.setInt16(9, Math.round(Math.max(-1.6, Math.min(1.6, input.pitch)) * 1000), true);
  v.setUint8(11,
    (input.sprint ? 1 : 0) | (input.crouch ? 2 : 0) | (input.jump ? 4 : 0) |
    (input.primary ? 8 : 0) | (input.secondary ? 16 : 0) | (input.use ? 32 : 0) | (input.dodge ? 64 : 0));
  return buf;
}

/**
 * Button presses seen in any input packet since the last referee tick. A click
 * that starts and ends between two ticks (packets arrive in bursts) would
 * otherwise never be seen, so the tick sees it as held for that one tick.
 */
export interface Latched { primary: boolean; secondary: boolean; use: boolean; jump: boolean; dodge: boolean }

export const NO_LATCH: Latched = { primary: false, secondary: false, use: false, jump: false, dodge: false };

export function latch(l: Latched, input: PlayerInput): Latched {
  return {
    primary: l.primary || input.primary,
    secondary: l.secondary || input.secondary,
    use: l.use || input.use,
    jump: l.jump || input.jump,
    dodge: l.dodge || input.dodge,
  };
}

/** The input a tick applies: the newest packet, with any press since the last tick held down. */
export function withLatched(input: PlayerInput, l: Latched): PlayerInput {
  return {
    ...input,
    primary: input.primary || l.primary,
    secondary: input.secondary || l.secondary,
    use: input.use || l.use,
    jump: input.jump || l.jump,
    dodge: input.dodge || l.dodge,
  };
}

export function decodeInput(buf: ArrayBuffer | Uint8Array): { seq: number; input: PlayerInput } {
  // Runtimes deliver binary WS data as either an ArrayBuffer or a Uint8Array,
  // and local wrangler's ArrayBuffer comes from another realm, so
  // `instanceof ArrayBuffer` cannot tell them apart: ask for a view instead.
  const v = ArrayBuffer.isView(buf)
    ? new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
    : new DataView(buf);
  const seq = v.getUint32(1, true);
  return {
    seq,
    input: {
      moveX: v.getInt8(5) / 127,
      moveZ: v.getInt8(6) / 127,
      yaw: (v.getUint16(7, true) / 65535) * TAU,
      pitch: v.getInt16(9, true) / 1000,
      sprint: !!(v.getUint8(11) & 1),
      crouch: !!(v.getUint8(11) & 2),
      jump: !!(v.getUint8(11) & 4),
      primary: !!(v.getUint8(11) & 8),
      secondary: !!(v.getUint8(11) & 16),
      use: !!(v.getUint8(11) & 32),
      dodge: !!(v.getUint8(11) & 64),
    },
  };
}

// ---------------------------------------------------------------------------
// JSON control messages.

/** What a room plays. No `arena`: Classic Gym. */
export interface RoomSetup { mode: Mode; arena?: ArenaDef }

/** Largest create-room request, in characters. A map at every limit is about half this. */
export const MAX_ROOM_REQUEST = 200_000;

/**
 * Check an untrusted create-room request. Signs and pictures are dropped: the
 * referee does not need them, and a room must not pass strangers' pictures around.
 */
export function roomSetup(req: { mode?: unknown; map?: unknown }): { ok: true; setup: RoomSetup } | { ok: false; error: string } {
  let arena: ArenaDef | undefined;
  if (req.map !== undefined) {
    const r = validateMap(req.map);
    if (!r.ok) return { ok: false, error: `bad map: ${r.errors[0]}` };
    arena = toArena(r.map);
  }
  const mode = (req.mode ?? 'classic') as Mode;
  if (!modesFor(arena ?? CLASSIC_GYM).includes(mode)) return { ok: false, error: 'this map cannot play that mode' };
  return { ok: true, setup: arena ? { mode, arena } : { mode } };
}

export type RoomPlayer = { id: number; name: string; team: 0 | 1; bot: boolean };

export type RoomClientMsg =
  /** First message after the WebSocket opens; `name` is optional (guests). */
  { t: 'hello'; name?: string }
  /** Ask the room to start the match (host convenience; the match starts on the first join anyway). */
  | { t: 'start' };

export type RoomServerMsg =
  /** Sent after hello: the client now controls `playerId`. */
  { t: 'welcome'; code: string; playerId: number; seed: number; teamSize: number; players: RoomPlayer[]; mode: Mode; arena?: ArenaDef }
  | { t: 'joined'; player: RoomPlayer }
  | { t: 'left'; playerId: number }
  /** Sim events since the last message (knockouts, throws, round changes, …). */
  | { t: 'events'; e: SimEvent[] }
  | { t: 'full'; players: number }
  | { t: 'bye'; reason: string };

export function roomPlayers(state: { players: { id: number; name: string; team: 0 | 1; bot: boolean }[] }): RoomPlayer[] {
  return state.players.map((p) => ({ id: p.id, name: p.name, team: p.team, bot: p.bot }));
}
