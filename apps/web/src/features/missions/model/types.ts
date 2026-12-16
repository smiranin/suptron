import type {
  AccountUsage,
  ActivityPhase,
  AssemblyFile,
  ExecutionKey,
  MissionDetail,
  MissionSummary,
  PendingQuestion,
  SideSlotRecord,
  SlotRecord,
  TranscriptSection,
} from '@suptron/runtime/browser';
import type { LiveStatus } from '../live/LiveEvents';

export interface MissionsListState {
  missions: Record<string, MissionSummary>;
  connection: LiveStatus;
  /** False until the first `GET /api/missions` landed. */
  loaded: boolean;
  /** The latest reading of the account's Usage Windows; absent until the first one. */
  account?: AccountUsage;
}

export type PanelSelection =
  | { kind: 'slot'; name: string }
  | { kind: 'mission' }
  | { kind: 'sideSlot'; name: string }
  | { kind: 'subPilot'; slot: string; unit: string };
export type PanelTab = 'main' | 'question' | 'attention';

export interface PanelState {
  selection: PanelSelection;
  /** True: the selection tracks the current Slot. */
  follow: boolean;
  tab: PanelTab;
  /** Execution ids the Commander opened; the current execution is always open. */
  expanded: ReadonlySet<string>;
}

export type SlotVisualState = 'pending' | 'running' | 'done' | 'failed';

export interface LiveActivity {
  slot: string;
  phase: ActivityPhase;
  detail?: string;
  /** Date.now() when this phase began; repeated frames of the same phase keep it. */
  since: number;
}

export interface ReadyMissionState {
  status: 'ready';
  summary: MissionSummary;
  assembly: AssemblyFile;
  /** The ships the Units chose, by Unit name, as they were at start. */
  ships: MissionDetail['ships'];
  slots: Record<string, SlotRecord>;
  /** The Side Slots started so far, in Assembly order. */
  sideSlots: SideSlotRecord[];
  /** The question each asking Side Slot shows now; its `slot` is the Side Slot. */
  sideQuestions: PendingQuestion[];
  /** The Side Slots the Commander switched off for this Mission. */
  sideSlotsOff: string[];
  /** Assembly order, then `core`. */
  slotOrder: string[];
  sections: TranscriptSection[];
  current: ExecutionKey | null;
  /** What each Slot's last execution came to, from the events seen so far. */
  slotStatus: Record<string, SlotVisualState>;
  transcriptLost: boolean;
  /** True for a Stopped Mission the server can resume. */
  resumable: boolean;
  pendingQuestion?: MissionDetail['pendingQuestion'];
  attention?: MissionDetail['attention'];
  result?: MissionDetail['result'];
  /** Looping Slot → Date.now() of the last firing, for the chord animation. */
  loopFiredAt: Record<string, number>;
  /** The last sign of life of the current Slot; dropped by the next transcript entry. */
  activity?: LiveActivity;
  /** The last sign of life of the Core while a call of it runs; dropped when the call ends. */
  coreActivity?: LiveActivity;
  /** Date.now() of the last event of any kind (init counts), for the "no activity" warning. */
  lastEventAt: number;
  seq: number;
  connection: LiveStatus;
  panel: PanelState;
}

export type MissionPageState =
  | { status: 'loading'; connection: LiveStatus }
  | { status: 'absent'; connection: LiveStatus }
  | ReadyMissionState;

export type MissionPageAction =
  | { type: 'init'; detail: MissionDetail; now?: number }
  | { type: 'event'; event: import('@suptron/runtime/browser').MissionEvent; now?: number }
  | { type: 'absent' }
  | { type: 'connection'; status: LiveStatus }
  | { type: 'selectSlot'; name: string }
  | { type: 'selectMission' }
  | { type: 'selectSideSlot'; name: string }
  | { type: 'selectSubPilot'; slot: string; unit: string }
  | { type: 'backToCurrent' }
  | { type: 'setTab'; tab: PanelTab }
  | { type: 'toggleSection'; executionId: string };
