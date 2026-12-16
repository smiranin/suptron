import {
  isActiveState,
  sideSlotName,
  type PendingQuestion,
  type SideSlotStatus,
} from '@suptron/runtime/browser';
import { Button } from '@suptron/ui/components/button';
import { toast } from '@suptron/ui/components/sonner';
import { Switch } from '@suptron/ui/components/switch';
import { Play, Square } from 'lucide-react';
import { useState, type Dispatch, type ReactNode } from 'react';
import { WorkspaceBusyError, missionsApi } from '../../../api/missions';
import { ShareLabel } from '../../../components/share-label';
import { Markdown } from '../../../components/markdown';
import { sharesOf } from '../model/selectors';
import type { MissionPageAction, ReadyMissionState } from '../model/types';
import { QuestionForm } from './QuestionForm';
import { TranscriptView } from './TranscriptView';

const STATUS_LABELS: Record<SideSlotStatus, string> = {
  waiting: 'Waiting',
  running: 'Running',
  done: 'Done',
  failed: 'Failed',
  interrupted: 'Interrupted',
  skipped: 'Skipped',
};

/** The statuses from which a Side Slot can be run once more. */
const RUNNABLE_AGAIN: ReadonlySet<SideSlotStatus> = new Set(['failed', 'interrupted', 'skipped']);

type SideSlotAction = 'stop' | 'run' | 'switch on' | 'switch off';

/**
 * True while the server holds a Runner for the Mission, which keeps the switches of its Side
 * Slots: a Mission recovered after a restart has none until it is resumed.
 */
function hasRunner(state: ReadyMissionState): boolean {
  return !state.transcriptLost || isActiveState(state.summary.state);
}

/** The answer form under the transcript of a Side Slot that asks, on the Mission page. */
function SideQuestionArea({
  missionId,
  question,
}: {
  missionId: string;
  question: PendingQuestion;
}) {
  return (
    <div className="border-border max-h-[60%] shrink-0 overflow-y-auto border-t">
      <QuestionForm
        key={question.id}
        missionId={missionId}
        pending={question}
        testId="side-slot-question"
      />
    </div>
  );
}

/**
 * One Side Slot: its status, Slot, cost and note, Stop or Run again, the switch that keeps it from
 * its next turn in this Mission, its transcript and, while it asks, the answer form.
 * `renderQuestion` lets a screen of its own place the answer form; the Mission page's is the default.
 */
export function SideSlotView({
  state,
  name,
  dispatch,
  renderQuestion,
}: {
  state: ReadyMissionState;
  name: string;
  dispatch: Dispatch<MissionPageAction>;
  renderQuestion?: (question: PendingQuestion) => ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const record = state.sideSlots.find((s) => s.name === name);
  const parent =
    record?.parent ??
    state.assembly.slots.find((s) => (s.sideSlots ?? []).some((x) => sideSlotName(x) === name))
      ?.name;
  const missionId = state.summary.id;
  const question = state.sideQuestions.find((q) => q.slot === name);
  const on = !state.sideSlotsOff.includes(name);
  const act = async (action: SideSlotAction) => {
    setBusy(true);
    try {
      if (action === 'stop') await missionsApi.stopSideSlot(missionId, name);
      else if (action === 'run') await missionsApi.runSideSlot(missionId, name);
      else await missionsApi.switchSideSlot(missionId, name, action === 'switch on');
    } catch (error) {
      const message =
        error instanceof WorkspaceBusyError
          ? 'The Workspace is busy with another Mission'
          : error instanceof Error
            ? error.message
            : String(error);
      toast.error(`Could not ${action} ${name}: ${message}`);
    } finally {
      setBusy(false);
    }
  };
  const runnable =
    record !== undefined && RUNNABLE_AGAIN.has(record.status) && state.summary.state !== 'stopped';
  const switchable = hasRunner(state) && record?.status !== 'running';
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="side-slot-view">
      <div className="border-border flex flex-col gap-2 border-b p-3 text-sm">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span>
            Side Slot of <span className="font-semibold">{parent}</span>
          </span>
          <span data-testid="side-slot-status">
            {record ? STATUS_LABELS[record.status] : 'Not started'}
          </span>
          <ShareLabel share={sharesOf(state)[name]} />
          {record?.status === 'running' && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void act('stop')}
            >
              <Square aria-hidden="true" /> Stop
            </Button>
          )}
          {runnable && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void act('run')}
            >
              <Play aria-hidden="true" /> Run again
            </Button>
          )}
          {switchable && (
            <label className="flex items-center gap-2">
              <Switch
                checked={on}
                disabled={busy}
                aria-label={`Run ${name} in this Mission`}
                onCheckedChange={(next) => void act(next ? 'switch on' : 'switch off')}
              />
              {on ? 'On' : 'Off for this Mission'}
            </label>
          )}
        </div>
        {record?.note && (
          <div
            className="bg-muted max-h-48 overflow-y-auto rounded-md p-2 text-xs"
            data-testid="side-slot-note"
          >
            <Markdown text={record.note} />
          </div>
        )}
      </div>
      <TranscriptView state={state} slot={name} dispatch={dispatch} />
      {question &&
        (renderQuestion ? (
          renderQuestion(question)
        ) : (
          <SideQuestionArea missionId={missionId} question={question} />
        ))}
    </div>
  );
}
