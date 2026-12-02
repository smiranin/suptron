import { CORE_SLOT_NAME } from '@suptron/runtime/browser';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@suptron/ui/components/tabs';
import { useState, type Dispatch } from 'react';
import type { MissionPageAction, ReadyMissionState } from '../../features/missions/model';
import { MissionLevelView } from '../../features/missions/panel/MissionLevelView';
import { TranscriptView } from '../../features/missions/panel/TranscriptView';

type CoreTab = 'mission' | 'transcript';

/**
 * The panel of the Core: the Mission as a whole (state, explanation, result and report, the
 * tables of Slots and Side Slots), and on its second tab the Core's own transcript.
 */
export function CorePanel({
  state,
  dispatch,
}: {
  state: ReadyMissionState;
  dispatch: Dispatch<MissionPageAction>;
}) {
  const [tab, setTab] = useState<CoreTab>('mission');
  return (
    <Tabs
      value={tab}
      onValueChange={(value) => setTab(value as CoreTab)}
      className="flex min-h-0 flex-1 flex-col gap-0"
      data-testid="core-panel"
    >
      <TabsList className="mx-4 mt-3 self-start">
        <TabsTrigger value="mission">Mission</TabsTrigger>
        <TabsTrigger value="transcript">Transcript</TabsTrigger>
      </TabsList>
      <TabsContent value="mission" className="min-h-0 flex-1 overflow-y-auto">
        <MissionLevelView state={state} />
      </TabsContent>
      <TabsContent value="transcript" className="flex min-h-0 flex-1 flex-col">
        <TranscriptView state={state} slot={CORE_SLOT_NAME} dispatch={dispatch} />
      </TabsContent>
    </Tabs>
  );
}
