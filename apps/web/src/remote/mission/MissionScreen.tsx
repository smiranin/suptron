import { Button } from '@suptron/ui/components/button';
import { Skeleton } from '@suptron/ui/components/skeleton';
import { Rocket } from 'lucide-react';
import { useMemo } from 'react';
import { StatePanel } from '../../components/page';
import { useLiveMission } from '../../features/missions/live';
import { usePageTitle } from '../../features/missions/MissionsProvider';
import { missionTitle, type PanelSelection } from '../../features/missions/model';
import { elementKey, missionPicture, type MissionPicture } from '../../features/missions/picture';
import { RemoteLink } from '../navigation';
import { panelOf, type PanelSearch } from '../panel-address';
import { useNarrowScreen } from '../use-narrow-screen';
import { AssemblyList } from './AssemblyList';
import { MissionHeader } from './MissionHeader';
import { MissionPanel } from './MissionPanel';
import { SignalCard } from './SignalCard';
import { signalOf } from './signal';

/** The panel a wide screen shows while the address names none: the current Slot, else the Core. */
function followedPanel(picture: MissionPicture): PanelSelection {
  return picture.slots.find((s) => s.current)?.ref ?? picture.core.ref;
}

/** A Mission the Base no longer knows: dismissed elsewhere or lost in a restart. */
function MissionGone() {
  return (
    <StatePanel
      icon={Rocket}
      label="Mission"
      title="This Mission is gone"
      description="It was dismissed, or the Base restarted and no longer knows it."
      action={
        <Button asChild>
          <RemoteLink to="/">Back to Missions</RemoteLink>
        </Button>
      }
    />
  );
}

/** What stands in place of the Mission until it has loaded. */
function MissionLoading() {
  return (
    <div className="flex flex-col gap-3 p-4" aria-busy="true" data-testid="mission-loading">
      <Skeleton className="h-6 w-2/3" />
      <Skeleton className="h-4 w-1/3" />
      <Skeleton className="h-12 w-full" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}

/**
 * Screen 2: one Mission, live. A phone shows either the list or the panel the address names; a
 * wide screen shows the list on the left and on the right that panel, or the panel of the current
 * Slot while the address names none. Nothing is typed on the list side.
 */
export function MissionScreen({ missionId, search }: { missionId: string; search: PanelSearch }) {
  const [state, dispatch] = useLiveMission(missionId);
  const narrow = useNarrowScreen();
  const ready = state.status === 'ready' ? state : null;
  usePageTitle(ready ? missionTitle(ready.summary) : null);
  const picture = useMemo(() => (ready ? missionPicture(ready) : null), [ready]);

  if (state.status === 'loading') return <MissionLoading />;
  if (state.status === 'absent' || !ready || !picture) return <MissionGone />;

  const addressed = panelOf(search, ready.assembly);
  const shown = addressed ?? (narrow ? null : followedPanel(picture));
  const listHidden = narrow && shown !== null;

  return (
    <div
      className="flex min-h-0 flex-1 md:grid md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]"
      data-testid="mission-screen"
    >
      {!listHidden && (
        <main className="flex min-w-0 flex-1 flex-col gap-4 px-4 pt-4 pb-10">
          <MissionHeader state={ready} picture={picture} />
          <SignalCard missionId={missionId} signal={signalOf(ready)} />
          <AssemblyList state={ready} picture={picture} selection={shown} />
        </main>
      )}
      {shown && (
        <div className="border-border flex h-dvh min-w-0 flex-1 flex-col md:sticky md:top-0 md:border-l">
          <MissionPanel
            key={elementKey(shown)}
            state={ready}
            dispatch={dispatch}
            selection={shown}
            narrow={narrow}
          />
        </div>
      )}
    </div>
  );
}
