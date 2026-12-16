import { Tooltip, TooltipContent, TooltipTrigger } from '@suptron/ui/components/tooltip';
import { cn } from '@suptron/ui/lib/utils';
import { NO_USAGE_WINDOWS_REASON } from '@suptron/runtime/browser';
import { useAccountUsage } from '../features/missions/MissionsProvider';
import { APPROXIMATE_NOTE, accountWindowText } from '../features/missions/model/selectors';
import { RelativeTime } from './relative-time';

/**
 * The state of the account: how full both Usage Windows are, when each starts again and how old
 * the reading is; or why it is unknown. Nothing until the account was read once.
 */
export function AccountUsageStrip({ className }: { className?: string }) {
  const account = useAccountUsage();
  if (!account) return null;
  const read = (
    <span>
      read <RelativeTime iso={account.readAt} />
    </span>
  );
  const classes = cn(
    'text-muted-foreground m-0 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs',
    className,
  );
  if (account.kind !== 'windows') {
    const reason = account.kind === 'no_windows' ? NO_USAGE_WINDOWS_REASON : account.reason;
    return (
      <p className={classes} data-testid="account-usage">
        <span>Account usage unknown: {reason}</span>
        <span aria-hidden="true">·</span>
        {read}
      </p>
    );
  }
  const now = new Date();
  const windows = (
    <span tabIndex={account.precision === 'whole' ? 0 : undefined}>
      Account: current {accountWindowText(account.current, account.precision, now)} · weekly{' '}
      {accountWindowText(account.weekly, account.precision, now)}
    </span>
  );
  return (
    <p className={classes} data-testid="account-usage">
      {account.precision === 'whole' ? (
        <Tooltip>
          <TooltipTrigger asChild>{windows}</TooltipTrigger>
          <TooltipContent>{APPROXIMATE_NOTE}</TooltipContent>
        </Tooltip>
      ) : (
        windows
      )}
      <span aria-hidden="true">·</span>
      {read}
    </p>
  );
}
