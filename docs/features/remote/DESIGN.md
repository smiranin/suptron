# Remote: Design

**SPEC:** ./SPEC.md
**ADRs:** ../../adr/0018-one-picture-model-for-every-view.md, ../../adr/0019-a-remote-is-a-window-into-a-base.md, ../../adr/0020-private-network-instead-of-a-login.md, ../../adr/0021-two-doors-in-one-process.md, ../../adr/0022-own-pages-by-the-browsers-mark.md
**Status:** draft

## Summary

The server keeps its one process and opens a second listener: the door of the Remote. Both doors listen on `127.0.0.1`. The full door is what exists today. On the door of the Remote only the routes of Missions, the stream of events, the list of Checkouts, one narrow route for the Start screen and the page of the Remote are registered. The editors, Export, Import, "open in editor" and the check of a path on disk are not registered there, so from the network they do not exist. The Commander publishes the port of the Remote inside the private network with a command of the network product; the system knows nothing about that product.

The server accepts requests only from its own pages by the mark the browser puts on every request (`Sec-Fetch-Site`). The door of the Remote requires `same-origin`; the full door requires a local `Host` and refuses what the browser marked as foreign. There is no token and no configured address.

The Remote itself is a second entry of the existing web application `apps/web`: its own page, its own router, three screens. It uses the same reducer of the Mission page, the same picture model, the same live connection and the same Missions client as the full view, and reuses the transcript and its neighbours as they are. Its layout, its forms for an answer and a Retry, and its navigation are its own. Which panel is open is part of the address, so the "back" of a phone closes the panel.

Why this shape: the line between the full system and the Remote has to be real (ADR-0019), and a route that is not registered cannot be called. Once the line stands on the server, the web side can stay simple: one application, no shared package, nothing moved.

## Context

The work is mixed.

- **Addition:** the Remote (three screens) and its door on the server.
- **Small rework:** the server gets the "own pages" check it never had, and the live connection gets a watchdog that both views use.

The stack:

- Node 26.10, TypeScript 6 (strict, ESM), pnpm monorepo. Packages export their TypeScript sources; only `apps/web` has build output. Production runs the server through `tsx`.
- **Server** (`apps/server`): Fastify 5 with `@fastify/static` and `@fastify/cors`. Routes are plain functions `registerXxxRoutes(app, ctx)`; services are classes; dependencies are passed by hand through `buildApp(options)` into one `ServerContext`. Request bodies are checked with zod inside the handlers.
- **Runtime** (`packages/runtime`): the domain, the `MissionRegistry`, the events. `@suptron/runtime/browser` is the browser-safe entry the web application imports.
- **Web** (`apps/web`): React 19 function components and hooks, Vite 8 (single page today), TanStack Router (code-based), Tailwind 4, shadcn/Radix components from `@suptron/ui`. No global state library: the Mission page is a pure reducer in `useReducer`; state gives the picture model, the picture model gives the views (ADR-0018). Missions data is plain promises plus SSE; react-query serves only the configuration.
- **Tests:** Vitest 5; `node` for the server, `jsdom` with Testing Library and msw for the web. No browser end-to-end tests.

Idioms the design relies on: composition by registering functions on a Fastify instance; a port with adapters for the live connection (`LiveEvents`); pure functions for state and for the picture; one-way data flow.

## Current State

**Server**

