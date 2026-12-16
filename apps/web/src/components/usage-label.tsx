import type { MissionUsage } from '@suptron/runtime/browser';
import { Tooltip, TooltipContent, TooltipTrigger } from '@suptron/ui/components/tooltip';
import { usageNotes, usageText } from '../features/missions/model/selectors';

/**
 * The Usage of a Mission: what both Usage Windows were filled by while it worked. The notes that
 * belong to the numbers are on hover. `prefixed` puts "Usage: " before the text, for the places
 * that have room for it.
 */
export function UsageLabel({
  usage,
  prefixed = false,
  className,
}: {
  usage: MissionUsage | undefined;
  prefixed?: boolean;
  className?: string;
}) {
  const notes = usageNotes(usage);
  const text = `${prefixed ? 'Usage: ' : ''}${usageText(usage)}`;
  if (notes.length === 0) {
    return (
      <span className={className} data-testid="usage-label">
        {text}
      </span>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={className} data-testid="usage-label" tabIndex={0}>
          {text}
        </span>
      </TooltipTrigger>
      <TooltipContent>
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      </TooltipContent>
    </Tooltip>
  );
}
