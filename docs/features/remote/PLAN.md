# Remote: Implementation Plan

**SPEC:** ./SPEC.md
**DESIGN:** ./DESIGN.md
**ADRs:** ../../adr/0018-one-picture-model-for-every-view.md, ../../adr/0019-a-remote-is-a-window-into-a-base.md, ../../adr/0020-private-network-instead-of-a-login.md, ../../adr/0021-two-doors-in-one-process.md, ../../adr/0022-own-pages-by-the-browsers-mark.md
**Status:** draft

## Summary

The Commander gets a Remote: a small view of the Missions of a Base, opened from a phone or a second laptop inside their private network. Read `DESIGN.md` before starting: it holds the decisions and their reasons, and this plan does not repeat them. Use the words of `../../GLOSSARY.md` in code, comments and texts.

The shape, in short:

- **Server.** One process, two Fastify instances built from one `ServerContext`: the full door (port `SUPTRON_PORT`, 4777) and the door of the Remote (port `SUPTRON_REMOTE_PORT`, 4778), both on `127.0.0.1`. The door of the Remote registers only the Mission routes, the event stream, the Checkouts list, the start options and the page of the Remote. One request hook decides whether a request comes from the system's own pages. The heartbeat of the event stream becomes an event a page can see.
- **Web.** `apps/web` gets a second page entry (`remote.html`, `src/remote/`) with its own router and three screens. It reuses the reducer of the Mission page, the picture model, the live connection, the Missions client and the transcript parts where they are. The `EventSource` adapter gains a watchdog and its own reconnection, which the full view gets too.
- **Two stops for the Commander.** The event stream through the network proxy is tried by hand as soon as the first screen works (Stage 9), and the phone after sleep, the home screen and the icon at the end (Stage 16). An implementing agent stops at both and waits.

