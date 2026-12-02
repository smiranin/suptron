import { useEffect, useReducer, type Dispatch } from 'react';
import { missionsApi, NotFoundError } from '../../../api/missions';
import { initialMissionPageState, reduceMissionPage } from '../model/mission-reducer';
import type { MissionPageAction, MissionPageState } from '../model/types';
import { useLiveEvents } from './LiveEventsProvider';
import { reloadOnReopen } from './reload-on-reopen';

/**
 * Loads the Mission, subscribes after its `seq`, and loads it again by the rule of
 * `reloadOnReopen` (a reopened stream, a resync, a failed load) so nothing missed is lost.
 */
export function useLiveMission(id: string): [MissionPageState, Dispatch<MissionPageAction>] {
  const live = useLiveEvents();
  const [state, dispatch] = useReducer(reduceMissionPage, initialMissionPageState);

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | null = null;
    const reload = reloadOnReopen(async () => {
      let detail;
      try {
        detail = await missionsApi.get(id);
      } catch (error) {
        if (!(error instanceof NotFoundError)) throw error;
        if (!cancelled) dispatch({ type: 'absent' });
        return;
      }
      if (cancelled) return;
      dispatch({ type: 'init', detail });
      // The first load gives the `seq` to subscribe after; later loads keep that subscription.
      unsubscribe ??= live.subscribe(
        { missionId: id, after: detail.seq },
        {
          onEvent: (event) => {
            if (event.type === 'mission.dismissed') dispatch({ type: 'absent' });
            else dispatch({ type: 'event', event });
          },
          onResync: () => reload.onResync(),
          onStatus: (status) => {
            dispatch({ type: 'connection', status });
            reload.onStatus(status);
          },
        },
      );
    });
    reload.load();
    return () => {
      cancelled = true;
      reload.dispose();
      unsubscribe?.();
    };
  }, [id, live]);

  return [state, dispatch];
}
