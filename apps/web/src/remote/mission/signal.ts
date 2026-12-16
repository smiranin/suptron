import {
  CORE_SLOT_NAME,
  type NeedsAttentionCause,
  type PullRequestRef,
} from '@suptron/runtime/browser';
import type { ReadyMissionState } from '../../features/missions/model';

/** What stands under the header of a Mission: the one thing the Commander should know first. */
export type Signal =
  | { kind: 'question'; slot: string }
  | { kind: 'sideQuestion'; sideSlot: string }
  | { kind: 'attention'; slot: string; cause: NeedsAttentionCause }
  | { kind: 'stopped'; interrupted: boolean; resumable: boolean; slot: string | null }
  | { kind: 'usage'; resetsAt: string | null; slot: string | null }
  | { kind: 'completed'; pr: PullRequestRef | null };

/** The Slot the Mission stood at, from the summary or else from the last execution it saw. */
function lastSlot(state: ReadyMissionState): string | null {
  const slot = state.summary.currentSlot ?? state.current?.slot ?? null;
  return slot === CORE_SLOT_NAME ? null : slot;
}

/**
 * What stands under the header of a Mission; null while it simply runs. A Side Slot that waits
 * for the Commander's answer is told when the Mission has nothing stronger to tell: while it
 * runs or waits for usage.
 */
export function signalOf(state: ReadyMissionState): Signal | null {
  const own = missionSignal(state);
  const asking = state.sideQuestions[0];
  if (asking && (own === null || own.kind === 'usage')) {
    return { kind: 'sideQuestion', sideSlot: asking.slot };
  }
  return own;
}

/** The signal of the Mission's own state; null while it simply runs. */
function missionSignal(state: ReadyMissionState): Signal | null {
  const { summary } = state;
  switch (summary.state) {
    case 'waiting_for_owner':
      return state.pendingQuestion ? { kind: 'question', slot: state.pendingQuestion.slot } : null;
    case 'needs_attention':
      return state.attention
        ? { kind: 'attention', slot: state.attention.slot, cause: state.attention.cause }
        : null;
    case 'stopped':
      return {
        kind: 'stopped',
        interrupted: summary.note === 'interrupted',
        resumable: state.resumable,
        slot: lastSlot(state),
      };
    case 'waiting_for_usage':
      return { kind: 'usage', resetsAt: summary.usageResetsAt ?? null, slot: lastSlot(state) };
    case 'completed':
      return { kind: 'completed', pr: summary.pr ?? state.result?.pr ?? null };
    case 'running':
      return null;
  }
}
