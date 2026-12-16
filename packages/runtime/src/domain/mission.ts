import type { AssemblyFile } from '../config/schemas.js';
import type { UnitShip } from '../config/ships.js';
import type { CheckResult } from './check.js';
import type { Cost } from './cost.js';
import type { PullRequestRef } from './host.js';
import type { Question, TranscriptSection } from './transcript.js';
import type { MissionUsage } from './usage.js';
import type { WorkspaceSummary } from '../workspace/kinds.js';

export type MissionState =
  | 'running'
  | 'waiting_for_owner'
  /** The Engine refused a call by the usage limit; the Mission goes on by itself when it resets. */
  | 'waiting_for_usage'
  | 'needs_attention'
  | 'stopped'
  | 'completed';

export const ACTIVE_MISSION_STATES: readonly MissionState[] = [
  'running',
  'waiting_for_owner',
  'waiting_for_usage',
  'needs_attention',
];

export function isActiveState(state: MissionState): boolean {
  return ACTIVE_MISSION_STATES.includes(state);
}

export type NeedsAttentionCause =
  /** The Pilot handed over with Status `open` or `failed`, or without a Status line. */
  | 'handover_not_done'
  | 'attempt_limit'
  | 'loop_limit'
  | 'last_exit_condition_failed'
  | 'ci_timeout'
  | 'engine_error';

/**
 * A decision the Core took in the Commander's place at a point that would otherwise be a Needs
 * Attention: one more Attempt with the Core's note, or the result accepted with open points (the
 * `failedChecks`, and what the Pilot's Handover lists as open).
 */
export interface Resolution {
  cause: NeedsAttentionCause;
  decision: 'retry' | 'accept';
  reason: string;
  /** What the Pilot's next Attempt is told to do; `retry` only. */
  note?: string;
  failedChecks: CheckResult[];
}

/** The transcript line of a Resolution; the server's store and the web reducer both write it. */
export function resolutionNote(resolution: Resolution): string {
  const head =
    resolution.decision === 'accept'
      ? 'The Core accepted this Slot with open points'
      : 'The Core decided on one more Attempt';
  const note = resolution.note === undefined ? '' : `\n\nNote to the Pilot: ${resolution.note}`;
  return `${head}: ${resolution.reason}${note}`;
}

/** The Core's cost is recorded under this pseudo-Slot. */
export const CORE_SLOT_NAME = 'core';

/**
 * How the Commander hands over the Task: a file or folder on disk, or text typed at start. Text is
 * written to the Mission folder, so every Mission has a Task location on disk.
 */
export type MissionTask = { kind: 'path'; path: string } | { kind: 'text'; text: string };

/** Titles feed branch names and list rows, so they stay short. */
export const MISSION_TITLE_MAX_LENGTH = 80;

/**
 * The title of a Mission started without one: the Project and the Commander's local date
 * (`dojo-content-2026-11-12`). Two such Missions of one Project on one day share it; where the
 * title makes a branch name, the Commander gives a title.
 */