- `apps/server/src/serve.ts`: `app.listen({ host: '127.0.0.1', port })`, port from `SUPTRON_PORT` (default 4777). The host is not configurable.
- `apps/server/src/app.ts`: `buildApp` creates Fastify, registers `cors` with `origin: true`, builds the services and the `ServerContext`, registers every route group under `/api`, then the static files. There is no `onRequest` hook, no check of `Host` or `Origin`, no error handler.
- `apps/server/src/static.ts`: serves `apps/web/dist`; `GET /` and every GET outside `/api/` answer `index.html`.
- `apps/server/src/routes/missions.ts`: list, start, detail, stop, resume, retry, answer, dismiss, stop and run of a Side Slot, and `GET /api/events`. Refusals: a `MissionStateError` gives `409 { reason, message }`, `not_found` gives 404, a busy Workspace gives `409 { reason: 'workspace_busy', missionId }`, a start that cannot happen gives `400 { issues: [{ field, message }] }`.
- `apps/server/src/routes/projects.ts`: `GET /api/projects` returns every Project with its whole Profile and its Assemblies; `GET /api/projects/:project/checkouts` returns `[{ path, branch, isMainWorktree, busyMissionId }]`. Both live in one registering function with the editor routes.
- `apps/server/src/routes/tools.ts`: `POST /api/open` (open in editor), `GET /api/fs/stat` (any absolute path), `GET /api/git/remote-defaults`.
- `apps/server/src/sse.ts`: `EventHub`. One endpoint, two modes: with `?mission=<id>` every event of that Mission, replayed from `after` or `Last-Event-ID` out of a buffer of 5000 events, with a `resync` event when the gap is too old; without it the global stream, filtered, with no replay. The heartbeat is an SSE comment (`: ping`) every 15 s, which a page cannot see.
- `apps/server/src/transcript-store.ts`: the transcript lives in memory only.

**Web**

- `apps/web/index.html` and `src/main.tsx`: one entry. `src/router.tsx`: every page imported statically. three.js is a lazy chunk reached only from `features/missions/page/MissionPictureArea.tsx`; ESLint forbids importing `three` outside `features/universe`.
- `features/missions/model/`: `reduceMissionPage`, `applyMissionsListEvent`, selectors (`groupMissions`, `liveRow`, `needsYou`, `formatResetTime`, `CAUSE_LABELS`). Pure, no React.
- `features/missions/picture/`: `missionPicture(state)` gives `MissionPicture` (the Core piece and one piece per Slot with state, current, marker, attempts, skipped, cost, Sub-pilots, Side Slots, Loop, Exit Point). Pure. Selection is not part of it.
- `features/missions/live/`: the port `LiveEvents` with `EventSourceLiveEvents` (one `EventSource` per subscription, reconnection left to the browser) and `FakeLiveEvents` for tests; `useLiveMission(id)` loads the detail, subscribes after its `seq`, and loads again on `resync` and on `open` after `closed`.
- `features/missions/MissionsProvider.tsx`: the list of Missions for the whole application, fed by the global stream.
- `features/missions/panel/`: `TranscriptView` (sections per execution, follows its end through `useAutoScroll`), `entries/`, `LiveRow`, `QuestionTab` (all questions at once; exports the pure `answersOf`), `AttentionTab`, `SideSlotView`, `MissionLevelView` (exports `SlotsTable` and `SideSlotsTable`). All take the state through props and none reads a global store. Tied to the layout of the Base: only `SidePanel` (drag, collapse, `localStorage`) and the picture area.
- `features/missions/start/StartMissionDialog.tsx`: started from a known Project and Assembly; loads the Project, its Checkouts, the Assembly and the Units (for the "may ask the Commander" switches); checks the Task path while typing through `/api/fs/stat`; remembers the last Checkout and path in `localStorage`.
- `api/client.ts` and `api/missions.ts`: relative URLs, typed errors by status.
- Nothing for a phone's home screen: no manifest, no icons, no service worker.

**Limits the work must overcome**

- Every route is reachable by whoever reaches the port, and any site may call the API.
- A page cannot see the heartbeat, and on iOS an `EventSource` can go silent after the phone slept without reporting an error (WebKit bug 282526, no recorded fix).
- When the proxy answers with an error because the system is down, an `EventSource` gives up for good; the present adapter does not reconnect by itself.
- A failed first load of the list or of a Mission is only written to the console.

**Facts about the network and the browsers** (looked up on 2026-11-30)

