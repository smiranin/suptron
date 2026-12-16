import {
  executionId,
  isActiveState,
  missionShares,
  type ExecutionKey,
  type MissionState,
  type MissionSummary,
  type MissionUsage,
  type NeedsAttentionCause,
  type TranscriptSection,
  type UsageWindowReading,
  type WindowUsage,
} from '@suptron/runtime/browser';
import type { MissionsListState, ReadyMissionState } from './types';

export const CAUSE_LABELS: Record<NeedsAttentionCause, string> = {
  handover_not_done: 'Handover not done',
  attempt_limit: 'Attempt limit reached',
  loop_limit: 'Loop limit reached',
  last_exit_condition_failed: 'Last Exit Condition failed',
  ci_timeout: 'CI timed out',
  engine_error: 'Engine error',
};

/** The Mission waits for the Commander: for an answer of a Slot or a Side Slot, or in Needs Attention. */
export function needsYou(summary: Pick<MissionSummary, 'state' | 'sideSlotsAsking'>): boolean {
  return (
    summary.state === 'waiting_for_owner' ||
    summary.state === 'needs_attention' ||
    (summary.sideSlotsAsking ?? []).length > 0
  );
}

/** At work, or going on by itself when the usage limit resets: nothing for the Commander to do. */
export function inProgress(state: MissionState): boolean {
  return state === 'running' || state === 'waiting_for_usage';
}

/** A Slot is under way: the Mission runs, waits for an answer or waits for usage. */
export function slotUnderWay(state: MissionState): boolean {
  return inProgress(state) || state === 'waiting_for_owner';
}

/** "15:00", or "Mon 15:00" when the moment is not today: when a usage limit resets. */
export function formatResetTime(iso: string, now: Date = new Date()): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (at.toDateString() === now.toDateString()) return time;
  return `${at.toLocaleDateString([], { weekday: 'short' })} ${time}`;
}

export interface MissionGroups {
  needsYou: MissionSummary[];
  running: MissionSummary[];
  finished: MissionSummary[];
}

function newestFirst(a: MissionSummary, b: MissionSummary): number {
  return b.startedAt.localeCompare(a.startedAt);
}

export function groupMissions(state: MissionsListState): MissionGroups {
  const all = Object.values(state.missions).sort(newestFirst);
  return {
    needsYou: all.filter((m) => needsYou(m)),
    // A running Mission whose Side Slot asks is listed under "Needs you" only.
    running: all.filter((m) => inProgress(m.state) && !needsYou(m)),
    finished: all.filter((m) => !isActiveState(m.state)),
  };
}

export function needsYouCount(state: MissionsListState): number {
  return Object.values(state.missions).filter((m) => needsYou(m)).length;
}

/** The Task title, plus the Work Item ID when given. */
export function taskName(summary: Pick<MissionSummary, 'taskTitle' | 'workItemId'>): string {
  return summary.workItemId ? `${summary.taskTitle} (${summary.workItemId})` : summary.taskTitle;
}

export function missionTitle(
  summary: Pick<MissionSummary, 'assemblyName' | 'taskTitle' | 'workItemId'>,
): string {
  return `${summary.assemblyName} · ${taskName(summary)}`;
}

export function sectionsOf(state: ReadyMissionState, slot: string): TranscriptSection[] {
  return state.sections.filter((s) => s.execution.slot === slot);
}

export function currentExecution(state: ReadyMissionState): ExecutionKey | null {
  return state.current;
}

export function isCurrentSection(state: ReadyMissionState, section: TranscriptSection): boolean {
  return state.current !== null && executionId(state.current) === executionId(section.execution);
}

/**
 * The Share of every Slot, Side Slot and of the Core of the Mission, in percent, by name; they
 * add up to 100. Empty when nothing of the Mission has a recorded price.
 */
export function sharesOf(state: ReadyMissionState): Record<string, number> {
  return missionShares(Object.values(state.slots), state.sideSlots);
}

/** A percent as a page shows it: one decimal, or a whole number marked as approximate. */
function percentText(percent: number, precision: 'fine' | 'whole'): string {
  return precision === 'whole' ? `~${Math.round(percent)}%` : `${percent.toFixed(1)}%`;
}