export function defaultMissionTitle(projectName: string, at: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${projectName}-${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

export interface MissionSummary {
  id: string;
  projectName: string;
  assemblyName: string;
  /** The Task folder or file: the given path, or the Mission folder for a text Task. */
  taskPath: string;
  /** The title given at start, or the Project name and the date; names what the Mission produces. */
  taskTitle: string;
  workItemId?: string;
  state: MissionState;
  currentSlot: string | null;
  /** Where the Mission works, read at start and refreshed after every Slot (FR-18). */
  workspace: WorkspaceSummary;
  startedAt: string;
  cost: Cost & { estimated: true };
  /** What the account's Usage Windows were filled by while the Mission worked; absent when never measured. */
  usage?: MissionUsage;
  pr?: PullRequestRef;
  note?: 'interrupted';
  /** When the usage limit resets; present only in Waiting for usage. */
  usageResetsAt?: string;
  /** The Side Slots whose question waits for the Commander's answer; absent when none. */
  sideSlotsAsking?: string[];
}

/** What the Pilot did with one Sub-pilot in the Slot's last Attempt; `returns` counts error-free ones. */
export interface SubPilotActivity {
  unit: string;
  calls: number;
  returns: number;
}

export interface SlotRecord {
  name: string;
  attempts: number;
  /** Rounds of this Slot's Loop since a later Slot's Loop last brought the Mission back before it. */
  loops: number;
  /**
   * How often the Slot was passed by in the round of a later Slot's Loop (its `skipWhenDone`);
   * `lastOutput` then describes the work as it was before those rounds. Absent when never.
   */
  skipped?: number;
  lastOutput?: string;
  cost: Cost;
  checkResults: CheckResult[];
  /** In the order taken; absent when the Core took none on this Slot. */
  resolutions?: Resolution[];
  /** The Sub-pilots of the last Attempt, in the Slot's order; absent when the Slot has none. */
  subPilots?: SubPilotActivity[];
}

/**
 * `waiting`: in its Slot's chain, its turn has not come; `interrupted`: by a Stop or a restart;
 * `skipped`: its turn came and it did not start, switched off or without an answer to a Slot
 * Question. A run that asks Slot Questions or waits for the Commander's answer is `running`.
 */
export type SideSlotStatus = 'waiting' | 'running' | 'done' | 'failed' | 'interrupted' | 'skipped';

/** How a run of a Side Slot ended. */
export type SideSlotEnding = Extract<SideSlotStatus, 'done' | 'failed' | 'interrupted' | 'skipped'>;

/**
 * A Side Slot that joined its Slot's chain at least once: where it stands, how often it ran, what
 * it cost, and as its note what its Pilot handed over or why it failed, was interrupted or was
 * skipped (absent while it waits or runs).
 */
export interface SideSlotRecord {
  name: string;
  parent: string;
  unit: string;
  status: SideSlotStatus;
  starts: number;
  note?: string;
  cost: Cost;
}

/** The transcript line of a Slot done again while its Side Slots from an earlier time still ran. */
export const SIDE_SLOTS_LEFT_OUT_NOTE =
  'The Side Slots of this Slot were not started again: those of an earlier time still run.';

const SIDE_SLOT_ENDINGS: Record<SideSlotEnding, string> = {
  done: 'The Side Slot is done.',
  failed: 'The Side Slot failed.',
  interrupted: 'The Side Slot was interrupted.',
  skipped: 'The Side Slot was skipped.',
};

/** The transcript line that ends a Side Slot's run; the server's store and the web reducer both write it. */
export function sideSlotEndedNote(status: SideSlotEnding, note?: string): string {
  const head = SIDE_SLOT_ENDINGS[status];
  return status === 'done' || note === undefined ? head : `${head} ${note}`;
}

/** The note of a Side Slot that was switched off when its turn came. */
export const SWITCHED_OFF_BY_COMMANDER = 'Switched off by the Commander';

/** The note of a Side Slot skipped because a Slot Question to `askedSlot` got no answer. */
export function noAnswerNote(askedSlot: string, reason: string): string {
  return `No answer from the Pilot of "${askedSlot}": ${reason}`;
}

/**
 * The part plain code adds to the Core's report: how each of `names` ended, for the Side Slots
 * that had not ended when the report was written. Empty when `names` is.
 */
export function sideSlotsAddendum(
  records: readonly SideSlotRecord[],
  names: readonly string[],
): string {
  const lines = names.flatMap((name) => {
    const record = records.find((r) => r.name === name);
    if (!record) return [];
    // A Pilot's Handover is the Core's to sum up; only the reason of another ending is listed.
    const note = record.status === 'done' ? undefined : record.note;
    const head = `- **${name}** (after "${record.parent}"): ${record.status}`;
    return [note === undefined ? head : `${head}. ${firstLine(note)}`];
  });
  return lines.length === 0 ? '' : `## Side Slots after the report\n\n${lines.join('\n')}`;
}

/** The first line of a note, enough for a list; a Handover that failed can be long. */
function firstLine(text: string): string {
  return text.trim().split('\n')[0]!.trim();
}

export interface PendingQuestion {
  id: string;
  slot: string;
  questions: Question[];
}

export interface MissionAttention {
  cause: NeedsAttentionCause;
  reason: string;
  slot: string;
  failedChecks: CheckResult[];
}

export interface MissionResult {
  report: string;
  pr: PullRequestRef | null;
  exitSlot: string;
}

/** Everything a freshly opened Mission page needs. */
export interface MissionDetail {
  summary: MissionSummary;
  /** The Assembly document at start, for drawing the clock. */
  assembly: AssemblyFile;
  /**
   * The ships the Units chose, by Unit name, as they were at start. A Unit left out flies the
   * ship of its name, as does every Unit of a Mission that kept nothing to resume from.
   */
  ships: Record<string, UnitShip>;
  /** Assembly order, then the `core` pseudo-Slot. */
  slots: SlotRecord[];
  /** The Side Slots started so far, in Assembly order. */
  sideSlots: SideSlotRecord[];
  /** The question each asking Side Slot shows now; its `slot` is the Side Slot. */
  sideQuestions: PendingQuestion[];
  /** The Side Slots the Commander switched off for this Mission, in Assembly order. */
  sideSlotsOff: string[];
  transcript: TranscriptSection[];
  /** True for Missions recovered from the ledger after a restart, resumed or not. */
  transcriptLost: boolean;
  /** True for a Stopped Mission that holds what a Resume needs. */
  resumable: boolean;
  pendingQuestion?: PendingQuestion;
  attention?: MissionAttention;
  result?: MissionResult;
  /** The last event applied to this detail. */
  seq: number;
}
