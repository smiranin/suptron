import type { MissionSummary } from '@suptron/runtime/browser';
import { Button } from '@suptron/ui/components/button';
import { ChevronRight, Plus, Rocket } from 'lucide-react';
import { AccountUsageStrip } from '../../components/account-usage-strip';
import { EmptyState } from '../../components/page';
import { RelativeTime } from '../../components/relative-time';
import { StateBadge } from '../../components/state-badge';
import { UsageLabel } from '../../components/usage-label';
import { useMissionGroups, usePageTitle } from '../../features/missions/MissionsProvider';
import { taskName } from '../../features/missions/model';
import { RemoteLink } from '../navigation';

/** True while a Mission is not over: then its row names the Slot it stands at. */
function underWay(mission: MissionSummary): boolean {
  return mission.state !== 'completed' && mission.state !== 'stopped';
}

/** One Mission as a link to its screen: title, state, where it stands, Usage and start. */
function MissionRow({ mission }: { mission: MissionSummary }) {
  return (
    <li data-testid="mission-row" data-mission={mission.id}>
      <RemoteLink
        to="/missions/$missionId"
        params={{ missionId: mission.id }}
        className="border-border bg-card hover:bg-muted/60 flex min-w-0 items-center gap-3 rounded-xl border px-4 py-3 no-underline"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-foreground min-w-0 font-semibold break-words">
              {taskName(mission)}
            </span>
            <StateBadge
              state={mission.state}
              note={mission.note}
              sideSlotAsking={mission.sideSlotsAsking !== undefined}
            />
          </span>
          <span className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span className="break-all" data-testid="mission-origin">
              {mission.projectName} / {mission.assemblyName}
            </span>
            {underWay(mission) && mission.currentSlot && (
              <span data-testid="current-slot">Slot: {mission.currentSlot}</span>
            )}
            <UsageLabel usage={mission.usage} />
            <RelativeTime iso={mission.startedAt} />
          </span>
        </span>
        <ChevronRight aria-hidden="true" className="text-muted-foreground size-4 shrink-0" />
      </RemoteLink>
    </li>
  );
}

/** A titled group of rows; nothing when the group is empty. */
function MissionGroup({ title, missions }: { title: string; missions: MissionSummary[] }) {
  if (missions.length === 0) return null;
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h2 className="text-muted-foreground m-0 text-xs font-bold tracking-[0.15em] uppercase">
        {title}
      </h2>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {missions.map((m) => (
          <MissionRow key={m.id} mission={m} />
        ))}
      </ul>
    </section>
  );
}

/** Screen 1: every Mission that was not dismissed, those that wait for the Commander first. */
export function MissionsScreen() {
  usePageTitle('Missions');
  const groups = useMissionGroups();
  const total = groups.needsYou.length + groups.running.length + groups.finished.length;
  const startButton = (
    <Button asChild>
      <RemoteLink to="/start">
        <Plus aria-hidden="true" /> Start a Mission
      </RemoteLink>
    </Button>
  );
  return (
    <main className="flex flex-col gap-6 px-4 pt-6 pb-10" data-testid="missions-screen">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="m-0 text-2xl font-bold tracking-[-0.03em]">Missions</h1>
        {total > 0 && startButton}
      </header>
      <AccountUsageStrip />
      {total === 0 ? (
        <EmptyState
          icon={Rocket}
          title="No Missions"
          description="Nothing runs on the Base right now."
          action={startButton}
        />
      ) : (
        <div className="flex flex-col gap-6">
          <MissionGroup title="Needs you" missions={groups.needsYou} />
          <MissionGroup title="Running" missions={groups.running} />
          <MissionGroup title="Finished" missions={groups.finished} />
        </div>
      )}
    </main>
  );
}
