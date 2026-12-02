import {
  CORE_SLOT_NAME,
  type NeedsAttentionCause,
  type PullRequestRef,
} from '@suptron/runtime/browser';
import type { ReadyMissionState } from '../../features/missions/model';

/** What stands under the header of a Mission: the one thing the Commander should know first. */
export type Signal =
  | { kind: 'question'; slot: string }
  | { kind: 'attention'; slot: string; cause: NeedsAttentionCause }
  | { kind: 'stopped'; interrupted: boolean; resumable: boolean; slot: string | null }
  | { kind: 'usage'; resetsAt: string | null; slot: string | null }
  | { kind: 'completed'; pr: PullRequestRef | null };

/** The Slot the Mission stood at, from the summary or else from the last execution it saw. */
function lastSlot(state: ReadyMissionState): string | null {
  const slot = state.summary.currentSlot ?? state.current?.slot ?? null;
  return slot === CORE_SLOT_NAME ? null : slot;
}

/** What stands under the header of a Mission; null while it simply runs. */
export function signalOf(state: ReadyMissionState): Signal | null {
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
