/**
 * Key binding map and merge-with-defaults logic (pure, no DOM).
 * Settings live in the existing 'duoshan.settings' localStorage blob as `keys`.
 */
export const ACTIONS = [
  'moveForward', 'moveBack', 'moveLeft', 'moveRight',
  'sprint', 'crouch', 'jump', 'dodge',
  'pickup',   // pick up / catch / shield (E)
  'throw',    // second throw button (Q)
  'block',    // block stance key (right mouse still works)
  'scoreboard', 'toggleView',
] as const;

export type Action = (typeof ACTIONS)[number];

export type Bindings = Record<Action, string>;

export const ACTION_LABELS: Record<Action, string> = {
  moveForward: 'Move forward',
  moveBack: 'Move back',
  moveLeft: 'Move left',
  moveRight: 'Move right',
  sprint: 'Sprint',
  crouch: 'Crouch',
  jump: 'Jump',
  dodge: 'Tumble dodge',
  pickup: 'Pick up or shield',
  throw: 'Throw',
  block: 'Block',
  scoreboard: 'Scoreboard',
  toggleView: 'Toggle view',
};

// Block has no default key on purpose: right mouse stays the block button,
// so this is a spare key (R) rather than a second way to trigger one press.
export const DEFAULT_BINDINGS: Bindings = {
  moveForward: 'KeyW', moveBack: 'KeyS', moveLeft: 'KeyA', moveRight: 'KeyD',
  sprint: 'ShiftLeft', crouch: 'KeyC', jump: 'Space', dodge: 'KeyF',
  pickup: 'KeyE', throw: 'KeyQ', block: 'KeyR', scoreboard: 'Tab', toggleView: 'KeyV',
};

/** Merge saved bindings over the defaults. Unknown actions, wrong types and empty codes are dropped. */
export function mergeBindings(saved: unknown): Bindings {
  const out = { ...DEFAULT_BINDINGS };
  if (!saved || typeof saved !== 'object') return out;
  for (const a of ACTIONS) {
    const v = (saved as Record<string, unknown>)[a];
    if (typeof v === 'string' && v.trim().length > 0) out[a] = v;
  }
  return out;
}

export function formatKey(code: string): string {
  if (code === 'Space') return 'Space';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Arrow')) return code.slice(5);
  if (code.startsWith('Shift')) return 'Shift ' + (code.endsWith('Left') ? 'L' : code.endsWith('Right') ? 'R' : code.slice(5));
  if (code.startsWith('Control')) return 'Ctrl ' + code.slice(7);
  if (code.startsWith('Alt')) return 'Alt ' + code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return code.slice(6);
  return code;
}

const KEY = 'duoshan.settings';

/** Read the bindings stored in the settings blob. Never throws. */
export function loadBindings(): Bindings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as { keys?: unknown };
    return mergeBindings(saved.keys);
  } catch { return { ...DEFAULT_BINDINGS }; }
}

/** Write bindings into the settings blob, keeping the other settings. Never throws. */
export function saveBindings(b: Bindings): void {
  try {
    const raw = localStorage.getItem(KEY);
    const saved = raw ? JSON.parse(raw) as Record<string, unknown> : {};
    saved.keys = b;
    localStorage.setItem(KEY, JSON.stringify(saved));
  } catch { /* private mode */ }
}