/** One window of a Mission's Usage: "current +9.6%", "weekly ≥ ~+5%". */
function windowUsageText(name: string, window: WindowUsage, precision: 'fine' | 'whole'): string {
  const atLeast = window.atLeast ? '≥ ' : '';
  const approximate = precision === 'whole' ? '~' : '';
  const percent = precision === 'whole' ? Math.round(window.percent) : window.percent.toFixed(1);
  return `${name} ${atLeast}${approximate}+${percent}%`;
}

/** True when the latest reading failed and no reading ever gave the Mission a number. */
function nothingMeasured(usage: MissionUsage): boolean {
  return usage.unknown !== undefined && usage.current.percent === 0 && usage.weekly.percent === 0;
}

/** The text of a Mission's Usage. `usage` is absent for a Mission that was never measured. */
export function usageText(usage: MissionUsage | undefined): string {
  if (!usage) return 'not recorded';
  if (nothingMeasured(usage)) return `unknown: ${usage.unknown}`;
  return [
    windowUsageText('current', usage.current, usage.precision),
    windowUsageText('weekly', usage.weekly, usage.precision),
  ].join(' · ');
}

/** What the Commander should know when reading "approximate" numbers. */
export const APPROXIMATE_NOTE = 'Approximate: only whole percent could be read.';

/**
 * The notes that belong to a Mission's Usage, one line each: what the numbers hold, how many
 * other Missions worked beside it, and what could not be measured. Empty when never measured.
 */
export function usageNotes(usage: MissionUsage | undefined): string[] {
  if (!usage) return [];
  const notes: string[] = [];
  if (!nothingMeasured(usage)) {
    notes.push('Holds everything the account did while this Mission worked.');
  }
  const others = usage.otherMissions.length;
  if (others === 1) notes.push('1 other Mission worked at the same time.');
  if (others > 1) notes.push(`${others} other Missions worked at the same time.`);
  if (usage.current.atLeast || usage.weekly.atLeast) {
    notes.push('At least: a part could not be measured.');
  }
  if (usage.precision === 'whole') notes.push(APPROXIMATE_NOTE);
  if (usage.unknown !== undefined) notes.push(`Latest reading failed: ${usage.unknown}.`);
  return notes;
}

/** The text of one window of the account's state: "30.1% · resets 22:10". */
export function accountWindowText(
  window: UsageWindowReading,
  precision: 'fine' | 'whole',
  now: Date,
): string {
  const percent = percentText(window.percent, precision);
  return window.resetsAt === null
    ? percent
    : `${percent} · resets ${formatResetTime(window.resetsAt, now)}`;
}

/** Two minutes without any event: the Commander should know the Pilot may be stuck. */
export const SILENCE_AFTER_MS = 120_000;

export interface LiveRow {
  text: string;
  /** True when nothing arrived for `SILENCE_AFTER_MS`: the row warns instead of reassuring. */
  stale: boolean;
}

function seconds(ms: number): string {
  return `${Math.max(0, Math.floor(ms / 1000))} s`;
}

/**
 * The live row under the current Slot's transcript while the Mission runs: what the Pilot is
 * doing and for how long, or a warning when nothing has arrived for two minutes. Null when the
 * Mission is not running (waiting for the Commander, Needs Attention, finished).
 */
export function liveRow(state: ReadyMissionState, now: number): LiveRow | null {
  if (state.summary.state !== 'running') return null;
  const silence = now - state.lastEventAt;
  if (silence >= SILENCE_AFTER_MS) {
    return { text: `No activity for ${Math.floor(silence / 60_000)} min`, stale: true };
  }
  const activity = state.activity;
  if (activity === undefined) return { text: `Working… ${seconds(silence)}`, stale: false };
  const elapsed = seconds(now - activity.since);
  switch (activity.phase) {
    case 'thinking':
      return { text: `Thinking… ${elapsed}`, stale: false };
    case 'writing':
      return { text: `Writing… ${elapsed}`, stale: false };
    case 'tool':
      return {
        text: activity.detail
          ? `Running ${activity.detail}… ${elapsed}`
          : `Running a tool… ${elapsed}`,
        stale: false,
      };
  }
}
