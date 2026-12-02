# A Base is reached over the Commander's private network; the system has no login and is never public

Status: accepted (2026-11-30); specified in ../features/remote/SPEC.md, not implemented yet

A Remote ([ADR-0019](0019-a-remote-is-a-window-into-a-base.md)) has to reach the Base from any network: from work, from mobile internet. Until now the system was reachable only from the Base itself and had no login at all. We decided to keep it without a login: the Remote is published only inside the Commander's private network (Tailscale, which the Commander already uses the same way for another project and which also gives HTTPS), and the system is never exposed to the public internet. The Commander publishes the Remote with one command on the Base; the system knows nothing about the network product and offers the Remote as a separate door that is safe to publish. The reason is what stands behind that door: a system that runs agents with the Commander's credentials and writes to their repositories. For a single user a private network removes accounts, sessions and password handling entirely, and with them the most dangerous code the system could have.

## Considered Options

- **Private network, no login (chosen)**: private by construction, HTTPS included, almost nothing to build or maintain. Costs a network client on every device that opens a Remote.
- **A public address behind an access gateway (a tunnel with a sign-in in front of it)**: any browser works, with no client and no login code of our own. Rejected: the Base becomes reachable from the public internet, depends on one more service and needs a domain.
- **A public server with a login of its own**: any browser works. Rejected: the most code for one user, and a mistake in it opens the Commander's machine and repositories.

## Consequences

- A device that cannot join the private network cannot open a Remote. The Commander's work laptop is such a device: it stays a Base for its own Missions and never looks into the home Base.
- The system must never be published on a public interface or through a public tunnel. If it ever has to be reachable without the private network, a login has to be decided and built first.
- Being inside the private network is the only proof of being the Commander, so the system must accept requests only from its own pages: a page of any other site, open in a browser on a device in the network, must not be able to read or steer Missions.