- `tailscale serve --bg <port>` publishes a local HTTP port under the HTTPS name of the machine inside the tailnet and survives restarts; `tailscale serve reset` removes it. It needs MagicDNS and HTTPS certificates enabled; the machine's name becomes public in the certificate ledger.
- The proxy connects to the backend from `127.0.0.1` and passes the `Host` the device asked for. Read from the source of Tailscale, not from its documentation.
- The proxy is Go's reverse proxy, which flushes `text/event-stream` after every write. Read from the source; not tried live.
- `tailscale funnel` publishes a port to the public internet; it is off until a node attribute in the network's policy allows it.
- `Sec-Fetch-Site`: `same-origin`, `same-site`, `cross-site`, `none`; a page cannot set it; sent only to trustworthy addresses (HTTPS and the local names). Safari 16.4, Chrome 76, Firefox 90.
- Home screen: iOS opens a page full screen when its manifest says `display: standalone` (and by default from iOS 26); a service worker is needed neither on iOS nor for the menu install of Chrome on Android.
- The Commander's other project, the Dojo, is published the same way: a server on `127.0.0.1`, `tailscale serve`, a warning in the README against a public tunnel, a manifest without a service worker.

## Design Decisions

### The door of the Remote is a second listener in the same process

- **Decision:** the server opens a second Fastify instance on a second port of `127.0.0.1`. Both instances are built from the same `ServerContext`. On the door of the Remote only the Mission routes, the event stream, the Checkouts list, the narrow Start route and the page of the Remote are registered. The full door refuses a `Host` that is not a local name, on its pages and on its API.
- **Why:** a route that is not registered does not exist; no condition has to hold for the editors to stay closed. The `Host` check on the full door makes "whatever command the Commander uses" true.
- **Rejected:** one listener that tells the caller by headers (the proxy connects from `127.0.0.1`, so the line would rest on a check every route must pass); a second process (the Missions live in the memory of the first).
- **Revisit when:** the Remote has to run on another machine than the Missions.
- **ADR:** [0021](../../adr/0021-two-doors-in-one-process.md)

### Own pages are told by the browser's mark