Stages 1 to 7 prepare the ground (the server's doors, the live connection, two small extensions of shared code). Stages 8 to 14 build the Remote. Stage 15 writes the documents.

## Rules the Implementer Must Not Break

- **A route reaches the door of the Remote only by being registered there on purpose.** Never register `registerProjectRoutes`, `registerUnitRoutes`, `registerToolRoutes`, `registerPromptRoutes`, `registerTransferRoutes` or `registerHealthRoutes` on it, and never add a per-request condition instead of registration. (DESIGN, "The door of the Remote is a second listener"; ADR-0021.)
- **The start options return names and kinds only.** No Profile, no Assembly content, no path. (DESIGN, "Settled by Convention".)
- **No token, no configured address, no code that knows Tailscale.** The system does not look for a public tunnel either. (ADR-0020, ADR-0022; DESIGN, "Nothing in the system guards against a public tunnel".)
- **Both listeners stay on `127.0.0.1`.** No option for another host. (DESIGN, "Settled by Convention".)
- **The Remote draws the picture model and uses `reduceMissionPage`.** A fact a screen lacks is added in `missionPicture` or in the state at its source, never worked out inside a component. (ADR-0018.)
- **The Remote never reads `state.panel.selection`, `state.panel.follow` or `state.panel.tab`.** The open panel comes from the address only. (DESIGN, "The open panel is part of the address".)
- **The Remote stores nothing in the browser.** No `localStorage`, no `sessionStorage`, no remembered Checkout or Task path, no appearance toggle. (SPEC, constraint "a Remote keeps no state".)
- **The Remote imports no editor, no Universe, no clock, no page of the full view and no `SidePanel`.** The lint rule of Stage 8 enforces it; do not weaken it to make an import pass. (DESIGN, "The Remote is a second entry of `apps/web`".)
- **Nothing is moved.** The model, the picture, the live connection and the panel parts stay in `features/missions`; no shared package. (Same decision.)
- **No service worker, no new library.** (DESIGN, "No service worker"; "Settled by Convention".)
- **A view changes nothing itself after an action.** It sends the request and waits for the events. (DESIGN, "Relations and Data Flow".)
- **The full view keeps its behaviour.** The only visible changes at the Base are the ones this plan names: refusals show their reason (Stage 1) and the connection recovers by itself (Stage 6).

## Module Map

### Server (`apps/server/src`)

| Path | State | What it is |
| --- | --- | --- |
| `app.ts` | reworked | `buildApp` builds the services and the `ServerContext` once and from them two Fastify instances. The only place that knows which route group goes on which door. |
| `serve.ts` | reworked | Listens on both ports, closes both on a signal. |
| `own-pages.ts` | new | The own-pages hook. Imports Fastify types only; knows nothing about Missions or routes. |
| `routes/checkouts.ts` | new (split out of `routes/projects.ts`) | `registerCheckoutRoutes`: `GET /api/projects/:project/checkouts`. |
| `routes/start-options.ts` | new | `registerStartOptionsRoutes`: `GET /api/start-options`. Reads through `ctx.config` only. |
| `routes/projects.ts` | reworked | Loses the Checkouts route; everything else unchanged. |
| `routes/missions.ts` | unchanged | Registered on both doors. |
| `static.ts` | reworked | `registerStatic` takes the page a door answers page addresses with. |
| `sse.ts` | reworked | The heartbeat is the event `ping`. |

### Runtime (`packages/runtime/src`)

| Path | State | What it is |
| --- | --- | --- |
| `events/mission-event.ts` | extended | The constant `EVENT_STREAM_HEARTBEAT_MS`, used by the server's `EventHub` and by the web adapter's watchdog. Exported through `browser.ts` already (`export *`). |

### Web, shared with the full view (`apps/web/src`)

| Path | State | What it is |
| --- | --- | --- |
| `api/missions.ts` | reworked | `MissionRefusedError`; every action keeps the reason of a refusal. `StartMissionRequest.mayAskCommander` becomes optional. `missionsApi.startOptions()`. |
| `api/types.ts`, `api/queries.ts` | extended | `StartOptions` types; `useStartOptions()`. |
| `features/missions/live/LiveEvents.ts` | reworked | Keeps the port, `eventsUrl` and `FakeLiveEvents`. |
| `features/missions/live/EventSourceLiveEvents.ts` | new (class moved out of `LiveEvents.ts`) | The adapter with the watchdog and its own reconnection. |
| `features/missions/live/reload-on-reopen.ts` | new | The one rule both live hooks share: when to load again and how a failed load is retried. |
| `features/missions/live/useLiveMission.ts`, `features/missions/MissionsProvider.tsx` | reworked | Use that rule. |
| `features/missions/picture/` | extended | `SlotPiece.returnedFrom`. |
| `features/missions/panel/QuestionTab.tsx` | one export added | The type `Draft` is exported beside `answersOf`. |

### Web, the Remote (`apps/web`)

| Path | What it is |
| --- | --- |
| `remote.html` | The page of the Remote. |
| `src/remote/main.tsx` | The entry: providers, the router, the `Toaster`. |
| `src/remote/router.tsx` | `createRemoteRouter(queryClient, history?)`: `/`, `/start`, `/missions/$missionId`. |
| `src/remote/RemoteShell.tsx` | The root layout. Decides "the Base cannot be reached" from the connection of the Missions list and shows the message in place of the screens. |
| `src/remote/panel-address.ts` | Pure: the open panel to and from the search part of the address. |
| `src/remote/missions/MissionsScreen.tsx` | Screen 1. |
| `src/remote/mission/MissionScreen.tsx` | Screen 2: loads the Mission, lays out the list and the panel by the width. |
| `src/remote/mission/MissionHeader.tsx`, `SignalCard.tsx`, `AssemblyList.tsx` | The header with its menu, the signal or result card, the vertical list. |
| `src/remote/mission/signal.ts` | Pure: which signal a Mission shows. |
| `src/remote/mission/MissionPanel.tsx` | Picks the panel for a selection; the phone's top bar with "back". |
| `src/remote/mission/SlotPanel.tsx`, `CorePanel.tsx` | The panel of a Slot (transcript, then the form) and of the Core. |
| `src/remote/mission/AnswerForm.tsx`, `RetryForm.tsx`, `AttentionSummary.tsx` | The Remote's own forms and the end of a Needs Attention panel. |
| `src/remote/start/StartScreen.tsx` | Screen 3. |
| `public/remote.webmanifest`, `public/icons/` | The manifest and the icons, linked from `remote.html` only. |
| `test/remote/` | The Remote's tests and `render-remote.tsx`. |

**What `src/remote/**` may import:** `@suptron/ui`, `@suptron/runtime/browser`, `src/api/*`, `src/lib/*`, `src/components/*` (in practice `markdown`, `cost-label`, `state-badge`, `relative-time`, `confirm-dialog`, `page`), `src/appearance` (only `useSyncAppearance` and `useAppearance`), `features/missions/MissionsProvider`, `features/missions/model`, `features/missions/picture`, `features/missions/live`, `features/missions/start/schema`, and from `features/missions/panel`: `TranscriptView`, `entries`, `LiveRow`, `MissionLevelView`, `SideSlotView`, `useAutoScroll`, and `answersOf` with `Draft` from `QuestionTab`.

**What it may not import:** `three`; `features/hangar`, `features/assembly-editor`, `features/projects`, `features/export-import`, `features/universe`, `features/clock`; `features/missions/page`, `features/missions/list`; `features/missions/panel/SidePanel`, `features/missions/panel/AttentionTab`; `features/missions/start/StartMissionDialog`, `LaunchButton`, `useStartMissionPrefill`, `effective-may-ask`; `src/router`, `src/pages`, `src/main`; `components/shell`, `components/shell-navigation`, `components/open-in-editor-button`, `components/appearance-button`.

Nothing outside `src/remote/` and `test/remote/` imports from `src/remote/`.

## Interfaces and Contracts

### The two doors (`apps/server/src/app.ts`)

```ts
export interface BuiltApp {
  /** The full door. */
  app: FastifyInstance;
  /** The door of the Remote. */
  remote: FastifyInstance;
  context: ServerContext;
}
```

`app` keeps its name so that every existing test and `serve.ts` read as before. `BuildAppOptions` does not change.

| | Full door (`app`) | Door of the Remote (`remote`) |
| --- | --- | --- |
| Hook | `registerOwnPages(app, 'full')` | `registerOwnPages(remote, 'remote')` |
| Routes | health, Units, Projects, Checkouts, start options, Missions with events, tools, prompts, Export and Import | Checkouts, start options, Missions with events |
| Page addresses | `index.html` | `remote.html` |
| Unknown `/api` address | `404 { reason: 'not_found' }` | the same |

The `cors` registration and the dependency `@fastify/cors` are removed.

### The own-pages hook (`apps/server/src/own-pages.ts`)

```ts
export type Door = 'full' | 'remote';
/** Adds the `onRequest` hook that lets in only requests from the system's own pages. */
export function registerOwnPages(app: FastifyInstance, door: Door): void;
```

Rules, in this order. "API request" means the path starts with `/api`.

| Door | Request | Outcome |
| --- | --- | --- |
| both | any | the response carries `Content-Security-Policy: frame-ancestors 'none'` |
| full | the host name in `Host` is not `localhost`, `127.0.0.1` or `[::1]` (the port is ignored; a missing `Host` counts as foreign) | `403 { reason: 'foreign_host', message }` |
| full | API request with `Sec-Fetch-Site` of `cross-site` or `same-site` | `403 { reason: 'foreign_page', message }` |
| full | anything else (no mark, `same-origin`, `none`) | passes |
| remote | API request whose `Sec-Fetch-Site` is not exactly `same-origin` (a missing mark included) | `403 { reason: 'foreign_page', message }` |
| remote | a page or a file | passes |

`same-site` is refused on the full door because a page of another program on `localhost` with another port is "same site" for a browser. The local host names and the header values are named constants in this file.

### Static files (`apps/server/src/static.ts`)

```ts
export interface StaticPage {
  /** The file of the build output a door answers every page address with. */
  page: string;
  /** Files of the build output this door does not serve; their addresses give the page instead. */
  hidden?: readonly string[];
}
export function registerStatic(app: FastifyInstance, distDir: string, options: StaticPage): Promise<boolean>;
```

The full door: `{ page: 'index.html' }`. The door of the Remote: `{ page: 'remote.html', hidden: ['/index.html'] }` (through the `allowedPath` option of `@fastify/static`), so the page of the full view cannot be fetched there. Returns `false` and registers nothing when the page file does not exist, as today.

### Start options (`GET /api/start-options`, both doors)

```ts
// apps/web/src/api/types.ts; the server returns the same literal shape
export interface StartOptions {
  projects: StartOptionsProject[];
}
export interface StartOptionsProject {
  name: string;
  /** `none`, `folder` or `repository`: decides whether a Checkout is picked. */
  workspace: WorkspaceKind;
  /** Only the Assemblies that can be launched. */
  assemblies: { name: string; title: string }[];
}
```

A Project whose Profile is invalid is left out. An Assembly is listed when its status is `valid`, the rule the Launch button of the full view applies; a Project with no such Assembly is still listed, with an empty list.

### The heartbeat (`apps/server/src/sse.ts`)

`event: ping\ndata: {}\n\n` every `EVENT_STREAM_HEARTBEAT_MS` (15 000), in place of the comment `: ping`. The comment `: connected` stays.

### The live connection (`features/missions/live`)

The port `LiveEvents`, `LiveHandlers`, `SubscribeOptions`, `LiveStatus` and `FakeLiveEvents` keep their shape. What the statuses mean is now fixed, and `EventSourceLiveEvents` follows it:

| Status | Meaning |
| --- | --- |
| `connecting` | The first attempt of a subscription, or a reopening the adapter chose itself because the page returned to the screen. |
| `open` | The stream opened. |
| `closed` | An attempt failed, or the watchdog found the stream dead. The adapter keeps trying; the status stays `closed` until an `open`. |

The adapter, per subscription:

```
 subscribe ──▶ connecting ──open──▶ open ──error / no sign of life──▶ closed
                   ▲   │                │                               │
                   │   └─error / no sign of life──────────────────────▶ │
                   │                    │                               │
                   └──── page visible again ◀───────────────────────────┘
                                                closed ──after RECONNECT_MS──▶ new attempt (status stays closed)
```

- A sign of life is `open`, any event, a `ping` or a `resync`. Without one for `STALE_AFTER_MS` (`2.5 × EVENT_STREAM_HEARTBEAT_MS`) the stream is dead. The same timer covers an attempt that never opens.
- The adapter always closes the `EventSource` itself on an error and makes the next attempt itself after `RECONNECT_MS` (3000); it never relies on the browser's own reconnection.
- When `document.visibilityState` becomes `visible`, every subscription closes its stream and opens a new one at once, also while it waits for a retry.
- A Mission subscription reopens with `after` set to the `seq` of the last event it delivered (the subscription's own `after` before any event), so nothing is missed and nothing comes twice.
- Unsubscribing closes the stream, clears the timers and removes the listener.

```ts
export interface EventSourceLiveEventsOptions {
  /** Creates the stream; tests pass a fake. Default: `new EventSource(url)`. */
  createSource?: (url: string) => EventSource;
  staleAfterMs?: number;
  reconnectMs?: number;
}
```

The rule of the views (`reload-on-reopen.ts`), used by `useLiveMission` and by the list in `MissionsProvider`:

- A view loads its state when it mounts.
- It loads again on every `open` of its subscription except the first, and on `resync`.
- A load that fails is tried again after `LOAD_RETRY_MS` (3000) for as long as the view is mounted. "Not found" is an answer, not a failure.

The reducer already ignores an event whose `seq` is not above the state's, so a load beside a replay is safe.

### Refusals in the Missions client (`apps/web/src/api/missions.ts`)

```ts
/** The server refused an action on a Mission (`409`); `message` is the server's reason. */
export class MissionRefusedError extends Error {
  constructor(readonly reason: string, message: string);
}
```

`stop`, `retry`, `answer`, `dismiss`, `resume`, `stopSideSlot` and `runSideSlot` throw it for a `409` that is not `workspace_busy`; `workspace_busy` stays `WorkspaceBusyError`. When the body has no message, the message is a sentence per action ("The Mission cannot be stopped"), as `resume` and the Side Slot actions have today.

### The picture model (`features/missions/picture/types.ts`)

```ts
export interface SlotPiece {
  // ...
  /**
   * The Slots whose Loop brought the work back to this one, in Assembly order: every looping
   * Slot that targets it and has at least one round in its current count. Empty when none.
   */
  returnedFrom: readonly string[];
}
```

### The address of the Remote (`src/remote/router.tsx`, `panel-address.ts`)

| Address | Screen |
| --- | --- |
| `/` | Missions |
| `/start` | Start |
| `/missions/$missionId` | Mission, no panel in the address |
| `/missions/$missionId?panel=mission` | the panel of the Core |
| `/missions/$missionId?panel=slot&slot=<name>` | the panel of a Slot |
| `/missions/$missionId?panel=subPilot&slot=<name>&unit=<unit>` | the panel of a Sub-pilot |
| `/missions/$missionId?panel=sideSlot&side=<name>` | the panel of a Side Slot |
| anything else | "This page isn't here", with a link to `/` |

```ts
export interface PanelSearch {
  panel?: 'mission' | 'slot' | 'subPilot' | 'sideSlot';
  slot?: string;
  unit?: string;
  side?: string;
}
/** The selection an address names, or null: no panel, or one the Assembly does not have. */
export function panelOf(search: PanelSearch, assembly: AssemblyFile): PanelSelection | null;
export function searchOf(selection: PanelSelection): PanelSearch;
```

`PanelSelection` is the existing type of `features/missions/model/types.ts`. The route validates the search with zod (`validateSearch`), as `/projects/$project/assemblies/$assembly` does in `src/router.tsx`.

Which panel is shown:

| Width | Address has a panel | Address has none |
| --- | --- | --- |
| below 768 px (`useIsMobile` of `@suptron/ui/hooks/use-mobile`) | the panel covers the screen; the list is not shown | the list only |
| wider | list on the left, that panel on the right | list on the left; on the right the panel of the current Slot, or of the Core when no Slot is current |

Opening a panel pushes a history entry on a phone and replaces the entry on a wide screen.

### The signal (`src/remote/mission/signal.ts`)

```ts
export type Signal =
  | { kind: 'question'; slot: string }
  | { kind: 'attention'; slot: string; cause: NeedsAttentionCause }
  | { kind: 'stopped'; interrupted: boolean; resumable: boolean; slot: string | null }
  | { kind: 'usage'; resetsAt: string; slot: string | null }
  | { kind: 'completed'; pr: PullRequestRef | null };
/** What stands under the header of a Mission; null while it simply runs. */
export function signalOf(state: ReadyMissionState): Signal | null;
```

## Decisions Made While Planning

- **A refusal keeps its reason in the shared Missions client.** Today a refused Stop, Retry, answer or Dismiss reaches the page as "Request failed with 409". The SPEC asks for a message that says why, so the client is fixed for both views, and the full view's messages show the reason too. Agreed with the Commander.
- **"From which Slot the work came back" is derived in the picture model.** `SlotPiece.returnedFrom` is computed from the Loops the picture already holds; the server and the state do not change. When two Slots loop to the same one and both have fired, both are named. Agreed with the Commander.
- **The Remote in development is a mode of the same Vite: `mise run dev:remote`, port 5174, `/api` proxied to the door of the Remote.** The addresses are the ones of production, and development runs against the real restrictions of the door. The default port of the Remote is 4778, set by `SUPTRON_REMOTE_PORT`. Agreed with the Commander.
- **The adapter makes every reconnection itself.** One path for an error, a dead stream and the return to the screen, instead of the browser's reconnection for some cases and ours for others.
- **Returning to the screen always reopens the streams, at the Base too.** It is what the DESIGN says. The cost at the Base: one request for the list and one for an open Mission every time the tab comes back.
- **A failed load is retried by the views themselves.** This overcomes the limit "a failed first load is only written to the console" for both views with one rule.
- **"The Base cannot be reached" takes the screens off the page.** The shell unmounts them while the connection of the list is `closed`; when it opens they mount and load afresh. An answer typed and not yet sent is lost with them, which is what "shows nothing from before" means.
- **The full door lets `Sec-Fetch-Site: none` pass and refuses `same-site`.** `none` is the Commander typing an address; `same-site` is a page of another local program.
- **The door of the Remote does not serve `index.html`.** The page of the full view cannot be opened from the network even as a dead shell.
- **The open panel lives in the search part of the address, not in the path.** One route keeps the Mission loaded while panels change, and a name with unusual characters needs no care.
- **The panel of the Core has two tabs: "Mission" (the existing `MissionLevelView`) and "Transcript" (the Core's transcript).** At the Base these are two separate selections; the SPEC puts both into the panel of the Core. The chosen tab is state of the component.
- **The panel of a Side Slot is the existing `SideSlotView`, as it is.** It already holds the status, the note, the transcript, Stop and Run again, and is free of the Base's layout.
- **A refusal is shown where the Commander acted.** In the answer, Retry and Start forms it stands in the form; for Stop, Resume, Dismiss and the Side Slot actions it is a toast, as at the Base.
- **The header says "Slot 3 of 5" from the picture.** The position is that of the piece marked `current`; a Mission with no current Slot says "5 Slots".
- **The Missions screen shows when a Mission started, with the existing `RelativeTime`,** as the list at the Base does; the server keeps no end time to compute a duration from.
- **The Remote follows the colour scheme of the device.** It calls `useSyncAppearance` and has no toggle, so nothing is stored.
- **Start options and Checkouts are read through react-query, Missions through plain promises,** the split the application already has.
- **The heartbeat interval is one constant in the runtime,** so the server and the watchdog cannot drift apart.

## Verification

Every command runs through mise from the repository root.

| Command | What it proves |
| --- | --- |
| `mise run typecheck` | every package type-checks |
| `mise run lint` | ESLint, the import rule of the Remote included |
| `mise run test` | all tests once |
| `mise run check` | typecheck, lint, format check and tests: must pass at the end of every stage |

Looking at the result:

- `mise run dev` — the server and the full view (Vite prints its port).
- `mise run dev:remote` (from Stage 8) — the Remote on `http://localhost:5174`, beside a running server.
- `mise run demo` — a demo Mission on a fake Engine; with `mise run dev:remote` beside it the Remote has something to show without a model call.
- `mise run start` — the built system: the full view on `http://127.0.0.1:4777`, the Remote on `http://127.0.0.1:4778`.

New tests, at the seams the DESIGN names:

| Seam | New file | Prior art to copy from |
| --- | --- | --- |
| The doors and the hook | `apps/server/test/doors.test.ts` | `apps/server/test/missions.test.ts`, `apps/server/test/helpers.ts` (`testServer`, `app.inject`) |
| Start options | `apps/server/test/start-options.test.ts` | `apps/server/test/projects.test.ts` |
| The heartbeat event | in `apps/server/test/missions.test.ts` beside the SSE test | `readSse` in the same file |
| The watchdog | `apps/web/test/missions/live-events.test.ts` | none: a fake `EventSource` passed as `createSource`, time by `vi.useFakeTimers()` |
| The views' reload rule | in `apps/web/test/missions/page.test.tsx` and `list.test.tsx` | the `home.live.setStatus` tests already there |
| Picture and pure helpers | `apps/web/test/missions/reducers.test.ts`, `apps/web/test/remote/panel-address.test.ts`, `signal.test.ts` | `apps/web/test/missions/reducers.test.ts` |
| The Remote's screens | `apps/web/test/remote/missions.test.tsx`, `mission.test.tsx`, `start.test.tsx` | `apps/web/test/missions/list.test.tsx`, `page.test.tsx`, `start.test.tsx`; `apps/web/test/fake-server.ts` (`FakeHome`, `useFakeHome`); `apps/web/test/fixtures/missions/` |
| The Remote's render helper | `apps/web/test/remote/render-remote.tsx` | `apps/web/test/render.tsx` |

Not covered by automated tests, checked by hand in Stages 9 and 16: the proxy of the network, the home screen of a phone, iOS after sleep.

## Stages

### Stage 1: A refused action keeps its reason

- **Goal:** every action on a Mission that the server refuses reaches the page with the server's message.
- **Depends on:** none.
- **Touches:** `apps/web/src/api/missions.ts`, `apps/web/test/fake-server.ts`, `apps/web/test/missions/page.test.tsx`.
- **Steps:**
  1. Add `MissionRefusedError` and one private helper that turns a `409` body into `WorkspaceBusyError` or `MissionRefusedError`; use it in `stop`, `retry`, `answer`, `dismiss`, `resume` and the Side Slot actions, replacing the two hand-written copies in `resume` and `sideSlotAction`.
  2. Give `FakeHome` a way to make the next action on a Mission answer `409 { reason, message }` (the Mission handlers have none today).
  3. Tests: a refused Stop and a refused answer show the server's message in the toast of the full view.
- **Verify:** `mise run check`. The new tests fail before step 1 and pass after it.

### Stage 2: The Checkouts route can be registered alone

- **Goal:** a change of structure only: `GET /api/projects/:project/checkouts` lives in its own registering function.
- **Depends on:** none.
- **Touches:** `apps/server/src/routes/checkouts.ts` (new), `routes/projects.ts`, `app.ts`.
- **Steps:**
  1. Move the handler unchanged into `registerCheckoutRoutes(app, ctx)`.
  2. Call it in `buildApp` beside `registerProjectRoutes`.
- **Verify:** `mise run check`; `apps/server/test/projects.test.ts` and `missions.test.ts` pass untouched.

### Stage 3: Two doors and the own-pages hook

- **Goal:** the server answers on two ports; the door of the Remote holds only what a Remote may do; both doors accept requests only from the system's own pages.
- **Depends on:** Stage 2.
- **Touches:** `apps/server/src/own-pages.ts` (new), `app.ts`, `serve.ts`, `static.ts`, `apps/server/package.json`, `apps/server/test/helpers.ts`, `apps/server/test/doors.test.ts` (new), `apps/server/test/missions.test.ts` (the second `buildApp` call).
- **Steps:**
  1. Write `registerOwnPages` by the table in "Interfaces and Contracts".
  2. Rework `buildApp`: build the services and the context once (the registry listener that feeds the transcripts and the event hub is added once), then the two instances by the table of the doors. Remove `cors` and the dependency; run `pnpm install` so the lock follows.
  3. Give the door of the Remote a not-found handler that answers `404 { reason: 'not_found' }` when no page is registered.
  4. Rework `registerStatic` to take `StaticPage`; the door of the Remote asks for `remote.html`, which does not exist until Stage 8, so there it registers nothing yet.
  5. `serve.ts`: read `SUPTRON_REMOTE_PORT` (default 4778, a named constant beside `DEFAULT_PORT`), listen on both, log both addresses, close both on a signal. Refuse to start with a clear message when the two ports are the same.
  6. `testServer` returns `remote` and closes both instances in `cleanup`; so does the test in `missions.test.ts` that builds a second application.
  7. `doors.test.ts`, with `inject`:
     - door of the Remote, marked `same-origin`: `GET /api/missions` works; `GET /api/units`, `GET /api/projects`, `PUT /api/units/x`, `POST /api/open`, `GET /api/fs/stat`, `POST /api/export`, `GET /api/health` answer 404;
     - door of the Remote, no mark, `cross-site`, `same-site`, `none`: `GET /api/missions` answers 403;
     - full door, `Host: base.example.ts.net`: `GET /api/missions` and `GET /` answer 403;
     - full door, local `Host`, no mark: passes; marked `cross-site` or `same-site`: 403;
     - both doors: the response carries `frame-ancestors 'none'`.
- **Verify:** `mise run check`. Then `mise run dev:server` and, from a terminal: `curl -i http://127.0.0.1:4777/api/missions` gives 200; `curl -i http://127.0.0.1:4778/api/missions` gives 403; `curl -i -H 'Sec-Fetch-Site: same-origin' http://127.0.0.1:4778/api/missions` gives 200; the same header on `http://127.0.0.1:4778/api/units` gives 404; `curl -i -H 'Host: example.com' http://127.0.0.1:4777/api/missions` gives 403. `mise run dev` still shows the full view working through Vite.

### Stage 4: The start options

- **Goal:** the one narrow route the Start screen reads.
- **Depends on:** Stage 3.
- **Touches:** `apps/server/src/routes/start-options.ts` (new), `app.ts`, `apps/server/test/start-options.test.ts` (new).
- **Steps:**
  1. Write `registerStartOptionsRoutes(app, ctx)`: load the configuration through `ctx.config.load()` and map it to the shape of "Interfaces and Contracts".
  2. Register it on both doors.
  3. Test with `testServer({ projects: [...] })` holding a repository Project, a Project without a folder and an invalid Assembly: the answer equals the expected literal exactly (`toEqual`), so a Profile field or a path would fail it; the invalid Assembly is absent; the route answers on the door of the Remote with the mark.
- **Verify:** `mise run check`.

### Stage 5: A heartbeat a page can see

- **Goal:** the event stream sends `ping` as an event.
- **Depends on:** none (lands after Stage 3 to keep the server's changes in order).
- **Touches:** `packages/runtime/src/events/mission-event.ts`, `apps/server/src/sse.ts`, `apps/server/test/missions.test.ts`, `docs/api.md` (the one sentence about the heartbeat).
- **Steps:**
  1. Add `EVENT_STREAM_HEARTBEAT_MS` to the runtime; `EventHub` takes its default from it and `HEARTBEAT_MS` in `sse.ts` goes.
  2. Send `event: ping\ndata: {}\n\n`.
  3. `readSse` must not count a `ping` as a Mission event: `testServer` sets the heartbeat to 50 ms, so without this the existing SSE test breaks. Make it collect the names of the events it skips.
  4. Test: a stream left open for a few heartbeats delivers `ping` events.
- **Verify:** `mise run check`. `curl -N http://127.0.0.1:4777/api/events` shows `event: ping` every 15 seconds.

### Stage 6: The live connection recovers by itself

- **Goal:** the adapter notices a dead stream, reconnects by itself and on the return to the screen; the views load again by one rule and retry a failed load. The full view gets all of it.
- **Depends on:** Stage 5.
- **Touches:** `features/missions/live/` (`LiveEvents.ts`, `EventSourceLiveEvents.ts` new, `reload-on-reopen.ts` new, `useLiveMission.ts`, `LiveEventsProvider.tsx`, `index.ts`), `features/missions/MissionsProvider.tsx`, `src/main.tsx` (the import), `apps/web/test/missions/live-events.test.ts` (new), `page.test.tsx`, `list.test.tsx`.
- **Steps:**
  1. Move `EventSourceLiveEvents` into its own file and rebuild it by the contract of "The live connection". `LiveEvents.ts` keeps the port, `eventsUrl` and `FakeLiveEvents` unchanged.
  2. Write the views' rule once in `reload-on-reopen.ts` and use it in `useLiveMission` and in `useLiveMissions` of `MissionsProvider`, replacing the two `wasClosed` refs.
  3. `live-events.test.ts` against a fake source and fake timers: `connecting` then `open`; an error gives `closed` and a new attempt after `RECONNECT_MS`; silence for `STALE_AFTER_MS` does the same while `ping` events keep the stream alive; an attempt that never opens is given up; the page becoming visible reopens at once; a Mission stream reopens after the last delivered `seq`; unsubscribing leaves no timer and no listener.
  4. Tests of the rule: a list whose first load fails appears after the retry; a Mission page loads again on a second `open` without a `closed` between.
- **Verify:** `mise run check`. By hand with `mise run dev` and a Mission open in the full view: stop the server, the banner "Connection lost" appears within seconds; start it again, the banner goes and the page shows the current state without a reload.

### Stage 7: The picture says where the work came back from

- **Goal:** `SlotPiece.returnedFrom`.
- **Depends on:** none.
- **Touches:** `features/missions/picture/types.ts`, `mission-picture.ts`, `apps/web/test/missions/reducers.test.ts`.
- **Steps:**
  1. Compute the field in `slotPiece` from the Assembly's Loops and the Slot records.
  2. Check how the clock (`page/MissionClock.tsx`) and the Universe (`features/universe/objects/slot-object.ts`) compare a piece: a new array on every picture must not make them redraw. They already hold the arrays `subPilots` and `sideSlots`; treat the new field the same way.
  3. Tests: no Loop fired gives an empty list; a fired Loop names the looping Slot on its target; two Slots looping to one are both named; a later Loop that sets an inner count back to zero removes the inner Slot from the list.
- **Verify:** `mise run check`; the full view of a demo Mission looks as before.

### Stage 8: The Remote opens: entry, shell, router, Missions screen

- **Goal:** the first working Remote: its page, the shell with "the Base cannot be reached", and the Missions screen, live.
- **Depends on:** Stages 3 and 6.
- **Touches:** `apps/web/remote.html`, `apps/web/vite.config.ts`, `apps/web/package.json`, `mise.toml`, `eslint.config.js`, `apps/web/src/remote/` (`main.tsx`, `router.tsx`, `RemoteShell.tsx`, `missions/MissionsScreen.tsx`), `apps/server/src/app.ts` (the page of the door), `apps/web/test/remote/`.
- **Steps:**
  1. `remote.html`: like `index.html`, with `viewport-fit=cover` in the viewport and the script `/src/remote/main.tsx`.
  2. `vite.config.ts`: both pages as build inputs. In the mode `remote`: port 5174 (strict), `/api` proxied to `http://127.0.0.1:4778`, and a small plugin in this file that answers every page address of the dev server with `remote.html`. The two proxy targets are named constants. Add the script `dev:remote` (`vite --mode remote`) and the mise task `dev:remote`.
  3. `eslint.config.js`: a block for `apps/web/src/remote/**` and `apps/web/test/remote/**` with `no-restricted-imports` by the "may not import" list of the Module Map. ESLint replaces, not merges, the options of a rule between blocks, so repeat the `three` pattern in this block. Add a second block that forbids importing `src/remote` from the rest of `apps/web/src`.
  4. `router.tsx`: `createRemoteRouter(queryClient, history?)` in the shape of `createAppRouter`; this stage registers `/`, a Mission route that renders a placeholder, and the not-found page.
  5. `main.tsx`: the provider order of `src/main.tsx` (`QueryClientProvider`, `LiveEventsProvider` with `new EventSourceLiveEvents()`, `MissionsProvider`, `TooltipProvider`, `RouterProvider`, `Toaster`), with `useSyncAppearance`.
  6. `RemoteShell.tsx` from `useMissionsState()`: connection `closed` shows only "The Base cannot be reached. Trying again…"; not loaded yet shows a loading state; otherwise the screen. The screens are not mounted in the first two cases.
  7. `MissionsScreen.tsx`: the groups of `useMissionGroups()` in the order needs you, running, finished. A row is a link to the Mission and shows the title (`taskName`), the state (`StateBadge` with the note), Project and Assembly, the current Slot while the Mission is not over, the cost (`CostLabel`) and the start (`RelativeTime`). A "Start a Mission" action links to `/start` (the screen comes in Stage 13). An empty list says so. No sideways scrolling at 360 px.
  8. The door of the Remote registers its page: `{ page: 'remote.html', hidden: ['/index.html'] }`. Add to `doors.test.ts`, with a temporary folder holding the two files as `webDist`: the door of the Remote answers `/`, `/hangar` and `/index.html` with the page of the Remote; the full door answers `/` and `/missions/x` with the page of the full view.
  9. `test/remote/render-remote.tsx` (`renderRemote(route, live)`) and `missions.test.tsx`: Missions that wait for the Commander stand first; a row shows its facts; an event of the global stream changes a row; status `closed` replaces the screen with the message and `open` brings the screen back with a fresh list.
- **Verify:** `mise run check`. `mise run demo` with `mise run dev:remote` beside it: `http://localhost:5174` shows the demo Mission and follows it; `http://localhost:5174/hangar` shows "This page isn't here". `mise run build`, then check that `apps/web/dist` holds `index.html` and `remote.html` and that no script `remote.html` loads imports the three.js chunk. `mise run start`: `http://127.0.0.1:4778` is the Remote, `http://127.0.0.1:4777` the full view.

### Stage 9: The Commander tries the stream through the network (stop)

- **Goal:** answer the first open question of the DESIGN before more is built on the stream.
- **Depends on:** Stage 8.
- **Touches:** nothing, unless the trial fails.
- **Steps:**
  1. Stop and ask the Commander to do the following on the Base: `mise run build`, then `pnpm --filter @suptron/server demo` (or `mise run start` with a real Mission), then `tailscale serve --bg 4778`.
  2. On the phone, inside the private network, open the HTTPS name of the Base: the Missions screen appears and the demo Mission's row changes as the Mission moves, without a noticeable delay against the full view at the Base.
  3. A second look: `tailscale serve --bg 4777` (the wrong port) gives a refusal on the phone, not the full view. Then `tailscale serve reset` and publish 4778 again.
- **Verify:** the Commander's word. If events arrive late or in bursts, do not go on: report what was seen; the fallback the DESIGN names (an own reader of the stream on `fetch` behind the same port) is a decision for the Commander, not for the implementer.

### Stage 10: The Mission screen: header, signal and the Assembly as a list

- **Goal:** screen 2 without panels: where the Mission is, what it needs, and the actions on the Mission.
- **Depends on:** Stages 1, 7 and 8.
- **Touches:** `src/remote/panel-address.ts`, `src/remote/mission/` (`MissionScreen.tsx`, `MissionHeader.tsx`, `SignalCard.tsx`, `AssemblyList.tsx`, `signal.ts`), `router.tsx`, `test/remote/`.
- **Steps:**
  1. `panel-address.ts` and the route `/missions/$missionId` with its validated search; pure tests for both directions and for a panel the Assembly does not have.
  2. `MissionScreen.tsx`: `useLiveMission(missionId)`, `missionPicture(state)`, `usePageTitle`. Loading shows a skeleton; an absent Mission says "This Mission is gone" with a link to `/`. The component is keyed by the Mission id, as `MissionPage` is in `src/router.tsx`.
  3. `MissionHeader.tsx`: title, state, position ("Slot 3 of 5"), cost so far, and a menu holding Stop (while the Mission is not over; asks for confirmation through `components/confirm-dialog`) and Dismiss (when Completed or Stopped; then goes to `/`). A refusal is a toast with its reason.
  4. `signal.ts` with pure tests, and `SignalCard.tsx`: a Human Checkpoint and Needs Attention name their Slot and are a link to that Slot's panel; Stopped shows its reason ("interrupted" included) and Resume when the Mission can be resumed; Waiting for usage shows `formatResetTime`; a Completed Mission shows the result card with the link to the Pull Request where there is one and a link to the panel of the Core. A running Mission has no card.
  5. `AssemblyList.tsx` from the picture only: the Core first, then every Slot in order. A done Slot is one line; the current Slot is unfolded with the live row (`LiveRow`), its Attempt when above one, the round and the limit of its Loop (`loopBadge`), its Sub-pilots and Side Slots with their states; later Slots are dimmed. Every Slot shows its Attempt count above one, that it was passed by, its Loop round, `returnedFrom`, and that it is an Exit Point. Every row, Sub-pilot and Side Slot is a link that sets the panel in the address.
  6. Until Stage 11 the place of the panel shows nothing on a phone and a placeholder on a wide screen.
  7. `mission.test.tsx` over the fixtures `waiting`, `attention`, `stopped`, `interrupted`, `completed`, `running`: the header, the right card for each state, the list with the current Slot unfolded, Stop asking for confirmation and sending the request, a refused Stop showing its reason, Dismiss leading to the list, an event changing the list without a reload, no text field on the screen.
- **Verify:** `mise run check`. With the demo and `mise run dev:remote`, at a phone width in the browser's device mode: the screen reads top to bottom without sideways scrolling, and the current Slot follows the Mission.

### Stage 11: The panels

- **Goal:** everything behind a tap: the transcript of a Slot, of a Sub-pilot, the Side Slot, the Core; side by side on a wide screen.
- **Depends on:** Stage 10.
- **Touches:** `src/remote/mission/` (`MissionPanel.tsx`, `SlotPanel.tsx`, `CorePanel.tsx`, `MissionScreen.tsx`), `test/remote/mission.test.tsx`.
- **Steps:**
  1. `MissionPanel.tsx` picks by the selection: a Slot gives `SlotPanel`; a Sub-pilot gives `TranscriptView` with `agent`; a Side Slot gives `SideSlotView`; the Core gives `CorePanel`. On a phone it has a top bar with the name of what is shown and "back" (the history's back).
  2. `SlotPanel.tsx`: `TranscriptView` for the Slot, filling the height, with room at the bottom for the forms of Stage 12. Pass the reducer's `dispatch` so that sections open and close.
  3. `CorePanel.tsx`: the tabs "Mission" (`MissionLevelView`) and "Transcript" (`TranscriptView` for `CORE_SLOT_NAME`).
  4. `MissionScreen.tsx` lays out by the table "Which panel is shown", with one tree of components.
  5. Tests, with `matchMedia` stubbed for each width: on a phone an address without a panel shows no transcript, a tap on a Slot shows its panel and the list is gone, the history's back returns to the list; a new Human Checkpoint does not open a panel by itself; on a wide screen the panel of the current Slot is shown without a tap and moves on when the Mission moves on, and stays when the Commander picked another; a restarted Mission says its transcript was lost; a Side Slot's Stop and Run again send their requests.
- **Verify:** `mise run check`. With the demo: on a phone width, tap a Slot, read the live transcript, go back; on a wide window the panel follows the current Slot.

### Stage 12: Answering and Retry

- **Goal:** the two cases in which the Commander writes to a Slot.
- **Depends on:** Stages 1 and 11.
- **Touches:** `features/missions/panel/QuestionTab.tsx` (export `Draft`), `src/remote/mission/` (`AnswerForm.tsx`, `RetryForm.tsx`, `AttentionSummary.tsx`, `SlotPanel.tsx`), `test/remote/mission.test.tsx`.
- **Steps:**
  1. `AnswerForm.tsx`, at the bottom of the panel of the Slot that asked while the Mission waits for the Commander: one question at a time with its options, their descriptions and a field for an own answer; forward and back between questions; Send only when every question has an answer; the answers are built by `answersOf` and sent together with `missionsApi.answer`. A refusal stands in the form with its reason.
  2. `AttentionSummary.tsx`, at the end of the panel of the Slot concerned while the Mission is in Needs Attention: the cause (`CAUSE_LABELS`), the Core's explanation (`Markdown`), the failed Checks (`summarizeCheck` and the detail), the content `AttentionTab` shows at the Base.
  3. `RetryForm.tsx` below it: an optional note and Retry (`missionsApi.retry`). A refusal stands in the form.
  4. The forms stay reachable with the phone's keyboard open (the panel's bottom area, not a fixed overlay over the transcript's end).
  5. Tests: two questions come one at a time and are sent as one request with both answers; Send is off until both are answered; an own answer wins over an option; a refused answer (answered at the Base meanwhile) shows the server's reason; Retry sends its note; Retry without a note works; neither form appears in the panel of another Slot or in another state.
- **Verify:** `mise run check`. With a real or scripted Mission at a Human Checkpoint: the signal, one tap, the question under the transcript, the answer, and the Mission goes on in the Remote and in the full view at the same time.

### Stage 13: Starting a Mission

- **Goal:** screen 3.
- **Depends on:** Stages 4 and 8.
- **Touches:** `apps/web/src/api/missions.ts`, `api/types.ts`, `api/queries.ts`, `src/remote/start/StartScreen.tsx`, `router.tsx`, `apps/web/test/fake-server.ts` (the handler of `/api/start-options`), `test/remote/start.test.tsx`.
- **Steps:**
  1. `missionsApi.startOptions()` and `useStartOptions()`; `mayAskCommander` optional in `StartMissionRequest` (the server already treats it so; the full view keeps sending it).
  2. `StartScreen.tsx`: Project, then Assembly (only those of the Project), Task as typed text or as a path on the Base, a Checkout when the Project's Workspace is `repository` (`useCheckouts`; a busy one is disabled and named by the title of its Mission through `useMissionSummary` and `missionTitle`), title, Work Item ID. Validate with the rules of `features/missions/start/schema.ts`. Nothing is prefilled from an earlier start and nothing is stored; the path is not checked while it is typed; there are no "may ask the Commander" switches.
  3. Start is `missionsApi.start` without `mayAskCommander`. A refusal with fields (`MissionValidationError`) stands at each field, and at the form for `assembly`, `workspace` and `outerFolders`; a busy Checkout (`WorkspaceBusyError`) stands at the Checkout and the list of Checkouts is read again; a busy folder stands at the form. On success go to the new Mission.
  4. Tests: a Project without a repository shows no Checkout; a busy Checkout is named and cannot be picked; a missing path comes back at the Task field; a start without a title sends no title and no `mayAskCommander`; after a start the Mission screen opens; `localStorage` is empty afterwards.
- **Verify:** `mise run check`. With the demo home and `mise run dev:remote`: start a Mission from the Remote and watch it appear in the full view.

### Stage 14: The home screen, with placeholder icons

- **Goal:** the Remote can be added to the home screen of a phone and opens full screen.
- **Depends on:** Stage 8.
- **Touches:** `apps/web/public/remote.webmanifest`, `apps/web/public/icons/` (192 px, 512 px, and 180 px for Apple), `apps/web/remote.html`, the Remote's layout.
- **Steps:**
  1. The manifest: `name` "Suptron Remote", `short_name` "Suptron", `display: standalone`, `start_url` and `scope` `/`, background and theme colours from the tokens of `@suptron/ui`, the two icons.
  2. Placeholder icons: flat squares in the theme colour with a letter. They are replaced in Stage 16.
  3. `remote.html`: the manifest link, the Apple touch icon, `apple-mobile-web-app-capable`, `apple-mobile-web-app-title`, `theme-color`. `index.html` gets none of it.
  4. Keep the header and the bottom forms clear of the phone's safe areas (`env(safe-area-inset-*)`).
- **Verify:** `mise run check`; `mise run build` puts the manifest and the icons into `apps/web/dist`; `http://127.0.0.1:4778/remote.webmanifest` answers under `mise run start`; Chrome's Application panel shows the manifest without errors.

### Stage 15: The documents

- **Goal:** the Commander can publish, take back and install the Remote from the README; the API document describes the two doors.
- **Depends on:** Stages 3 to 14.
- **Touches:** `README.md`, `docs/api.md`, the status lines of `docs/adr/0019` to `0022`, the status of `DESIGN.md` and `SPEC.md`.
- **Steps:**
  1. README, a new section "Remote" after "First Mission": what it is in two sentences; publishing (`tailscale serve --bg 4778`, with MagicDNS and HTTPS certificates enabled, and the note that the machine's name becomes public in the certificate ledger); taking back (`tailscale serve reset`); adding to a phone (Safari's "Add to Home Screen", Chrome's "Install"); a clear warning never to publish either port through a public tunnel (`tailscale funnel`) and never to publish the full port; that the Remote works only while the Base is awake. Add `SUPTRON_REMOTE_PORT` to the environment table, `dev:remote` to the tasks table, and the second port to the repository layout line.
  2. `docs/api.md`: the two doors and which routes each holds; the own-pages rule and its two refusals; `GET /api/start-options`; the `ping` event; that the `curl` examples work on the full door only.
  3. Set the status lines of the four ADRs and of the DESIGN to "implemented".
- **Verify:** `mise run check` (the format check covers Markdown). Every command in the new README section is one that was run in Stage 9 or 16.

### Stage 16: The Commander's devices and the icon (stop)

- **Goal:** answer the second open question of the DESIGN, and choose the icon.
- **Depends on:** Stages 12 to 15.
- **Touches:** `apps/web/public/icons/`; the constants of the watchdog if the trial asks for it.
- **Steps:**
  1. Stop and ask the Commander to open the published Remote on their iPhone: add it to the home screen, open it from there (full screen, no browser bars), answer a Human Checkpoint with one hand.
  2. Lock the phone for a few minutes while a Mission runs, then return: the screen shows the current state within seconds and without a reload. Put the Base to sleep: the Remote says the Base cannot be reached; wake it: the Remote comes back by itself.
  3. The same look in Chrome on Android and on the second laptop, if at hand.
  4. The Commander chooses the icon; replace the placeholders.
- **Verify:** the Commander's word. If the stream does not come back after sleep, report what was seen: tuning `STALE_AFTER_MS` and `RECONNECT_MS` is the implementer's, replacing the adapter is the DESIGN's "revisit" and the Commander's decision.

## Risks and Rollback

| Risk | How it shows | Way out |
| --- | --- | --- |
| The hook refuses something the full view needs (a download by a link, a tool on the Base). | A 403 at the Base after Stage 3. | The rules are one table in `own-pages.ts`; loosen the one that bites, with a test. Rollback: revert Stage 3, which nothing before Stage 8 depends on except Stage 4. |
| A test client sends `Sec-Fetch-Site` by itself (Node's `fetch` in `readSse`). | The SSE test fails with 403 after Stage 3. | It talks to the full door from `127.0.0.1`; set the header it needs in the helper, do not weaken the hook. |
| The `ping` event is read as a Mission event. | The existing SSE test fails in Stage 5. | Step 3 of Stage 5. The web adapter listens to `ping` by name, so `onmessage` never sees it. |
| The adapter and the browser both reconnect. | Two streams per subscription, events twice. | The adapter closes the `EventSource` on every error before it schedules its own attempt; the adapter's test counts the created sources. |
| Reopening on every return to the screen is noticeable at the Base. | A flicker of the Mission page when the tab comes back. | `init` keeps the panel and the open sections; if something still jumps, fix it in `initMissionPage`, not by dropping the reopening. |
| The new array in the picture makes the Universe redraw on every event. | Dropped frames in the Universe after Stage 7. | Step 2 of Stage 7. Rollback: revert Stage 7; only Stage 10 reads the field. |
| `useIsMobile` answers "wide" for the first frame. | On a phone the panel of the current Slot flashes when a Mission opens. | Read the width before the first paint inside the Remote (a hook of its own beside the screen, same 768 px); do not change `@suptron/ui`. |
| The stream is buffered by the network proxy. | Stage 9. | Stop there; see Stage 9. |
| iOS keeps the stream silent after sleep in spite of the watchdog. | Stage 16. | Tune the two constants; otherwise the DESIGN's "revisit". |
| The Remote drifts into the full view's code. | `mise run lint` fails. | Build the part in `src/remote/`; never relax the rule. |

Stages 8 to 14 add files and one route registration and can be reverted one by one without touching the full view. Stages 1, 3, 5 and 6 change what the full view runs on: each has its own tests and its own check by hand, and each can be reverted alone in reverse order.

## Out of Scope

- Notifications, Web Push and a service worker.
- Keeping the transcript over a restart of the Base.
- A login, a token, a configured address for the door of the Remote, a setting for another host.
- Any code that knows Tailscale or looks for a public tunnel.
- A new application `apps/remote` or a shared package for the Mission code.
- The Universe and the clock in the Remote.
- The "may ask the Commander" switches, the check of a Task path while typing, and a remembered Checkout in the Remote.
- Uploading Task documents and browsing the folders of the Base.
- A history of dismissed Missions; the time each Slot took.
- Changes to the look or the layout of the full view, beyond the two named in the rules.
- Browser end-to-end tests.
- A change of `@suptron/ui`.
