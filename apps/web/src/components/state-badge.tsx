import type { MissionState } from '@suptron/runtime/browser';
import { StatusBadge, type StatusTone } from './status-badge';

export const STATE_LABELS: Record<MissionState, string> = {
  running: 'Running',
  waiting_for_owner: 'Waiting for you',
  waiting_for_usage: 'Waiting for usage',
  needs_attention: 'Needs attention',
  stopped: 'Stopped',
  completed: 'Completed',
};

const TONES: Record<MissionState, StatusTone> = {
  running: 'success',
  waiting_for_owner: 'warning',
  waiting_for_usage: 'warning',
  needs_attention: 'destructive',
  stopped: 'neutral',
  completed: 'success',
};

/** The label of a Running Mission whose Side Slot waits for the Commander's answer. */
const SIDE_SLOT_ASKING_LABEL = 'Running · a Side Slot waits for you';

/**
 * The state of a Mission as a badge. A Running Mission with `sideSlotAsking` says that a Side
 * Slot waits for the Commander's answer, in the tone of a Mission that waits.
 */
export function StateBadge({
  state,
  note,
  sideSlotAsking = false,
  appearance = 'pill',
}: {
  state: MissionState;
  note?: 'interrupted';
  sideSlotAsking?: boolean;
  appearance?: 'plain' | 'pill';
}) {
  const asking = sideSlotAsking && state === 'running';
  const label = asking
    ? SIDE_SLOT_ASKING_LABEL
    : note === 'interrupted'
      ? `${STATE_LABELS[state]} · interrupted`
      : STATE_LABELS[state];
  return (
    <StatusBadge tone={asking ? 'warning' : TONES[state]} appearance={appearance}>
      {label}
    </StatusBadge>
  );
}
