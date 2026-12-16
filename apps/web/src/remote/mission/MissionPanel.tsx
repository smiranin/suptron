import { Button } from '@suptron/ui/components/button';
import { useRouter } from '@tanstack/react-router';
import { ChevronLeft } from 'lucide-react';
import type { Dispatch } from 'react';
import type {
  MissionPageAction,
  PanelSelection,
  ReadyMissionState,
} from '../../features/missions/model';
import { SideSlotView } from '../../features/missions/panel/SideSlotView';
import { TranscriptView } from '../../features/missions/panel/TranscriptView';
import { useRemoteNavigate } from '../navigation';
import { AnswerForm } from './AnswerForm';
import { CorePanel } from './CorePanel';
import { ActionArea, SlotPanel } from './SlotPanel';

/** The name of what a panel shows, for its top bar. */
export function panelTitle(selection: PanelSelection): string {
  switch (selection.kind) {
    case 'mission':
      return 'Core';
    case 'slot':
      return selection.name;
    case 'subPilot':
      return `${selection.unit} · Sub-pilot of ${selection.slot}`;
    case 'sideSlot':
      return `${selection.name} · Side Slot`;
  }
}

/**
 * The top bar of a panel on a phone: what is shown and "back". Back is the history's own, so it
 * is the same as the system's gesture; a panel opened straight from an address has nothing to go
 * back to, so it closes to the Mission instead.
 */
function PanelBar({ missionId, selection }: { missionId: string; selection: PanelSelection }) {
  const router = useRouter();
  const navigate = useRemoteNavigate();
  const back = () => {
    if (router.history.canGoBack()) router.history.back();
    else void navigate({ to: '/missions/$missionId', params: { missionId }, replace: true });
  };
  return (
    <div className="border-border bg-background sticky top-0 z-10 flex items-center gap-2 border-b px-2 py-2">
      <Button type="button" variant="ghost" size="sm" onClick={back}>
        <ChevronLeft aria-hidden="true" /> Back
      </Button>
      <h2 className="m-0 min-w-0 flex-1 truncate text-sm font-semibold" data-testid="panel-title">
        {panelTitle(selection)}
      </h2>
    </div>
  );
}

/** Picks the panel for a selection; on a phone it carries the top bar with "back". */
export function MissionPanel({
  state,
  dispatch,
  selection,
  narrow,
}: {
  state: ReadyMissionState;
  dispatch: Dispatch<MissionPageAction>;
  selection: PanelSelection;
  narrow: boolean;
}) {
  return (
    <section
      aria-label={panelTitle(selection)}
      className="flex min-h-0 flex-1 flex-col"
      data-testid="mission-panel"
      data-panel={selection.kind}
    >
      {narrow && <PanelBar missionId={state.summary.id} selection={selection} />}
      {selection.kind === 'slot' ? (
        <SlotPanel state={state} name={selection.name} dispatch={dispatch} />
      ) : selection.kind === 'subPilot' ? (
        <TranscriptView
          state={state}
          slot={selection.slot}
          agent={selection.unit}
          dispatch={dispatch}
        />
      ) : selection.kind === 'sideSlot' ? (
        <SideSlotView
          state={state}
          name={selection.name}
          dispatch={dispatch}
          renderQuestion={(question) => (
            <ActionArea>
              <AnswerForm
                key={question.id}
                missionId={state.summary.id}
                questionId={question.id}
                questions={question.questions}
              />
            </ActionArea>
          )}
        />
      ) : (
        <CorePanel state={state} dispatch={dispatch} />
      )}
    </section>
  );
}
