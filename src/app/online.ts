/**
 * Online match session (Phase 2b): one WebSocket to the GameRoom referee.
 * It sends one command per sim tick (src/net/commands) and receives the referee's 30 Hz
 * snapshots. The frame loop (main.ts) predicts only your own movement and
 * draws everything else from a snapshot buffer (src/net). Reconnect arrives
 * in Phase 2d.
 */
import { encodeInput, type RoomClientMsg, type RoomServerMsg, type RoomSetup } from '../net/protocol';
import { decodeSnapshot, type Snapshot } from '../net/snapshot';
import type { PlayerInput, SimEvent } from '../sim/types';

export interface WelcomeMsg extends RoomSetup {
  code: string;
  playerId: number;
  seed: number;
  teamSize: number;
  players: { id: number; name: string; team: 0 | 1; bot: boolean }[];
}

export interface OnlineCallbacks {
  onWelcome(w: WelcomeMsg): void;
  onSnapshot(snap: Snapshot): void;
  onEvents(events: SimEvent[]): void;
  /** A human joined/left: apply the roster to the local state. */
  onRoster(msg: { t: 'joined'; player: { id: number; name: string; team: 0 | 1; bot: boolean } } | { t: 'left'; playerId: number }): void;
  onFull(players: number): void;
  /** Connection closed: `reason` is '' when we closed it ourselves. */
  onClosed(reason: string): void;
}

export class OnlineSession {
  private ws: WebSocket | undefined;
  private seq = 0;

  constructor(readonly code: string, readonly name: string, private cbs: OnlineCallbacks) {}

  connect(): void {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/rt/room?code=${this.code}`);
    this.ws = ws;
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      const hello: RoomClientMsg = { t: 'hello', name: this.name };
      ws.send(JSON.stringify(hello));
    };
    ws.onmessage = (ev) => this.onMessage(ev.data);
    ws.onclose = (ev) => {
      if (this.closed) return;
      this.closed = true;
      this.cbs.onClosed(ev.reason ? `room closed: ${ev.reason}` : `connection lost (${ev.code})`);
    };
  }

  /** Send one command (one sim tick of input). Returns its seq, for prediction. */
  sendInput(input: PlayerInput): number | undefined {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return undefined;
    const seq = this.seq++;
    try {
      ws.send(encodeInput(seq, input));
    } catch {
      return undefined; /* close handler reports the disconnect */
    }
    return seq;
  }

  closed = false;

  close(): void {
    this.closed = true;
    try {
      this.ws?.close(1000, 'leaving');
    } catch { /* already gone */ }
    this.ws = undefined;
  }

  private onMessage(data: unknown): void {
    if (typeof data !== 'string') {
      this.cbs.onSnapshot(decodeSnapshot(data as ArrayBuffer));
      return;
    }
    const msg = JSON.parse(data) as RoomServerMsg;
    switch (msg.t) {
      case 'welcome':
        this.cbs.onWelcome(msg);
        break;
      case 'joined':
      case 'left':
        this.cbs.onRoster(msg);
        break;
      case 'events':
        this.cbs.onEvents(msg.e);
        break;
      case 'full':
        this.cbs.onFull(msg.players);
        break;
      case 'bye':
        this.cbs.onClosed(msg.reason);
        break;
    }
  }
}
