import { summarizeCheck, type MissionDetail } from '@suptron/runtime/browser';
import { XCircle } from 'lucide-react';
import { Markdown } from '../../components/markdown';
import { CAUSE_LABELS } from '../../features/missions/model';

/**
 * The end of the panel of the Slot a Mission in Needs Attention stopped at: the cause, the
 * Core's explanation and the failed Checks, the same content the Base shows.
 */
export function AttentionSummary({
  attention,
}: {
  attention: NonNullable<MissionDetail['attention']>;
}) {
  return (
    <section className="flex flex-col gap-3 text-sm" data-testid="attention-summary">
      <div className="text-destructive text-xs font-bold tracking-wider uppercase">
        {CAUSE_LABELS[attention.cause]}
      </div>
      <div>
        <h3 className="m-0 mb-1 text-xs font-bold tracking-wider uppercase">What the Core says</h3>
        <Markdown text={attention.reason} />
      </div>
      {attention.failedChecks.length > 0 && (
        <div>
          <h3 className="m-0 mb-1 text-xs font-bold tracking-wider uppercase">Failed Checks</h3>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {attention.failedChecks.map((result, index) => (
              <li key={index} className="flex min-w-0 flex-col gap-1" data-testid="failed-check">
                <div className="text-destructive flex items-start gap-2 font-medium break-words">
                  <XCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  {summarizeCheck(result.check)}
                </div>
                {result.detail && (
                  <pre className="bg-muted m-0 rounded-md p-2 font-mono text-xs break-words whitespace-pre-wrap">
                    {result.detail}
                  </pre>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
