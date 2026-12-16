/** One Usage Window as the account reports it. */
export interface UsageWindowReading {
  /** Percent of the window that is filled, 0 to 100 and more. */
  percent: number;
  /** When the window starts again, ISO; null when the account names no time. */
  resetsAt: string | null;
}

/** The state of the account at one moment, as the Engine Adapter read it. */
export type AccountUsage =
  | {
      kind: 'windows';
      current: UsageWindowReading;
      weekly: UsageWindowReading;
      /** 'whole' when only whole percent could be read. */
      precision: 'fine' | 'whole';
      /** The time the Engine counted the numbers at, else the time of the call; ISO. */
      readAt: string;
    }
  | { kind: 'no_windows'; readAt: string }
  | { kind: 'unknown'; reason: string; readAt: string };

/** What one Usage Window was filled by while a Mission worked. */
export interface WindowUsage {
  percent: number;
  /** True when a part could not be measured: the window started again, or a reading failed. */
  atLeast: boolean;
}

/** The Usage of a Mission. */
export interface MissionUsage {
  current: WindowUsage;
  weekly: WindowUsage;
  /** 'whole' once any reading that went into it was whole. */
  precision: 'fine' | 'whole';
  /** Why the latest reading gave no number; absent when it gave one. */
  unknown?: string;
  /** The ids of the other Missions that worked in any stretch of this one. */
  otherMissions: string[];
}

/** The Usage of a Mission nothing was measured for yet. */
export const ZERO_MISSION_USAGE: MissionUsage = Object.freeze({
  current: Object.freeze({ percent: 0, atLeast: false }),
  weekly: Object.freeze({ percent: 0, atLeast: false }),
  precision: 'fine',
  otherMissions: Object.freeze([]) as unknown as string[],
});

/** Why a Mission has no number when its account has no Usage Windows. */
export const NO_USAGE_WINDOWS_REASON = 'this account has no Usage Windows';
