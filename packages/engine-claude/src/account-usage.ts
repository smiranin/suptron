import type { AccountUsage, UsageWindowReading } from '@suptron/runtime';

/** Why an answer of the Engine gave no reading. */
export const NO_WINDOWS_IN_ANSWER_REASON = "the Engine's answer holds no Usage Windows";

/** A plain object, or null for anything else. */
function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** The value as an ISO time, or null when it is no time. */
function isoTime(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

/**
 * One window of the answer: 'absent' when the answer has none, 'unreadable' when it holds no
 * number, else the reading and whether its percent is the precise one.
 */
function windowOf(
  value: unknown,
): 'absent' | 'unreadable' | { reading: UsageWindowReading; fine: boolean } {
  if (value === null || value === undefined) return 'absent';
  const window = recordOf(value);
  if (!window) return 'unreadable';
  const precise = finiteNumber(window.utilization_precise);
  const percent = precise ?? finiteNumber(window.utilization);
  if (percent === null) return 'unreadable';
  return { reading: { percent, resetsAt: isoTime(window.resets_at) }, fine: precise !== null };
}

/**
 * Reads the SDK's answer to a usage request. `response` is unknown on purpose: its shape may
 * change without notice, and two of the fields read here are not in the SDK's types. A window the
 * answer leaves out beside a readable one counts as empty.
 */
export function accountUsageOf(response: unknown, now: Date): AccountUsage {
  const unknown: AccountUsage = {
    kind: 'unknown',
    reason: NO_WINDOWS_IN_ANSWER_REASON,
    readAt: now.toISOString(),
  };
  const answer = recordOf(response);
  if (!answer) return unknown;
  if (answer.rate_limits_available === false || answer.rate_limits === null) {
    return { kind: 'no_windows', readAt: now.toISOString() };
  }
  const limits = recordOf(answer.rate_limits);
  if (!limits) return unknown;
  const current = windowOf(limits.five_hour);
  const weekly = windowOf(limits.seven_day);
  if (current === 'unreadable' || weekly === 'unreadable') return unknown;
  if (current === 'absent' && weekly === 'absent') return unknown;
  const empty = { reading: { percent: 0, resetsAt: null }, fine: true };
  const read = {
    current: current === 'absent' ? empty : current,
    weekly: weekly === 'absent' ? empty : weekly,
  };
  return {
    kind: 'windows',
    current: read.current.reading,
    weekly: read.weekly.reading,
    precision: read.current.fine && read.weekly.fine ? 'fine' : 'whole',
    readAt: isoTime(recordOf(limits.seven_day_breakdown)?.as_of) ?? now.toISOString(),
  };
}
