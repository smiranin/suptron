# The server has two doors: the full one for the Base, and a second port that holds only what a Remote may do

Status: accepted (2026-11-30); designed in ../features/remote/DESIGN.md, not implemented yet

[ADR-0019](0019-a-remote-is-a-window-into-a-base.md) says that from the network only the Remote can be reached and that the actions of the editors cannot be performed there at all, and the SPEC adds that publishing the Remote can never publish the full view, whatever command the Commander uses. The server had one listener on `127.0.0.1` that served everything. We decided that the same process opens a second listener on a second port of `127.0.0.1`: the door of the Remote. Only the routes of Missions, the stream of events, the list of Checkouts, one narrow route for the start of a Mission and the page of the Remote are registered on it. The Commander's network command points at that port. The full door stays where it was and now refuses every request whose `Host` is not a local name, so pointing the network command at the wrong port publishes nothing.

The reason is where the line runs. A route that is not registered on a door does not exist there: no condition has to be right for the editors to stay closed, and a route added to the system later is closed to the network until somebody registers it on the door of the Remote on purpose.

## Considered Options

- **A second listener in the same process (chosen)**: the line is structural. Both doors are built from the same services, so a Mission action has one implementation and the two doors cannot drift apart. Costs a second port and a server that is assembled as two sets of routes.
- **One listener that tells the caller by the request headers**: the network proxy passes the address the device asked for, so the server could decide per request whether it is local, and keep one port. Rejected: the proxy connects from `127.0.0.1` like a local browser, so the decision would rest on headers alone, in a check every route has to pass; one route forgotten in the list is open to every device on the network.
- **A second process for the Remote**: the Missions live in the memory of the process that runs them (the registry, the transcript, the buffers of the event stream), so a second process would need a channel into the first. Rejected as a second system for one screen.

## Consequences

- A new action on a Mission reaches the Remote without work on the server, because the Mission routes are registered on both doors by the same code. A route of any other kind has to be registered on the door of the Remote deliberately, and what it returns has to be read with a lost phone in mind: the list of Projects with their Profiles and the check of a path on disk are not registered there for that reason.
- Both doors listen on `127.0.0.1` only and the door of the Remote is always open there; publishing it and taking it back are commands of the network product, and the system has no switch of its own.
- The check of the local `Host` on the full door also covers its pages, not only its API: a full door reached under a network name answers nothing.
- The port of the Remote is a second setting beside `SUPTRON_PORT`.
