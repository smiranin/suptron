import type { AccountUsage, MissionEvent, MissionSummary } from '@suptron/runtime/browser';
import { withSideSlotAsking, withState } from './mission-reducer';
import type { MissionsListState } from './types';

export const initialMissionsListState: MissionsListState = {
  missions: {},
  connection: 'connecting',
  loaded: false,
};

export function replaceMissions(
  state: MissionsListState,
  list: MissionSummary[],
): MissionsListState {
  return { ...state, loaded: true, missions: Object.fromEntries(list.map((m) => [m.id, m])) };
}

/** Takes a new reading of the account's Usage Windows. */
export function setAccountUsage(
  state: MissionsListState,
  account: AccountUsage,
): MissionsListState {
  return { ...state, account };
}

/** The only place the Missions list changes from events. */
export function applyMissionsListEvent(
  state: MissionsListState,
  event: MissionEvent,
): MissionsListState {
  if (event.type === 'mission.started' || event.type === 'mission.resumed') {
    return { ...state, missions: { ...state.missions, [event.missionId]: event.mission } };
  }
  if (event.type === 'mission.dismissed') {
    if (!(event.missionId in state.missions)) return state;
    const missions = { ...state.missions };
    delete missions[event.missionId];
    return { ...state, missions };
  }
  const current = state.missions[event.missionId];
  if (!current) return state;
  let next: MissionSummary;
  switch (event.type) {
    case 'mission.state':
      next = withState(current, event);
      break;
    case 'cost.updated':
      next = { ...current, cost: { ...event.missionTotal, estimated: true } };
      break;
    case 'usage.updated':
      next = { ...current, usage: event.usage };
      break;
    case 'slot.started':
      next = { ...current, currentSlot: event.slot };
      break;
    case 'question.asked':
    case 'question.answered':
      // A Slot's question shows in the list through `mission.state`; a Side Slot's only here.
      if (event.sideSlotOf === undefined) return state;
      next = withSideSlotAsking(current, event.slot, event.type === 'question.asked');
      break;
    case 'side_slot.ended':
      if (!current.sideSlotsAsking?.includes(event.slot)) return state;
      next = withSideSlotAsking(current, event.slot, false);
      break;
    case 'mission.completed':
      next = {
        ...current,
        state: 'completed',
        currentSlot: null,
        cost: { ...event.cost, estimated: true },
        ...(event.pr && { pr: event.pr }),
      };
      break;
    case 'mission.stopped':
      next = {
        ...withState(current, { ...event, type: 'mission.state', state: 'stopped' }),
        currentSlot: null,
        ...(event.note && { note: event.note }),
      };
      break;
    default:
      return state;
  }
  return { ...state, missions: { ...state.missions, [event.missionId]: next } };
}
