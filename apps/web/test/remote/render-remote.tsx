import { Toaster } from '@suptron/ui/components/sonner';
import { TooltipProvider } from '@suptron/ui/components/tooltip';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router';
import { render, type RenderResult } from '@testing-library/react';
import { vi } from 'vitest';
import { LiveEventsProvider } from '../../src/features/missions/live';
import type { FakeLiveEvents } from '../../src/features/missions/live/LiveEvents';
import { MissionsProvider } from '../../src/features/missions/MissionsProvider';
import { createRemoteRouter, type RemoteRouter } from '../../src/remote/router';

export interface RenderedRemote extends RenderResult {
  router: RemoteRouter;
  queryClient: QueryClient;
}

/** Below this width the Remote is a phone. */
const PHONE_WIDTH = 767;

/**
 * Makes the screen a phone or a wide screen for the Remote, which reads the width through
 * `matchMedia`. Undone by `vi.unstubAllGlobals()`.
 */
export function stubScreen(width: 'phone' | 'wide'): void {
  const narrow = width === 'phone';
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes(`max-width: ${PHONE_WIDTH}px`) ? narrow : false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  }));
}

/** Renders the Remote at a route with its providers, a FakeLiveEvents and the Toaster. */
export function renderRemote(route: string, live: FakeLiveEvents): RenderedRemote {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const router = createRemoteRouter(queryClient, createMemoryHistory({ initialEntries: [route] }));
  const result = render(
    <QueryClientProvider client={queryClient}>
      <LiveEventsProvider live={live}>
        <MissionsProvider>
          <TooltipProvider>
            <RouterProvider router={router} />
            <Toaster />
          </TooltipProvider>
        </MissionsProvider>
      </LiveEventsProvider>
    </QueryClientProvider>,
  );
  return { ...result, router, queryClient };
}

/**
 * Goes to an address of the Remote, as a tap on a link would. The router's typed `navigate`
 * knows only the routes of the full view, the router the program registers.
 */
export function visit(router: RemoteRouter, address: string): void {
  router.history.push(address);
}
