import { Button } from '@suptron/ui/components/button';
import { toast } from '@suptron/ui/components/sonner';
import { cn } from '@suptron/ui/lib/utils';
import {
  AlertTriangle,
  ChevronRight,
  CircleCheck,
  CircleStop,
  ExternalLink,
  Hourglass,
  MessageCircleQuestion,
  Play,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { missionsApi, WorkspaceBusyError } from '../../api/missions';
import { CAUSE_LABELS, formatResetTime, type PanelSelection } from '../../features/missions/model';
import { PanelLink } from './PanelLink';
import type { Signal } from './signal';

type Tone = 'warning' | 'destructive' | 'neutral' | 'success';

const TONE_CLASSES: Record<Tone, string> = {
  warning: 'border-warning/40 bg-warning/10',
  destructive: 'border-destructive/40 bg-destructive/10',
  neutral: 'border-border bg-muted',
  success: 'border-success/40 bg-success/10',
};

/** The frame of a card: an icon, the text, and what the card offers. */
function Card({ tone, icon, children }: { tone: Tone; icon: ReactNode; children: ReactNode }) {
  return (
    <div
      className={cn('flex items-start gap-3 rounded-xl border px-4 py-3', TONE_CLASSES[tone])}
      data-testid="signal-card"
    >
      <span className="mt-0.5 shrink-0">{icon}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-2 text-sm">{children}</div>
    </div>
  );
}

/** A card that is as a whole the link to the panel of its Slot or Side Slot, where the Commander acts. */
function SlotCard({
  missionId,
  selection,
  tone,
  icon,
  text,
}: {
  missionId: string;
  selection: PanelSelection;
  tone: Tone;
  icon: ReactNode;
  text: string;
}) {
  return (
    <PanelLink
      missionId={missionId}
      selection={selection}
      className={cn(
        'text-foreground flex items-center gap-3 rounded-xl border px-4 py-3 text-sm font-medium no-underline',
        TONE_CLASSES[tone],
      )}
      data-testid="signal-card"
    >
      <span className="shrink-0">{icon}</span>
      <span className="min-w-0 flex-1 break-words">{text}</span>
      <ChevronRight aria-hidden="true" className="size-4 shrink-0" />
    </PanelLink>
  );
}

/** Resume for a Stopped Mission; a refusal is a toast with its reason. */
function ResumeButton({ missionId }: { missionId: string }) {
  const [resuming, setResuming] = useState(false);
  const resume = () => {
    setResuming(true);
    missionsApi
      .resume(missionId)
      .catch((error: unknown) => {
        const reason =
          error instanceof WorkspaceBusyError
            ? 'The Workspace is busy with another Mission'
            : error instanceof Error
              ? error.message
              : String(error);
        toast.error(`Could not resume: ${reason}`);
      })
      .finally(() => setResuming(false));
  };
  return (
    <Button type="button" className="self-start" onClick={resume} disabled={resuming}>
      <Play aria-hidden="true" /> {resuming ? 'Resuming…' : 'Resume'}
    </Button>
  );
}

/**
 * What happened and where, under the header: a Human Checkpoint and Needs Attention lead to the
 * panel of their Slot, a Side Slot's question to the panel of the Side Slot; Stopped offers Resume; Waiting for usage says when the Mission goes on; a
 * Completed Mission shows its result. Nothing while the Mission simply runs.
 */
export function SignalCard({ missionId, signal }: { missionId: string; signal: Signal | null }) {
  if (signal === null) return null;
  switch (signal.kind) {
    case 'question':
      return (
        <SlotCard
          missionId={missionId}
          selection={{ kind: 'slot', name: signal.slot }}
          tone="warning"
          icon={<MessageCircleQuestion aria-hidden="true" className="text-warning size-5" />}
          text={`${signal.slot} waits for your answer`}
        />
      );
    case 'sideQuestion':
      return (
        <SlotCard
          missionId={missionId}
          selection={{ kind: 'sideSlot', name: signal.sideSlot }}
          tone="warning"
          icon={<MessageCircleQuestion aria-hidden="true" className="text-warning size-5" />}
          text={`Side Slot ${signal.sideSlot} waits for your answer`}
        />
      );
    case 'attention':
      return (
        <SlotCard
          missionId={missionId}
          selection={{ kind: 'slot', name: signal.slot }}
          tone="destructive"
          icon={<AlertTriangle aria-hidden="true" className="text-destructive size-5" />}
          text={`Needs attention: ${CAUSE_LABELS[signal.cause]} on ${signal.slot}`}
        />
      );
    case 'stopped':
      return (
        <Card
          tone="neutral"
          icon={<CircleStop aria-hidden="true" className="text-muted-foreground size-5" />}
        >
          <p className="m-0 font-medium">
            {signal.interrupted ? 'Stopped: interrupted by a restart of the Base' : 'Stopped'}
            {signal.slot && ` at ${signal.slot}`}
          </p>
          {signal.resumable && <ResumeButton missionId={missionId} />}
        </Card>
      );
    case 'usage':
      return (
        <Card
          tone="warning"
          icon={<Hourglass aria-hidden="true" className="text-warning size-5" />}
        >
          <p className="m-0 font-medium">
            {signal.resetsAt === null
              ? 'Waiting for usage: the Mission goes on when the limit resets'
              : `Waiting for usage: the Mission goes on at ${formatResetTime(signal.resetsAt)}`}
            {signal.slot && ` (${signal.slot})`}
          </p>
        </Card>
      );
    case 'completed':
      return (
        <Card
          tone="success"
          icon={<CircleCheck aria-hidden="true" className="text-success size-5" />}
        >
          <p className="m-0 font-medium">Completed</p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {signal.pr && (
              <a
                href={signal.pr.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1"
                data-testid="pr-link"
              >
                <ExternalLink aria-hidden="true" className="size-3.5" /> Pull Request #
                {signal.pr.number}
              </a>
            )}
            <PanelLink
              missionId={missionId}
              selection={{ kind: 'mission' }}
              className="inline-flex items-center gap-1"
            >
              Final report <ChevronRight aria-hidden="true" className="size-3.5" />
            </PanelLink>
          </div>
        </Card>
      );
  }
}
