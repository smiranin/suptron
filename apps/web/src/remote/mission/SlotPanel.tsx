import type { Dispatch, ReactNode } from 'react';
import type { MissionPageAction, ReadyMissionState } from '../../features/missions/model';
import { TranscriptView } from '../../features/missions/panel/TranscriptView';
import { AnswerForm } from './AnswerForm';
import { AttentionSummary } from './AttentionSummary';
import { RetryForm } from './RetryForm';

/**
 * The area under the transcript where the Commander acts. It is part of the panel's flow, not
 * an overlay, so it stays reachable above the phone's keyboard and never hides the transcript.
 */
export function ActionArea({ children }: { children: ReactNode }) {
  return (
    <div
      className="border-border bg-background flex max-h-[60dvh] shrink-0 flex-col gap-4 overflow-y-auto border-t p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
      data-testid="panel-actions"
    >
      {children}
    </div>
  );
}

/**
 * The panel of a Slot reads like a conversation: its transcript, following its end, and at the
 * bottom the answer when this Slot asked the Commander, or the cause and Retry when the Mission
 * stopped here in Needs Attention. In any other Slot or state there is nothing to write.
 */
export function SlotPanel({
  state,
  name,
  dispatch,
}: {
  state: ReadyMissionState;
  name: string;
  dispatch: Dispatch<MissionPageAction>;
}) {
  const missionId = state.summary.id;
  const question =
    state.summary.state === 'waiting_for_owner' && state.pendingQuestion?.slot === name
      ? state.pendingQuestion
      : null;
  const attention =
    state.summary.state === 'needs_attention' && state.attention?.slot === name
      ? state.attention
      : null;
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="slot-panel" data-slot={name}>
      <TranscriptView state={state} slot={name} dispatch={dispatch} />
      {question && (
        <ActionArea>
          <AnswerForm
            key={question.id}
            missionId={missionId}
            questionId={question.id}
            questions={question.questions}
          />
        </ActionArea>
      )}
      {attention && (
        <ActionArea>
          <AttentionSummary attention={attention} />
          <RetryForm missionId={missionId} />
        </ActionArea>
      )}
    </div>
  );
}
