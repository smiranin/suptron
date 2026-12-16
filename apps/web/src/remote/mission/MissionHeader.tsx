import { Button } from '@suptron/ui/components/button';
import { Popover, PopoverContent, PopoverTrigger } from '@suptron/ui/components/popover';
import { toast } from '@suptron/ui/components/sonner';
import { ChevronLeft, CircleStop, Ellipsis, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { missionsApi } from '../../api/missions';
import { ConfirmDialog } from '../../components/confirm-dialog';
import { StateBadge } from '../../components/state-badge';
import { UsageLabel } from '../../components/usage-label';
import { taskName, type ReadyMissionState } from '../../features/missions/model';
import type { MissionPicture } from '../../features/missions/picture';
import { RemoteLink, useRemoteNavigate } from '../navigation';

/** "Slot 3 of 5" from the piece marked current, or "5 Slots" when no Slot is current. */
export function positionOf(picture: MissionPicture): string {
  const total = picture.slots.length;
  const current = picture.slots.find((s) => s.current);
  if (current) return `Slot ${current.index + 1} of ${total}`;
  return total === 1 ? '1 Slot' : `${total} Slots`;
}

/** The message of a refused or failed request. */
function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The top of the Mission screen: title, state, position, Usage so far, and a menu holding Stop
 * (while the Mission is not over, after a confirmation) and Dismiss (when it is over). The menu
 * keeps both out of the way of a scrolling thumb.
 */
export function MissionHeader({
  state,
  picture,
}: {
  state: ReadyMissionState;
  picture: MissionPicture;
}) {
  const navigate = useRemoteNavigate();
  const { summary } = state;
  const over = summary.state === 'completed' || summary.state === 'stopped';
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);

  const stop = () => {
    setConfirmStop(false);
    missionsApi
      .stop(summary.id)
      .catch((error: unknown) => toast.error(`Could not stop: ${reasonOf(error)}`));
  };
  const dismiss = () => {
    setMenuOpen(false);
    missionsApi
      .dismiss(summary.id)
      .then(() => navigate({ to: '/' }))
      .catch((error: unknown) => toast.error(`Could not dismiss: ${reasonOf(error)}`));
  };

  return (
    <header className="flex flex-col gap-1" data-testid="mission-header">
      <div className="flex items-center justify-between gap-2">
        <RemoteLink
          to="/"
          className="text-muted-foreground -ml-1 inline-flex items-center gap-0.5 text-sm no-underline"
        >
          <ChevronLeft aria-hidden="true" className="size-4" /> Missions
        </RemoteLink>
        <Popover open={menuOpen} onOpenChange={setMenuOpen}>
          <PopoverTrigger asChild>
            <Button type="button" variant="ghost" size="icon" aria-label="Mission actions">
              <Ellipsis aria-hidden="true" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="flex w-48 flex-col gap-1 p-1">
            {over ? (
              <Button type="button" variant="ghost" className="justify-start" onClick={dismiss}>
                <Trash2 aria-hidden="true" /> Dismiss
              </Button>
            ) : (
              <Button
                type="button"
                variant="ghost"
                className="text-destructive justify-start"
                onClick={() => {
                  setMenuOpen(false);
                  setConfirmStop(true);
                }}
              >
                <CircleStop aria-hidden="true" /> Stop
              </Button>
            )}
          </PopoverContent>
        </Popover>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <h1 className="m-0 min-w-0 text-xl font-bold tracking-[-0.03em] break-words">
          {taskName(summary)}
        </h1>
        <StateBadge
          state={summary.state}
          note={summary.note}
          sideSlotAsking={summary.sideSlotsAsking !== undefined}
        />
      </div>
      <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className="break-all">
          {summary.projectName} / {summary.assemblyName}
        </span>
        <span data-testid="mission-position">{positionOf(picture)}</span>
        <UsageLabel usage={summary.usage} />
      </div>
      <ConfirmDialog
        open={confirmStop}
        title="Stop this Mission?"
        description="The current Slot is interrupted at once. The branch, the Checkout and the Pull Request stay as they are, and a Stopped Mission can be resumed later."
        confirmLabel="Stop Mission"
        destructive
        onConfirm={stop}
        onCancel={() => setConfirmStop(false)}
      />
    </header>
  );
}
