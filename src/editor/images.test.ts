import { describe, expect, it } from 'vitest';
import { fitSize, qualityLadder, SIGN_MAX_PX } from './images';

describe('fitSize', () => {
  it('leaves a small picture alone', () => {
    expect(fitSize(400, 300, 1024)).toEqual({ width: 400, height: 300 });
  });
  it('scales the longer side to maxPx', () => {
    expect(fitSize(2000, 1000, 1024)).toEqual({ width: 1024, height: 512 });
    expect(fitSize(1000, 2000, 1024)).toEqual({ width: 512, height: 1024 });
  });
  it('keeps a minimum of 1px', () => {
    expect(fitSize(1, 1, 1024)).toEqual({ width: 1, height: 1 });
  });
  it('matches SIGN_MAX_PX default behaviour', () => {
    expect(fitSize(4096, 4096, SIGN_MAX_PX)).toEqual({ width: SIGN_MAX_PX, height: SIGN_MAX_PX });
  });
});

describe('qualityLadder', () => {
  it('is best first and ends at 0.4', () => {
    const q = qualityLadder();
    expect(q[0]).toBe(0.85);
    expect(q[q.length - 1]).toBe(0.4);
    expect(q).toEqual([0.85, 0.7, 0.55, 0.4]);
  });
});
