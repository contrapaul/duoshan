/** Keyboard + mouse (or trackpad) → PlayerInput. Pointer Lock for mouse look. */
import type { PlayerInput } from '../sim/types';
import { DEFAULT_BINDINGS, type Bindings } from './keys';

export class LocalInput {
  yaw = 0;
  pitch = 0;
  sensitivity = 0.0022;
  bindings: Bindings = { ...DEFAULT_BINDINGS };
  private keys = new Set<string>();
  private buttons = new Set<number>();
  onToggleView: () => void = () => {};
  onPauseChange: (paused: boolean) => void = () => {};

  constructor(private canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', (e) => {
      if (!this.locked) return;
      if (e.code === this.bindings.toggleView && !e.repeat) this.onToggleView();
      this.keys.add(e.code);
      if (e.code === this.bindings.jump || e.code === this.bindings.scoreboard) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    canvas.addEventListener('mousedown', (e) => {
      if (!this.locked) return;
      this.buttons.add(e.button);
      e.preventDefault();
    });
    window.addEventListener('mouseup', (e) => this.buttons.delete(e.button));
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.yaw -= e.movementX * this.sensitivity;
      this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch - e.movementY * this.sensitivity));
    });
    document.addEventListener('pointerlockchange', () => {
      if (!this.locked) { this.keys.clear(); this.buttons.clear(); }
      this.onPauseChange(!this.locked);
    });
    window.addEventListener('blur', () => { this.keys.clear(); this.buttons.clear(); });
  }

  get locked(): boolean {
    return document.pointerLockElement === this.canvas;
  }

  lock(): void {
    // May reject when no fresh user gesture is available (e.g. called after
    // the join round-trip); the canvas click handler re-locks on demand.
    void this.canvas.requestPointerLock().catch(() => { /* user clicks canvas to lock */ });
  }

  sample(): PlayerInput {
    const b = this.bindings;
    const k = (c: string) => this.keys.has(c);
    return {
      moveX: (k(b.moveRight) ? 1 : 0) - (k(b.moveLeft) ? 1 : 0),
      moveZ: (k(b.moveForward) ? 1 : 0) - (k(b.moveBack) ? 1 : 0),
      yaw: this.yaw,
      pitch: this.pitch,
      sprint: k(b.sprint),
      crouch: k(b.crouch),
      jump: k(b.jump),
      // Left mouse is the throw (with a ball); the bound key is a second throw button.
      primary: this.buttons.has(0) || k(b.throw),
      secondary: this.buttons.has(2) || k(b.block),
      use: k(b.pickup),
      dodge: k(b.dodge),
    };
  }
}
