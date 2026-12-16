import { cn } from '@suptron/ui/lib/utils';
import {
  AlertTriangle,
  ChevronRight,
  Circle,
  CircleCheck,
  CircleDot,
  CircleX,
  Diamond,
  Flag,
  MessageCircleQuestion,
  Undo2,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { ShareLabel } from '../../components/share-label';
import { STATE_LABELS } from '../../components/state-badge';
import type {
  PanelSelection,
  ReadyMissionState,
  SlotVisualState,
} from '../../features/missions/model';
import {
  elementKey,
  loopBadge,
  type MissionPicture,
  type SideSlotPiece,
  type SlotPiece,
  type SubPilotPiece,
} from '../../features/missions/picture';
import { LiveRow } from '../../features/missions/panel/LiveRow';
import { PanelLink } from './PanelLink';

const STATE_ICONS: Record<SlotVisualState, ReactNode> = {
  pending: <Circle aria-hidden="true" className="text-muted-foreground size-4" />,
  running: <CircleDot aria-hidden="true" className="text-success size-4 animate-pulse" />,
  done: <CircleCheck aria-hidden="true" className="text-success size-4" />,
  failed: <CircleX aria-hidden="true" className="text-destructive size-4" />,
};

const SUB_PILOT_LABELS: Record<SubPilotPiece['status'], string> = {
  idle: 'not called',
  running: 'running',
  done: 'done',
};

const SIDE_SLOT_LABELS: Record<SideSlotPiece['status'], string> = {
  idle: 'not started',
  waiting: 'waiting',
  running: 'running',
  done: 'done',
  failed: 'failed',
  interrupted: 'interrupted',
  skipped: 'skipped',
};

/** The small facts of a Slot that the list shows on every row. */
function SlotFacts({ slot }: { slot: SlotPiece }) {
  const facts: ReactNode[] = [];
  if (slot.attempts > 1) facts.push(<span key="attempt">Attempt {slot.attempts}</span>);
  if (slot.skipped > 0)
    facts.push(
      <span key="skipped">{slot.skipped === 1 ? 'passed by' : `passed by ${slot.skipped}×`}</span>,
    );
  if (slot.loop && slot.loop.iterations > 0)
    facts.push(
      <span key="loop" data-testid="loop-round">
        {loopBadge(slot.loop.iterations, slot.loop.limit)}
      </span>,
    );
  if (slot.returnedFrom.length > 0)
    facts.push(
      <span key="returned" className="inline-flex items-center gap-1" data-testid="returned-from">
        <Undo2 aria-hidden="true" className="size-3" /> back from {slot.returnedFrom.join(', ')}
      </span>,
    );
  if (slot.exitPoint)
    facts.push(
      <span key="exit" className="inline-flex items-center gap-1" data-testid="exit-point">
        <Flag aria-hidden="true" className="size-3" /> Exit Point
      </span>,
    );
  if (slot.share !== undefined) facts.push(<ShareLabel key="share" share={slot.share} />);
  if (facts.length === 0) return null;
  return (
    <span className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
      {facts}
    </span>
  );
}

/** The marker of a Slot or Side Slot that waits for the Commander, or of a Slot that needs attention. */
function Marker({ marker }: { marker: SlotPiece['marker'] }) {
  if (marker === 'waiting')
    return (
      <MessageCircleQuestion
        aria-label="Waiting for you"
        className="text-warning size-4 shrink-0"
      />
    );
  if (marker === 'attention')
    return (
      <AlertTriangle aria-label="Needs attention" className="text-destructive size-4 shrink-0" />
    );
  return null;
}

/** A line of the list that opens a panel. */
function Row({
  missionId,
  selection,
  selected,
  children,
  className,
  ...data
}: {
  missionId: string;
  selection: PanelSelection;
  selected: boolean;
  children: ReactNode;
  className?: string;
} & Record<`data-${string}`, string | undefined>) {
  return (
    <PanelLink
      missionId={missionId}
      selection={selection}
      aria-current={selected ? 'true' : undefined}
      className={cn(
        'text-foreground hover:bg-muted/60 flex min-w-0 items-center gap-2 rounded-lg px-3 py-2 no-underline',
        selected && 'bg-muted',
        className,
      )}
      {...data}
    >
      {children}
      <ChevronRight aria-hidden="true" className="text-muted-foreground size-4 shrink-0" />
    </PanelLink>
  );
}

/** What the current Slot holds: its live row, its Sub-pilots and its Side Slots. */
function CurrentSlotDetail({
  state,
  slot,
  isSelected,
}: {
  state: ReadyMissionState;
  slot: SlotPiece;
  isSelected: (selection: PanelSelection) => boolean;
}) {
  const missionId = state.summary.id;
  return (
    <div className="flex flex-col gap-1 pb-2 pl-6" data-testid="current-slot-detail">
      <LiveRow state={state} />
      {slot.subPilots.map((sub) => (
        <Row
          key={elementKey(sub.ref)}
          missionId={missionId}
          selection={sub.ref}
          selected={isSelected(sub.ref)}
          className="py-1.5 text-sm"
          data-testid="sub-pilot-row"
        >
          <span className="text-muted-foreground">↳</span>
          <span className="min-w-0 flex-1 break-words">{sub.unit}</span>
          <span className="text-muted-foreground text-xs">{SUB_PILOT_LABELS[sub.status]}</span>
        </Row>
      ))}
      {slot.sideSlots.map((side) => (
        <Row
          key={elementKey(side.ref)}
          missionId={missionId}
          selection={side.ref}
          selected={isSelected(side.ref)}
          className="py-1.5 text-sm"
          data-testid="side-slot-row"
        >
          <span className="text-muted-foreground">↳</span>
          <span className="flex min-w-0 flex-1 items-center gap-2 break-words">
            <span>
              {side.name} <span className="text-muted-foreground text-xs">(Side Slot)</span>
            </span>
            <Marker marker={side.marker} />
          </span>
          <span className="text-muted-foreground text-xs">{SIDE_SLOT_LABELS[side.status]}</span>
        </Row>
      ))}
    </div>
  );
}

/** One Slot: one line when done or to come, unfolded while it is the current one. */
function SlotItem({
  state,
  slot,
  later,
  isSelected,
}: {
  state: ReadyMissionState;
  slot: SlotPiece;
  later: boolean;
  isSelected: (selection: PanelSelection) => boolean;
}) {
  return (
    <li
      className={cn(
        slot.current && 'border-border bg-card rounded-xl border',
        later && 'opacity-50',
      )}
      data-testid="slot-row"
      data-slot={slot.name}
      data-state={slot.state}
      data-current={slot.current ? 'true' : undefined}
    >
      <Row missionId={state.summary.id} selection={slot.ref} selected={isSelected(slot.ref)}>
        {STATE_ICONS[slot.state]}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 font-medium break-words">{slot.name}</span>
            <Marker marker={slot.marker} />
          </span>
          <SlotFacts slot={slot} />
        </span>
      </Row>
      {slot.current && <CurrentSlotDetail state={state} slot={slot} isSelected={isSelected} />}
    </li>
  );
}

/**
 * The Assembly as one vertical list, drawn from the picture only: the Core first, then every
 * Slot in order. The Slots after the current one are dimmed. Every row opens its panel.
 */
export function AssemblyList({
  state,
  picture,
  selection,
}: {
  state: ReadyMissionState;
  picture: MissionPicture;
  selection: PanelSelection | null;
}) {
  const selectedKey = selection ? elementKey(selection) : null;
  const isSelected = (candidate: PanelSelection) => elementKey(candidate) === selectedKey;
  const currentIndex = picture.slots.find((s) => s.current)?.index ?? null;
  return (
    <nav aria-label="Slots">
      <ul className="m-0 flex list-none flex-col gap-1 p-0" data-testid="assembly-list">
        <li data-testid="core-row">
          <Row
            missionId={state.summary.id}
            selection={picture.core.ref}
            selected={isSelected(picture.core.ref)}
          >
            <Diamond aria-hidden="true" className="text-primary size-4" />
            <span className="min-w-0 flex-1 font-medium">Core</span>
            <span className="text-muted-foreground flex items-center gap-2 text-xs">
              {STATE_LABELS[picture.core.state]}
              <ShareLabel share={picture.core.share} />
            </span>
          </Row>
        </li>
        {picture.slots.map((slot) => (
          <SlotItem
            key={elementKey(slot.ref)}
            state={state}
            slot={slot}
            later={currentIndex !== null && slot.index > currentIndex}
            isSelected={isSelected}
          />
        ))}
      </ul>
    </nav>
  );
}
