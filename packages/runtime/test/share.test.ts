import { describe, expect, it } from 'vitest';
import { missionShares } from '../src/domain/share.js';

const priced = (name: string, usd: number) => ({
  name,
  cost: { usd, inputTokens: 0, outputTokens: 0 },
});
const sum = (shares: Record<string, number>) =>
  Math.round(Object.values(shares).reduce((total, share) => total + share, 0) * 10) / 10;

describe('missionShares', () => {
  it('gives equal prices equal Shares that add up to exactly 100', () => {
    const shares = missionShares([priced('a', 1), priced('b', 1), priced('core', 1)], []);
    expect(shares).toEqual({ a: 33.4, b: 33.3, core: 33.3 });
    expect(sum(shares)).toBe(100);
  });

  it('weighs the Core by its price', () => {
    expect(missionShares([priced('a', 0.5), priced('b', 0.5), priced('core', 9)], [])).toEqual({
      a: 5,
      b: 5,
      core: 90,
    });
  });

  it('counts the Side Slots in', () => {
    const shares = missionShares([priced('a', 3), priced('core', 1)], [priced('docs', 4)]);
    expect(shares).toEqual({ a: 37.5, core: 12.5, docs: 50 });
  });

  it('keeps the sum at 100 for prices that do not divide evenly', () => {
    const shares = missionShares(
      [priced('a', 0.0137), priced('b', 0.2291), priced('c', 0.0003), priced('core', 0.4177)],
      [priced('docs', 0.0911), priced('log', 0.0001)],
    );
    expect(sum(shares)).toBe(100);
    for (const share of Object.values(shares))
      expect(share * 10).toBeCloseTo(Math.round(share * 10));
  });

  it('is empty when nothing has a price', () => {
    expect(missionShares([priced('a', 0), priced('core', 0)], [priced('docs', 0)])).toEqual({});
    expect(missionShares([], [])).toEqual({});
  });

  it('gives a single record the whole', () => {
    expect(missionShares([priced('a', 0.02)], [])).toEqual({ a: 100 });
  });
});
