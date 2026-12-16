import { ExternalLink } from 'lucide-react';
import { Markdown } from '../../../components/markdown';
import { ShareLabel } from '../../../components/share-label';
import { STATE_LABELS } from '../../../components/state-badge';
import { UsageLabel } from '../../../components/usage-label';
import { CAUSE_LABELS, sharesOf, usageNotes } from '../model/selectors';
import type { ReadyMissionState } from '../model/types';
import { LiveRow } from './LiveRow';

/** Every Side Slot started so far: its Slot, how it stands or ended, its note and Share. */
export function SideSlotsTable({ state }: { state: ReadyMissionState }) {
  const shares = sharesOf(state);
  return (
    <table className="w-full border-collapse text-sm" data-testid="side-slots-table">
      <thead>
        <tr className="text-muted-foreground text-left text-xs tracking-wider uppercase">
          <th className="py-1 pr-2 font-semibold">Side Slot</th>
          <th className="py-1 pr-2 font-semibold">Slot</th>
          <th className="py-1 pr-2 font-semibold">Status</th>
          <th className="py-1 pr-2 font-semibold">Note</th>
          <th className="py-1 font-semibold">Share</th>
        </tr>
      </thead>
      <tbody>
        {state.sideSlots.map((record) => (
          <tr key={record.name} className="border-border border-t" data-side-slot={record.name}>
            <td className="py-1 pr-2 font-medium">{record.name}</td>
            <td className="py-1 pr-2">{record.parent}</td>
            <td className="py-1 pr-2">{record.status}</td>
            <td
              className="text-muted-foreground max-w-[12rem] truncate py-1 pr-2"
              title={record.note}
            >
              {record.note ?? ''}
            </td>
            <td className="py-1 tabular-nums">
              <ShareLabel share={shares[record.name]} bare />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Every Slot and the Core: Attempts, rounds of its Loop and its Share. */
export function SlotsTable({ state }: { state: ReadyMissionState }) {
  const shares = sharesOf(state);
  return (
    <table className="w-full border-collapse text-sm" data-testid="slots-table">
      <thead>
        <tr className="text-muted-foreground text-left text-xs tracking-wider uppercase">
          <th className="py-1 pr-2 font-semibold">Slot</th>
          <th className="py-1 pr-2 font-semibold">Attempts</th>
          <th className="py-1 pr-2 font-semibold">Loops</th>
          <th className="py-1 font-semibold">Share</th>
        </tr>
      </thead>
      <tbody>
        {state.slotOrder.map((name) => {
          const record = state.slots[name];
          if (!record) return null;
          const core = name === 'core';
          return (
            <tr key={name} className="border-border border-t" data-slot={name}>
              <td className="py-1 pr-2 font-medium">{name}</td>
              <td className="py-1 pr-2 tabular-nums">{core ? '' : record.attempts}</td>
              <td className="py-1 pr-2 tabular-nums">{core ? '' : record.loops}</td>
              <td className="py-1 tabular-nums">
                <ShareLabel share={shares[name]} bare />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/**
 * The Mission as a whole: state, Usage with its notes, explanation, the report as soon as it is written (while
 * Side Slots may still run), PR, Slots and Side Slots tables (FR-24, FR-31).
 */
export function MissionLevelView({ state }: { state: ReadyMissionState }) {
  const { summary, attention, result } = state;
  const pr = summary.pr ?? result?.pr ?? null;
  const notes = usageNotes(summary.usage);
  return (
    <div className="flex flex-col gap-4 p-4 text-sm" data-testid="mission-level-view">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span>
          State: <span className="font-semibold">{STATE_LABELS[summary.state]}</span>
          {summary.state === 'needs_attention' && attention && (
            <span className="text-destructive"> · {CAUSE_LABELS[attention.cause]}</span>
          )}
        </span>
      </div>
      <div className="flex flex-col gap-1">
        <UsageLabel usage={summary.usage} prefixed />
        {notes.length > 0 && (
          <ul
            className="text-muted-foreground m-0 flex list-none flex-col gap-0.5 p-0 text-xs"
            data-testid="usage-notes"
          >
            {notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
      </div>
      {summary.currentSlot !== null && summary.state === 'running' && (
        <div className="border-border flex items-center gap-2 rounded-lg border px-2 py-1">
          <span className="text-xs font-semibold">{summary.currentSlot}</span>
          <LiveRow state={state} />
        </div>
      )}
      {attention && (
        <section className="border-destructive/40 bg-destructive/5 rounded-lg border p-3">
          <h3 className="m-0 mb-1 text-xs font-bold tracking-wider uppercase">
            The Core's explanation
          </h3>
          <Markdown text={attention.reason} />
        </section>
      )}
      {(summary.state === 'completed' || result !== undefined) && (
        <section className="flex flex-col gap-2">
          <h3 className="m-0 text-xs font-bold tracking-wider uppercase">Result</h3>
          {summary.state === 'running' && (
            <p className="text-muted-foreground m-0" data-testid="side-slots-still-run">
              The Mission is done; it is Completed once its Side Slots have ended.
            </p>
          )}
          {pr ? (
            <a
              href={pr.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1"
            >
              <ExternalLink aria-hidden="true" className="size-3.5" /> Pull Request #{pr.number}
            </a>
          ) : (
            <p className="text-muted-foreground m-0" data-testid="workspace-outcome">
              {summary.workspace.path !== null
                ? `Produced in ${summary.workspace.path}`
                : `Produced next to the Task: ${summary.taskPath}`}
            </p>
          )}
          {result && (
            <div className="border-border rounded-lg border p-3" data-testid="final-report">
              <Markdown text={result.report} />
            </div>
          )}
        </section>
      )}
      <section>
        <h3 className="m-0 mb-2 text-xs font-bold tracking-wider uppercase">Slots</h3>
        <SlotsTable state={state} />
      </section>
      {state.sideSlots.length > 0 && (
        <section>
          <h3 className="m-0 mb-2 text-xs font-bold tracking-wider uppercase">Side Slots</h3>
          <SideSlotsTable state={state} />
        </section>
      )}
    </div>
  );
}
