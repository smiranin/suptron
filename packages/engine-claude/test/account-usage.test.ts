import { describe, expect, it } from 'vitest';
import { NO_WINDOWS_IN_ANSWER_REASON, accountUsageOf } from '../src/account-usage.js';

const NOW = new Date('2026-12-10T20:00:00.000Z');

/** The answer of an account of type `team`, as the SDK gave it. */
const answer = () => ({
  subscription_type: 'team',
  rate_limits_available: true,
  rate_limits: {
    five_hour: {
      utilization: 31,
      utilization_precise: 30.1,
      resets_at: '2026-12-10T22:10:00.909374+00:00',
    },
    seven_day: {
      utilization: 14,
      utilization_precise: 13.3,
      resets_at: '2026-12-15T15:00:00.909396+00:00',
    },
    seven_day_breakdown: { as_of: '2026-12-10T19:51:18.945274+00:00' },
  },
});
const unknown = { kind: 'unknown', reason: NO_WINDOWS_IN_ANSWER_REASON, readAt: NOW.toISOString() };

describe('accountUsageOf', () => {
  it('reads both windows in fine percent, their reset times and the time they were counted at', () => {
    expect(accountUsageOf(answer(), NOW)).toEqual({
      kind: 'windows',
      current: { percent: 30.1, resetsAt: '2026-12-10T22:10:00.909Z' },
      weekly: { percent: 13.3, resetsAt: '2026-12-15T15:00:00.909Z' },
      precision: 'fine',
      readAt: '2026-12-10T19:51:18.945Z',
    });
  });

  it('falls back to whole percent when the precise number is missing', () => {
    const whole = answer();
    delete (whole.rate_limits.five_hour as Record<string, unknown>).utilization_precise;
    delete (whole.rate_limits.seven_day as Record<string, unknown>).utilization_precise;
    expect(accountUsageOf(whole, NOW)).toMatchObject({
      kind: 'windows',
      current: { percent: 31 },
      weekly: { percent: 14 },
      precision: 'whole',
    });
  });

  it('is whole as soon as one window has only whole percent', () => {
    const mixed = answer();
    delete (mixed.rate_limits.seven_day as Record<string, unknown>).utilization_precise;
    expect(accountUsageOf(mixed, NOW)).toMatchObject({
      current: { percent: 30.1 },
      weekly: { percent: 14 },
      precision: 'whole',
    });
  });

  it.each([
    ['rate limits are not available', { rate_limits_available: false, rate_limits: null }],
    ['rate limits are null', { subscription_type: 'api', rate_limits: null }],
    ['they are said not to be available', { ...answer(), rate_limits_available: false }],
  ])('says the account has no Usage Windows when %s', (_name, response) => {
    expect(accountUsageOf(response, NOW)).toEqual({
      kind: 'no_windows',
      readAt: NOW.toISOString(),
    });
  });

  it.each(['five_hour', 'seven_day'] as const)(
    'counts a %s window that is null or left out as empty, without a reset time',
    (window) => {
      const other = window === 'five_hour' ? 'weekly' : 'current';
      const mine = window === 'five_hour' ? 'current' : 'weekly';
      const nulled = { ...answer(), rate_limits: { ...answer().rate_limits, [window]: null } };
      const absent = answer();
      delete (absent.rate_limits as Record<string, unknown>)[window];
      for (const response of [nulled, absent]) {
        const usage = accountUsageOf(response, NOW);
        expect(usage).toMatchObject({ kind: 'windows', precision: 'fine' });
        expect(usage).toMatchObject({ [mine]: { percent: 0, resetsAt: null } });
        expect(
          (usage as unknown as Record<string, { percent: number }>)[other]!.percent,
        ).toBeGreaterThan(0);
      }
    },
  );

  it.each([
    ['null', null],
    ['an empty object', {}],
    ['a string', 'usage'],
    ['an array', []],
    ['rate limits without windows', { rate_limits: { seven_day_breakdown: {} } }],
    ['both windows null', { rate_limits: { five_hour: null, seven_day: null } }],
    [
      'text where numbers should be',
      {
        rate_limits: {
          five_hour: { utilization: '31', utilization_precise: 'a lot' },
          seven_day: { utilization: 14 },
        },
      },
    ],
    [
      'a window that is no object',
      { rate_limits: { five_hour: 31, seven_day: { utilization: 14 } } },
    ],
    ['a number that is not finite', { rate_limits: { five_hour: { utilization: Number.NaN } } }],
  ])('is unknown for %s', (_name, response) => {
    expect(accountUsageOf(response, NOW)).toEqual(unknown);
  });

  it('takes the time of the call when the answer names no time or an unreadable one', () => {
    const untimed = answer();
    delete (untimed.rate_limits as Record<string, unknown>).seven_day_breakdown;
    expect(accountUsageOf(untimed, NOW)).toMatchObject({ readAt: NOW.toISOString() });
    const odd = {
      ...answer(),
      rate_limits: { ...answer().rate_limits, seven_day_breakdown: { as_of: 'soon' } },
    };
    expect(accountUsageOf(odd, NOW)).toMatchObject({ readAt: NOW.toISOString() });
  });

  it('leaves out a reset time it cannot read', () => {
    const odd = answer();
    (odd.rate_limits.five_hour as Record<string, unknown>).resets_at = 'later';
    delete (odd.rate_limits.seven_day as Record<string, unknown>).resets_at;
    expect(accountUsageOf(odd, NOW)).toMatchObject({
      current: { percent: 30.1, resetsAt: null },
      weekly: { percent: 13.3, resetsAt: null },
    });
  });
});
