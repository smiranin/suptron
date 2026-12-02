import type { QueryClient } from '@tanstack/react-query';
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  type RouterHistory,
} from '@tanstack/react-router';
import { MissionScreen } from './mission/MissionScreen';
import { MissionsScreen } from './missions/MissionsScreen';
import { panelSearchSchema } from './panel-address';
import { RemoteNotFound, RemoteShell } from './RemoteShell';
import { StartScreen } from './start/StartScreen';

/**
 * The router of the Remote: the Missions (`/`), Start (`/start`) and one Mission
 * (`/missions/$missionId`), whose open panel is the search part of its address. Every other
 * address is "This page isn't here".
 */
export function createRemoteRouter(queryClient: QueryClient, history?: RouterHistory) {
  const rootRoute = createRootRouteWithContext<{ queryClient: QueryClient }>()({
    component: RemoteShell,
    notFoundComponent: RemoteNotFound,
  });
  const missionsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    component: MissionsScreen,
  });
  const startRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/start',
    component: StartScreen,
  });
  const missionRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/missions/$missionId',
    validateSearch: (search: Record<string, unknown>) => panelSearchSchema.parse(search),
    component: function MissionRoute() {
      const { missionId } = missionRoute.useParams();
      const search = missionRoute.useSearch();
      // Keyed by the Mission, so another Mission starts from a fresh state.
      return <MissionScreen key={missionId} missionId={missionId} search={search} />;
    },
  });

  return createRouter({
    routeTree: rootRoute.addChildren([missionsRoute, startRoute, missionRoute]),
    ...(history && { history }),
    context: { queryClient },
    defaultPreloadStaleTime: 0,
    scrollRestoration: true,
  });
}

export type RemoteRouter = ReturnType<typeof createRemoteRouter>;
