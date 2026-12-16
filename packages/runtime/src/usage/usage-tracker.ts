import type { AccountUsage, MissionUsage } from '../domain/usage.js';
import type { MissionEvent } from '../events/mission-event.js';
import type { AccountUsageReader } from './account-reader.js';
import { MissionMeter } from './mission-meter.js';

/**
 * How long after a stretch the settle reading is taken: the account repeats one number for up
 * to 75 seconds, so the reading at the end of a stretch misses its last step.
 */
export const USAGE_SETTLE_MS = 90_000;

export interface UsageTrackerDeps {
  /** Reads the account; the tracker needs nothing else of the reader. */
  reader: Pick<AccountUsageReader, 'read'>;
  /** What the Mission had before this process measured it: from the ledger, for a Resume. */
  initialUsage: (missionId: string) => MissionUsage | undefined;
  /** Called with every new Usage of a Mission. */
  onUsage: (missionId: string, usage: MissionUsage) => void;
  /** How long after a stretch the settle reading is taken. Default USAGE_SETTLE_MS. */
  settleMs?: number;
}

/** What the tracker keeps per Mission. */
interface Tracked {
  meter: MissionMeter;
  /** The latest `mission.working` of the Mission. */
  working: boolean;
  /** The readings of the Mission are applied in the order they were asked for. */
  chain: Promise<void>;
  settle: ReturnType<typeof setTimeout> | null;
  /** The Usage last reported, as JSON; a reading that changes nothing is not reported. */
  reported: string;
}

/**
 * Measures the Usage of every Mission. It listens to the Mission events, reads the account when a
 * Mission starts or stops working and after each of its steps, and feeds the Mission's meter.
 * No reading is ever awaited by whoever hands it an event.
 */
export class UsageTracker {
  private readonly missions = new Map<string, Tracked>();

  constructor(private readonly deps: UsageTrackerDeps) {}

  /** Feed every Mission event here. */
  handle(event: MissionEvent): void {
    switch (event.type) {
      case 'mission.working': {
        const tracked = this.track(event.missionId);
        tracked.working = event.working;
        this.cancelSettle(tracked);
        if (event.working) {
          this.read(event.missionId, tracked, (meter, reading, others) =>
            meter.open(reading, others),
          );
        } else {
          this.read(event.missionId, tracked, (meter, reading, others) =>
            meter.close(reading, others),
          );
          this.scheduleSettle(event.missionId, tracked);
        }
        break;
      }
      case 'step.ended': {
        const tracked = this.missions.get(event.missionId);
        if (!tracked?.working) break;
        this.read(event.missionId, tracked, (meter, reading, others) => meter.add(reading, others));
        break;
      }
      case 'mission.dismissed': {
        const tracked = this.missions.get(event.missionId);
        if (!tracked) break;
        this.cancelSettle(tracked);
        this.missions.delete(event.missionId);
        break;
      }
      default:
        break;
    }
  }

  /** Drops every pending settle reading. */
  dispose(): void {
    for (const tracked of this.missions.values()) this.cancelSettle(tracked);
  }

  /** The Mission's entry, made on its first event with the Usage it had before. */
  private track(missionId: string): Tracked {
    let tracked = this.missions.get(missionId);
    if (!tracked) {
      const initial = this.deps.initialUsage(missionId);
      tracked = {
        meter: new MissionMeter(initial),
        working: false,
        chain: Promise.resolve(),
        settle: null,
        // A Mission never measured before reports its first reading, whatever it holds.
        reported: initial ? JSON.stringify(initial) : '',
      };
      this.missions.set(missionId, tracked);
    }
    return tracked;
  }

  /**
   * Asks for a reading now and applies it after every reading the Mission asked for before.
   * Never rejects and is never awaited.
   */
  private read(
    missionId: string,
    tracked: Tracked,
    apply: (meter: MissionMeter, reading: AccountUsage, others: readonly string[]) => void,
  ): void {
    const reading = this.deps.reader.read();
    tracked.chain = tracked.chain
      .then(async () => {
        const usage = await reading;
        // A Mission dismissed meanwhile has no meter any more.
        if (this.missions.get(missionId) !== tracked) return;
        apply(tracked.meter, usage, this.othersWorking(missionId));
        this.report(missionId, tracked);
      })
      .catch((error: unknown) => {
        console.error('[suptron] a usage reading could not be applied', error);
      });
  }

  /** The other Missions that work at this moment. */
  private othersWorking(missionId: string): string[] {
    return [...this.missions.entries()]
      .filter(([id, tracked]) => id !== missionId && tracked.working)
      .map(([id]) => id);
  }

  /** Hands the Mission's Usage on when it differs from the last one handed on. */
  private report(missionId: string, tracked: Tracked): void {
    const usage = tracked.meter.usage;
    const serialized = JSON.stringify(usage);
    if (serialized === tracked.reported) return;
    tracked.reported = serialized;
    this.deps.onUsage(missionId, usage);
  }

  /** One reading some time after the stretch: it holds what the closing reading was too early for. */
  private scheduleSettle(missionId: string, tracked: Tracked): void {
    const timer = setTimeout(() => {
      tracked.settle = null;
      this.read(missionId, tracked, (meter, reading, others) => {
        meter.add(reading, others);
        meter.seal();
      });
    }, this.deps.settleMs ?? USAGE_SETTLE_MS);
    // The timer never keeps the process alive.
    timer.unref();
    tracked.settle = timer;
  }

  private cancelSettle(tracked: Tracked): void {
    if (tracked.settle === null) return;
    clearTimeout(tracked.settle);
    tracked.settle = null;
  }
}
