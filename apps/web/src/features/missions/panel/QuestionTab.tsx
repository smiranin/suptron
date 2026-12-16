import type { ReadyMissionState } from '../model/types';
import { QuestionForm } from './QuestionForm';

/** The question a Slot put to the Commander, in its own tab while the Mission waits for the answer. */
export function QuestionTab({ state }: { state: ReadyMissionState }) {
  const pending = state.pendingQuestion;
  if (!pending) return null;
  return (
    <QuestionForm
      key={pending.id}
      missionId={state.summary.id}
      pending={pending}
      testId="question-tab"
    />
  );
}
