import { describe, expect, it } from 'vitest';
import { NO_USAGE_WINDOWS_REASON, type AccountUsage } from '../src/domain/usage.js';
import { MissionMeter } from '../src/usage/index.js';

const CURRENT_RESET = '2026-12-10T22:10:00.000Z';
const WEEKLY_RESET = '2026-12-15T15:00:00.000Z';

/** A good reading; the reset times and the precision are the usual ones unless given. */
function windows(
  current: number,
  weekly: number,
  extra: {
    currentReset?: string | null;
    weeklyReset?: string | null;
    precision?: 'fine' | 'whole';
  } = {},
): AccountUsage {
  return {
    kind: 'windows',
    current: {
      percent: current,
      resetsAt: extra.currentReset === undefined ? CURRENT_RESET : extra.currentReset,
    },
    weekly: {
      percent: weekly,
      resetsAt: extra.weeklyReset === undefined ? WEEKLY_RESET : extra.weeklyReset,
    },
    precision: extra.precision ?? 'fine',
    readAt: '2026-12-10T20:00:00.000Z',
  };
}
const failed = (reason = 'the reading timed out'): AccountUsage => ({
  kind: 'unknown',
  reason,
  readAt: '2026-12-10T20:00:00.000Z',
});

describe('MissionMeter', () => {
  it('adds what the readings of a stretch grew by', () => {
    const meter = new MissionMeter();
    meter.open(windows(10, 4), []);
    meter.add(windows(12.5, 4.5), []);
    meter.close(windows(13, 5.2), []);
    expect(meter.usage).toEqual({
      current: { percent: 3, atLeast: false },
      weekly: { percent: 1.2, atLeast: false },
      precision: 'fine',
      otherMissions: [],
    });
  });

  it('adds up two stretches and leaves out what the account did between them', () => {
    const meter = new MissionMeter();
    meter.open(windows(10, 4), []);
    meter.close(windows(12, 5), []);
    meter.seal();
    meter.open(windows(40, 9), []);
    meter.close(windows(41.5, 9.5), []);
    expect(meter.usage.current.percent).toBe(3.5);
    expect(meter.usage.weekly.percent).toBe(1.5);
  });

  it('takes one settle reading after a stretch and nothing after the seal', () => {
    const meter = new MissionMeter();
    meter.open(windows(10, 4), []);
    meter.close(windows(12, 5), []);
    meter.add(windows(12.4, 5.1), []);
    meter.seal();
    meter.add(windows(30, 8), []);
    expect(meter.usage.current.percent).toBe(2.4);
    expect(meter.usage.weekly.percent).toBe(1.1);
  });

  it('adds the later reading alone when a window started again at a later reset time', () => {
    const meter = new MissionMeter();
    meter.open(windows(96, 4), []);
    meter.add(windows(2.5, 4.5, { currentReset: '2026-12-11T03:10:00.000Z' }), []);
    expect(meter.usage.current).toEqual({ percent: 2.5, atLeast: true });
    expect(meter.usage.weekly).toEqual({ percent: 0.5, atLeast: false });
  });

  it('takes a lower percent at the same reset time for a window that started again', () => {
    const meter = new MissionMeter();
    meter.open(windows(10, 50), []);
    meter.add(windows(11, 1.5), []);
    expect(meter.usage.current).toEqual({ percent: 1, atLeast: false });
    expect(meter.usage.weekly).toEqual({ percent: 1.5, atLeast: true });
  });

  it('takes a reading without a reset time after one with it for a window that started again', () => {
    const meter = new MissionMeter();
    meter.open(windows(10, 4), []);
    meter.add(windows(10, 4.5, { currentReset: null }), []);
    expect(meter.usage.current).toEqual({ percent: 10, atLeast: true });
  });

  it('takes reset times that differ by less than a second for one window', () => {
    const meter = new MissionMeter();
    meter.open(windows(10, 4, { currentReset: '2026-12-10T22:10:00.909Z' }), []);
    meter.add(windows(11, 4, { currentReset: '2026-12-10T22:10:00.212Z' }), []);
    meter.add(windows(12, 4, { currentReset: '2026-12-10T22:10:00.998Z' }), []);
    expect(meter.usage.current).toEqual({ percent: 2, atLeast: false });
  });

  it('measures from the first good reading when the opening one failed, and says "at least"', () => {
    const meter = new MissionMeter();
    meter.open(failed(), []);
    expect(meter.usage.unknown).toBe('the reading timed out');
    meter.add(windows(20, 6), []);
    expect(meter.usage).toMatchObject({
      current: { percent: 0, atLeast: true },
      weekly: { percent: 0, atLeast: true },
    });
    meter.add(windows(21, 6.5), []);
    expect(meter.usage.current.percent).toBe(1);
    expect(meter.usage.weekly.percent).toBe(0.5);
  });

  it('covers a failed reading in the middle by the next good one, without "at least"', () => {
    const meter = new MissionMeter();
    meter.open(windows(10, 4), []);
    meter.add(failed(), []);
    expect(meter.usage.current.percent).toBe(0);
    meter.add(windows(14, 5), []);
    expect(meter.usage).toEqual({
      current: { percent: 4, atLeast: false },
      weekly: { percent: 1, atLeast: false },
      precision: 'fine',
      otherMissions: [],
    });
  });

  it('says "at least" after a failed closing reading and still adds a good settle reading', () => {
    const meter = new MissionMeter();
    meter.open(windows(10, 4), []);
    meter.close(failed(), []);
    expect(meter.usage.current).toEqual({ percent: 0, atLeast: true });
    meter.add(windows(13, 5), []);
    meter.seal();
    expect(meter.usage.current).toEqual({ percent: 3, atLeast: true });
    expect(meter.usage.unknown).toBeUndefined();
  });

  it('says "at least" when the settle reading failed', () => {
    const meter = new MissionMeter();
    meter.open(windows(10, 4), []);
    meter.close(windows(11, 4), []);
    meter.add(failed(), []);
    meter.seal();
    expect(meter.usage.current).toEqual({ percent: 1, atLeast: true });
  });

  it('gives the fixed reason for an account without Usage Windows and keeps the percents at 0', () => {
    const meter = new MissionMeter();
    const none: AccountUsage = { kind: 'no_windows', readAt: '2026-12-10T20:00:00.000Z' };
    meter.open(none, []);
    meter.add(none, []);
    meter.close(none, []);
    expect(meter.usage).toMatchObject({
      current: { percent: 0 },
      weekly: { percent: 0 },
      unknown: NO_USAGE_WINDOWS_REASON,
    });
  });

  it('clears the reason with a good reading', () => {
    const meter = new MissionMeter();
    meter.open(windows(10, 4), []);
    meter.add(failed('network down'), []);
    expect(meter.usage.unknown).toBe('network down');
    meter.add(windows(10.5, 4), []);
    expect(meter.usage.unknown).toBeUndefined();
  });

  it('turns to whole percent for good with the first whole reading', () => {
    const meter = new MissionMeter();
    meter.open(windows(10, 4), []);
    meter.add(windows(11, 5, { precision: 'whole' }), []);
    meter.add(windows(11.5, 5.2), []);
    expect(meter.usage.precision).toBe('whole');
  });

  it('adds to the Usage the Mission had and keeps its other Missions', () => {
    const meter = new MissionMeter({
      current: { percent: 5, atLeast: true },
      weekly: { percent: 2, atLeast: false },
      precision: 'whole',
      otherMissions: ['m1'],
    });
    meter.open(windows(10, 4), ['m2']);
    meter.close(windows(11.5, 4.5), []);
    expect(meter.usage).toEqual({
      current: { percent: 6.5, atLeast: true },
      weekly: { percent: 2.5, atLeast: false },
      precision: 'whole',
      otherMissions: ['m1', 'm2'],
    });
  });

  it('never goes below zero and may pass 100', () => {
    const meter = new MissionMeter();
    meter.open(windows(10, 4), []);
    meter.add(windows(150, 4), []);
    expect(meter.usage.current.percent).toBe(140);
    // A weekly percent that sank is a window that started again: its own percent is added.
    meter.add(windows(150, 0), []);
    expect(meter.usage.weekly.percent).toBe(0);
  });

  it('keeps sums from drifting: rounding happens when the Usage is read', () => {
    const meter = new MissionMeter();
    meter.open(windows(0, 0), []);
    for (let step = 1; step <= 30; step += 1) meter.add(windows(step * 0.04, 0), []);
    expect(meter.usage.current.percent).toBe(1.2);
  });

  it('names every other Mission once', () => {
    const meter = new MissionMeter();
    meter.open(windows(10, 4), ['m2']);
    meter.add(windows(11, 4), ['m2', 'm3']);
    meter.close(windows(12, 4), ['m3']);
    expect(meter.usage.otherMissions).toEqual(['m2', 'm3']);
  });
});
