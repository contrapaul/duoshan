import { describe, expect, it } from 'vitest';
import { ACTIONS, DEFAULT_BINDINGS, formatKey, mergeBindings } from './keys';

describe('mergeBindings', () => {
  it('fills missing actions with defaults', () => {
    const b = mergeBindings({ moveForward: 'KeyI' });
    expect(b.moveForward).toBe('KeyI');
    for (const a of ACTIONS) if (a !== 'moveForward') expect(b[a]).toBe(DEFAULT_BINDINGS[a]);
  });
  it('ignores unknown actions, non-strings and empty codes', () => {
    const b = mergeBindings({
      hacker: 'KeyH',
      jump: ' ',
      throw: 42,
      crouch: 'KeyX',
    } as Record<string, unknown>);
    expect(b.jump).toBe(DEFAULT_BINDINGS.jump);
    expect(b.throw).toBe(DEFAULT_BINDINGS.throw);
    expect(b.crouch).toBe('KeyX');
    expect((b as Record<string, unknown>).hacker).toBeUndefined();
  });
  it('survives junk input', () => {
    expect(mergeBindings(null)).toEqual(DEFAULT_BINDINGS);
    expect(mergeBindings('nope')).toEqual(DEFAULT_BINDINGS);
    expect(mergeBindings(123)).toEqual(DEFAULT_BINDINGS);
  });
});

describe('formatKey', () => {
  it('formats common codes', () => {
    expect(formatKey('KeyW')).toBe('W');
    expect(formatKey('Space')).toBe('Space');
    expect(formatKey('ShiftLeft')).toBe('Shift L');
    expect(formatKey('Tab')).toBe('Tab');
    expect(formatKey('ArrowUp')).toBe('Up');
  });
});
