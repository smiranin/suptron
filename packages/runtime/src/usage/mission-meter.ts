import {
  NO_USAGE_WINDOWS_REASON,
  ZERO_MISSION_USAGE,
  type AccountUsage,
  type MissionUsage,
  type UsageWindowReading,
} from '../domain/usage.js';

/**
 * Two reset times of one window differ by less than this: the account's reset times jitter by
 * fractions of a second from one reading to the next.
 */
export const WINDOW_RESET_TOLERANCE_MS = 60_000;

type WindowsReading = Extract<AccountUsage, { kind: 'windows' }>;

const WINDOWS = ['current', 'weekly'] as const;

/** True when the window of `later` is not the one `earlier` was read from any more. */
function startedAgain(earlier: UsageWindowReading, later: UsageWindowReading): boolean {
  if (later.percent < earlier.percent) return true;
  if (earlier.resetsAt === null) return false;
  if (later.resetsAt === null) return true;
  return Date.parse(later.resetsAt) - Date.parse(earlier.resetsAt) > WINDOW_RESET_TOLERANCE_MS;
}

/** One decimal, as a Usage is shown. */
function roundToTenth(percent: number): number {
  return Math.round(percent * 10) / 10;
}

/**
 * The arithmetic of one Mission's Usage. A stretch is a time in which the Mission works; the
 * meter adds up, per Usage Window, what the account's readings grew by inside each stretch, and
 * notes what it could not measure. It holds no timers and reads nothing itself.
 */
export class MissionMeter {
  private readonly percent: Record<(typeof WINDOWS)[number], number>;
  private readonly atLeast: Record<(typeof WINDOWS)[number], boolean>;
  private precision: MissionUsage['precision'];
  private unknown: string | undefined;
  private readonly otherMissions: string[];
  /** The latest good reading of the stretch under way; null when it has none yet. */
  private earlier: WindowsReading | null = null;
  /** True from `open` until `seal`: readings are taken. */
  private measuring = false;
  /** True when the latest reading of the stretch gave no number. */
  private latestFailed = false;

  /** `initial` is what the Mission had before: a Resume adds to it. */
  constructor(initial: MissionUsage = ZERO_MISSION_USAGE) {
    this.percent = { current: initial.current.percent, weekly: initial.weekly.percent };
    this.atLeast = { current: initial.current.atLeast, weekly: initial.weekly.atLeast };
    this.precision = initial.precision;
    this.unknown = initial.unknown;
    this.otherMissions = [...initial.otherMissions];
  }

  /** A stretch begins with this reading. */
  open(reading: AccountUsage, others: readonly string[]): void {
    this.earlier = null;
    this.measuring = true;
    this.latestFailed = false;
    this.noteOthers(others);
    if (reading.kind === 'windows') this.take(reading);
    else this.fail(reading);
  }

  /** A reading inside the stretch, or the settle reading after it. */
  add(reading: AccountUsage, others: readonly string[]): void {
    if (!this.measuring) return;
    this.noteOthers(others);
    if (reading.kind !== 'windows') {
      this.fail(reading);
      return;
    }
    const earlier = this.earlier;
    if (earlier === null) {
      // The stretch has no reading to measure from: what it did so far is lost.
      this.markAtLeast();
      this.take(reading);
      return;
    }
    for (const window of WINDOWS) {
      if (startedAgain(earlier[window], reading[window])) {
        this.percent[window] += Math.max(0, reading[window].percent);
        this.atLeast[window] = true;
      } else {
        this.percent[window] += Math.max(0, reading[window].percent - earlier[window].percent);
      }
    }
    this.take(reading);
  }

  /** The stretch ends with this reading; the meter still takes one settle reading. */
  close(reading: AccountUsage, others: readonly string[]): void {
    this.add(reading, others);
    this.noteUnmeasuredEnd();
  }

  /** Forgets the last reading: nothing more is added until the next `open`. */
  seal(): void {
    if (!this.measuring) return;
    this.noteUnmeasuredEnd();
    this.measuring = false;
    this.earlier = null;
  }

  get usage(): MissionUsage {
    return {
      current: { percent: roundToTenth(this.percent.current), atLeast: this.atLeast.current },
      weekly: { percent: roundToTenth(this.percent.weekly), atLeast: this.atLeast.weekly },
      precision: this.precision,
      ...(this.unknown !== undefined && { unknown: this.unknown }),
      otherMissions: [...this.otherMissions],
    };
  }

  /** A good reading becomes the one the next is measured from. */
  private take(reading: WindowsReading): void {
    this.earlier = reading;
    this.latestFailed = false;
    this.unknown = undefined;
    if (reading.precision === 'whole') this.precision = 'whole';
  }

  /** A reading without a number adds nothing and leaves its reason. */
  private fail(reading: Exclude<AccountUsage, { kind: 'windows' }>): void {
    this.latestFailed = true;
    this.unknown = reading.kind === 'no_windows' ? NO_USAGE_WINDOWS_REASON : reading.reason;
  }

  /** The end of a stretch whose latest reading failed: its tail was not measured. */
  private noteUnmeasuredEnd(): void {
    if (!this.latestFailed) return;
    this.markAtLeast();
    // Said once: a settle reading that fails too adds no second note.
    this.latestFailed = false;
  }

  private markAtLeast(): void {
    for (const window of WINDOWS) this.atLeast[window] = true;
  }

  private noteOthers(others: readonly string[]): void {
    for (const id of others) {
      if (!this.otherMissions.includes(id)) this.otherMissions.push(id);
    }
  }
}