- **Decision:** one request hook, shared by both doors, with a strictness per door. The door of the Remote accepts an API request only with `Sec-Fetch-Site: same-origin`. The full door refuses a request marked as foreign and lets a request without the mark pass when its `Host` is local. The `cors` registration is removed. Both doors send `frame-ancestors 'none'`.
- **Why:** it meets the requirement with nothing to configure and nothing the system has to know about the network. The full door stays usable with `curl`, as the README shows.
- **Rejected:** a configured address checked against `Host` and `Origin` (a setting to keep in step with the network's names; can be added later in the same hook); a token (a login under another name).
- **Revisit when:** a browser the Commander uses does not send the mark, or the system has to be reachable without the private network.
- **ADR:** [0022](../../adr/0022-own-pages-by-the-browsers-mark.md)

### The Remote is a second entry of `apps/web`

- **Decision:** the Remote lives in `apps/web` as a folder of its own with its own page, its own entry and its own router. It imports the model, the picture, the live connection, the Missions client and the reusable panel parts where they are. A lint rule keeps the Remote from importing the editors, the Universe and the full view's pages. The door of the Remote answers every page address with the page of the Remote.
- **Why:** the security line already stands on the server, and the code of the full view is public anyway, so a separate application would buy tidiness only, at the price of moving files, their imports and a test harness of a thousand lines.
- **Rejected:** a new application `apps/remote` with a shared package for the Mission code (the cleaner boundary, not needed once the door is separate).
- **Revisit when:** the Remote grows its own dependencies or its own release rhythm. Moving it then is moving files: the model and the picture already import nothing from React.

### The live connection keeps `EventSource` and gains a watchdog

- **Decision:** the server sends its heartbeat as an event a page can see. The `EventSource` adapter behind the `LiveEvents` port treats a stream without a heartbeat for longer than a threshold as dead, reconnects by itself (also after the browser gave up), and reconnects when the page returns to the screen. A first successful connection makes the views load their state, as a recovered one does today.
- **Why:** the change stays inside one adapter behind an existing port, and the full view gets the same robustness for free.
- **Rejected:** an own reader of the stream on `fetch` (full control, at the price of our own retry and replay code).
- **Revisit when:** the watchdog proves unreliable on the Commander's phone. The port does not change, so replacing the adapter touches nothing else.

### The open panel is part of the address

- **Decision:** which panel of a Mission is open (the Core, a Slot, a Sub-pilot, a Side Slot) is part of the Mission's address in the Remote. On a phone an address with a panel shows it full screen and the system's "back" closes it. On a wide screen an address without a panel shows the current Slot. The signal card is a link to the panel of the Slot concerned. The Remote does not read the selection the reducer keeps for the full view.
- **Why:** "back" on a phone is a gesture of the system; the address gives it, a reload and the return from sleep without code of our own.
- **Rejected:** the selection in the reducer as at the Base, with a "back" button of our own (the system's gesture would leave the Mission instead of the panel).

### Nothing in the system guards against a public tunnel

- **Decision:** the README says never to publish a door through a public tunnel; the code does not look for one.
- **Why:** the SPEC says the system is not tied to one network product, and the public tunnel needs two deliberate steps (a policy attribute and another command). The Dojo does the same.
- **Rejected:** refusing requests that carry the tunnel's header of Tailscale.

### No service worker

- **Decision:** the Remote has a manifest and icons and no service worker. Opened cold while the Base cannot be reached, the phone shows its own connection error.
- **Why:** the purpose of the requirement is that an old state is never read as the current one, and that holds. A running Base is the Commander's responsibility, and without it nothing can be done from a Remote anyway. The Dojo does the same.
- **Rejected:** a service worker that keeps only the shell of the page (the Remote could then say "the Base cannot be reached" itself, at the price of managing a stale shell after every update).
- **Revisit when:** notifications are built; Web Push needs a service worker.

## Settled by Convention

- The Remote draws the picture model and uses the reducer of the Mission page; a fact the picture lacks is added to the state at its source (ADR-0018).
- The Mission routes and the event stream are registered on both doors by the same functions; refusals and their reasons are the same.
- The Start screen reads one narrow route: the names of the Projects, the kind of their Workspace, the names of the Assemblies that can be launched. It is registered on both doors, so that in development the Remote works through Vite's existing proxy. `GET /api/projects` and `GET /api/fs/stat` are not on the door of the Remote: the first returns whole Profiles, the second probes any path (SPEC, functional 13 and 21).
- A Task path is not checked while it is typed; a path that does not exist is refused at start with its reason, like every other check.
- The "may ask the Commander" switches are not on the Remote; a Mission starts with the settings of its Assembly (the SPEC does not list them for Start).
- The Remote remembers nothing in the browser, the last Checkout and Task path included (SPEC, constraint "a Remote keeps no state").
- The stack of the Remote is the stack of `apps/web`; no new library.
- Both listeners stay on `127.0.0.1`; the door of the Remote is always open there. Publishing and taking back are commands of the network product, described in the README (ADR-0020). The port of the Remote is set like `SUPTRON_PORT`.
- The mark is checked on `/api` only; pages and files are served without it. The full door checks the `Host` on everything.
- The transcript, the replay by `seq` and `resync` stay as they are.
- The order "Missions that wait for the Commander first" is the existing grouping of the list.
- Phone or laptop is decided by the width of the screen with the threshold `@suptron/ui` already has (768 px); there is one tree of components.
- "The Base cannot be reached" is decided in one place, the shell of the Remote, from the state of the live connection: it shows the message instead of the screens and draws nothing from before. The full view keeps its present banner.
- The transcript, its entries, the live row and the tables of Slots and Side Slots are used by the Remote as they are. The forms for an answer and for a Retry are the Remote's own; the rule that builds an answer is the existing pure function.
- The README gains a section on publishing, taking back and adding to a phone; `docs/api.md` describes the two doors and the narrow route.
- A refused action reaches the page with the server's reason. The Missions client keeps it for every action (today Stop, Retry, an answer and Dismiss lose it), for both views.
- "From which Slot the work came back" is derived in the picture model from the Loops it already holds: a Slot names every Slot whose Loop went back to it at least once in its current count. The state and the server do not change.
- In development the Remote is a mode of the same Vite on a port of its own, with the addresses of production and its `/api` passed to the door of the Remote. The port of the Remote is 4778 by default (`SUPTRON_REMOTE_PORT`).

## Target Architecture

### Modules and Responsibilities

**Server (`apps/server`)**

- **The composition (`serve`, `buildApp`)**: builds the services and the `ServerContext` once and from them two Fastify instances. Owns which route group goes on which door. This is the only place that knows there are two doors.
- **The own-pages hook (new)**: one responsibility, deciding whether a request may enter, from the request's headers and the strictness of its door. Knows nothing about Missions or routes.
- **Mission routes (existing)**: unchanged in behaviour; registered on both doors.
- **Checkouts route (existing, split out)**: today it is registered together with the editor routes of Projects; it has to be registrable alone.
- **Start options route (new)**: reads the configuration through the existing `ConfigService` and returns names and kinds only. Must not return a Profile, an Assembly's content or a path.
- **Static files**: the full door answers page addresses with the page of the full view, the door of the Remote with the page of the Remote. Both read the same build output.
- **`EventHub`**: additionally sends the heartbeat as a visible event. Its buffers stay per process, shared by both doors.

**Web (`apps/web`)**

- **The Remote (new folder, own entry)**: the shell (connection state, "the Base cannot be reached"), the router, the three screens, the panels, the answer and Retry forms, the Start form. Owns its layout and its navigation. Must not import the editors, the Universe, the full view's pages or `SidePanel`.
- **`features/missions/model` and `picture` (existing)**: the state of a Mission and its picture. Unchanged in role; extended at the source if the Remote's list needs a fact they lack.
- **`features/missions/live` (existing)**: the `LiveEvents` port. The `EventSource` adapter gains the watchdog and its own reconnection. The port and `FakeLiveEvents` keep their shape.
- **`features/missions/panel` (existing)**: `TranscriptView`, `entries`, `LiveRow`, the tables and `answersOf` are used by both views and must stay free of either layout.
- **`MissionsProvider` (existing)**: the list for both views.
- **Manifest and icons (new)**: belong to the page of the Remote only.

### Relations and Data Flow

```
 phone / second laptop                       the Base
 ┌──────────────┐  private network   ┌─────────────────────────────────────┐
 │ Remote page  │ ── HTTPS proxy ──▶ │ door of the Remote (127.0.0.1:port2)│
 └──────────────┘                    │   own-pages hook: same-origin only  │
                                     │   Missions, events, Checkouts,      │
 browser on the Base                 │   start options, Remote page        │
 ┌──────────────┐                    ├─────────────────────────────────────┤
 │ full view    │ ─────────────────▶ │ full door (127.0.0.1:port1)         │
 └──────────────┘                    │   own-pages hook: local Host        │
                                     │   everything, full page             │
                                     ├─────────────────────────────────────┤
                                     │ one ServerContext: MissionRegistry, │
                                     │ EventHub, TranscriptStore, config   │
                                     └─────────────────────────────────────┘
```

Inside a view the flow is the one of ADR-0018 and does not change:

```
 events of the server ─┐
                       ├─▶ reducer ─▶ state ─▶ picture model ─▶ list of Slots (Remote)
 intents of the view ──┘                  │                 └─▶ clock, Universe (Base)
                                          └─▶ transcript, tables, forms
 address of the page ─▶ which panel is open (Remote only)
```

An action (answer, Retry, Stop, Resume, Dismiss, a Side Slot, Start) is a plain request; the view changes nothing itself and waits for the events, as today. That is what keeps every open view, at the Base and on every Remote, the same.

### Patterns and Technologies

- **Two Fastify instances over one context**: composition instead of a per-request rule.
- **A request hook** (`onRequest`) for the own-pages check: one function, parameterised by the door.
- **Port and adapter** for the live connection: the watchdog is an adapter concern.
- **Pure reducer and pure picture model**: shared by both views unchanged.
- **Vite with two page entries**: one build, two pages; the lazy three.js chunk stays out of the Remote because nothing in the Remote reaches the picture area.
- **TanStack Router**: a second router for the Remote; the open panel as part of the route.
- **Web app manifest**: `display: standalone`, icons, the Apple meta tags.
- **`tailscale serve`**: only in the README.

## Testing Seams

- **The doors**: `buildApp` and `app.inject`, as in `apps/server/test/missions.test.ts` and `apps/server/test/helpers.ts` (`testServer`). On the door of the Remote: an editor route answers "not found", a Mission route works, a request without the mark or with a foreign one is refused. On the full door: a foreign `Host` is refused on a page and on the API, a request without the mark and with a local `Host` passes.
- **The start options route**: the same harness; the answer holds no Profile field.
- **The heartbeat event**: `apps/server/test/sse.test.ts` and the `readSse` helper in `missions.test.ts`.
- **The Remote's screens**: `apps/web/test/fake-server.ts` (`FakeHome`, `useFakeHome`), `FakeLiveEvents`, the fixtures in `apps/web/test/fixtures/missions/`, in the shape of `apps/web/test/missions/list.test.tsx`, `page.test.tsx` and `start.test.tsx`. A render helper for the Remote's router stands beside `apps/web/test/render.tsx`.
- **State and picture**: pure tests in the shape of `apps/web/test/missions/reducers.test.ts`.
- **The watchdog**: the `EventSource` adapter against a fake `EventSource` and controlled time. There is no prior art: the adapter has no test of its own today.
- **Not covered by automated tests**: the proxy of the network, the home screen of a phone, the behaviour of iOS after sleep. These are checked by hand on the Commander's devices.

## Scenarios

**Answering a Human Checkpoint from a phone.** The phone opens the address of the Base; the proxy hands the request to the door of the Remote, which answers the page (no mark needed for a page). The page loads the list and opens the global stream, both marked `same-origin`. The Mission that waits stands first. A tap opens the Mission: detail, then the stream after its `seq`. The signal card is a link to the panel of the Slot; the transcript ends with the question, the form is at the bottom. The answer is one request; the registry emits `question.answered`; both the phone and the full view at the Base receive it and show the Mission running.

**Starting the next Mission.** The list shows a Mission Completed. Start loads the start options, then the Checkouts of the chosen Project where its Workspace is a repository; busy ones are named by the title of their Mission from the list. The start is the existing request. A busy Checkout or a missing folder comes back as a refusal with its field and reason, shown at that field.

**An action that is no longer possible.** The question was answered at the Base while the phone showed it. The phone's answer is refused with `409` and the message; the stream has already brought the new state.

**The phone slept.** On return the page becomes visible; the adapter closes its streams and opens them again; the views load their state. If the stream had gone silent without an error, the missing heartbeat does the same.

**The Base is asleep or the system is down.** The stream fails; the adapter reports it closed and keeps trying; the shell of the Remote shows "the Base cannot be reached" in place of the screens. When the first connection succeeds, the views load again. Opened cold in this situation, the phone shows its own error.

**The Base restarted.** Missions that ran come back Stopped, "interrupted", without their transcript. The Remote loads them, says the transcript was lost, and offers Resume; a Resume that cannot happen is refused with its reason.

**An editor from the network.** A request to change a Unit through the door of the Remote finds no route. The address of the Hangar gives the page of the Remote, whose router does not know it. The Commander points the network command at the full port by mistake: every request arrives with the network's name as `Host` and is refused.

**A page of another site.** On a device in the network it calls the address of the Remote: the browser marks the request `cross-site`, refused. On the Base it calls `127.0.0.1` on either port: marked `cross-site`, refused. It points its own name at `127.0.0.1`: on the full door the `Host` is foreign; on the door of the Remote the request has no mark. It shows the Remote in a frame: the browser refuses the frame.

**At the limits.** A change reaches a Remote through the same stream as the Base, so as fast. The Remote's page reaches no three.js. A Remote holds two streams (the list and one Mission), below the six a browser allows per name over HTTP/1.

**The next change: notifications.** They would listen to the registry's events on the server, beside the event hub, and need neither door changed. Web Push would add a service worker to the page of the Remote, which reopens the decision above.

## Open Questions

- Does the event stream pass through `tailscale serve` without delay? Expected from the source of Tailscale; to be tried on the Commander's Base with the first working Remote, before the rest of the screens is built on it. (The Commander, with the implementer.)
- Does the watchdog bring the stream back on the Commander's iPhone after sleep? To be tried by hand. (The Commander.)

## Out of Scope

- Names of types, files and functions, signatures, the layout inside the Remote's folder, and the order of the stages: they belong to `PLAN.md`.
- The look of the three screens beyond what the SPEC fixes.
- Notifications, keeping the transcript over a restart, a login, several Bases: out of scope of the SPEC.
- A configured address for the door of the Remote and a service worker: decided against for now, each with the condition that reopens it.
