import { Button } from '@suptron/ui/components/button';
import { Skeleton } from '@suptron/ui/components/skeleton';
import { Outlet } from '@tanstack/react-router';
import { WifiOff } from 'lucide-react';
import { StatePanel } from '../components/page';
import { useMissionsState } from '../features/missions/MissionsProvider';
import { RemoteLink } from './navigation';

/**
 * The root layout of the Remote and the one place that decides "the Base cannot be reached": while
 * the connection of the Missions list is closed only that message is shown, and the screens are not
 * mounted, so nothing from before is drawn. They mount again and load afresh once it opens.
 */
export function RemoteShell() {
  const { connection, loaded } = useMissionsState();
  return (
    <div
      className="bg-background text-foreground mx-auto flex min-h-dvh w-full max-w-[1320px] flex-col pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]"
      data-testid="remote-shell"
    >
      {connection === 'closed' ? (
        <StatePanel
          icon={WifiOff}
          title="The Base cannot be reached"
          description="Trying again…"
          role="status"
          data-testid="base-unreachable"
        />
      ) : !loaded ? (
        <RemoteLoading />
      ) : (
        <Outlet />
      )}
    </div>
  );
}

/** What stands in place of a screen until the first list of Missions has arrived. */
export function RemoteLoading() {
  return (
    <div className="flex flex-col gap-3 p-4" aria-busy="true" data-testid="remote-loading">
      <Skeleton className="h-8 w-1/2" />
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-16 w-full" />
    </div>
  );
}

/** An address the Remote does not know, the editors of the full view included. */
export function RemoteNotFound() {
  return (
    <StatePanel
      label="404"
      title="This page isn’t here"
      description="The Remote shows the Missions of the Base and nothing else."
      action={
        <Button asChild>
          <RemoteLink to="/">Go to the Missions</RemoteLink>
        </Button>
      }
    />
  );
}
