# A request is accepted from the system's own pages by the browser's mark, with no token and no configured address

Status: accepted (2026-11-30); designed in ../features/remote/DESIGN.md, not implemented yet

[ADR-0020](0020-private-network-instead-of-a-login.md) leaves the system without a login, so being inside the private network is the only proof of being the Commander, and a page of any other site opened on a device in that network must not be able to read or steer Missions. Until now the server accepted any origin (`cors` with `origin: true`). We decided that the server tells its own pages by the mark every current browser puts on a request, the header `Sec-Fetch-Site`, which a page cannot set or change:

- **The door of the Remote** ([ADR-0021](0021-two-doors-in-one-process.md)) accepts a request to its API only when the mark says `same-origin`. A request without the mark is refused.
- **The full door** accepts only a local `Host`, and refuses a request the browser marked as coming from another site. A request with a local `Host` and no mark passes: that is a tool on the Base itself, such as `curl`.

The permissive `cors` registration is removed, and both doors forbid showing their pages inside a frame of another page.

Why the mark is enough on the door of the Remote, which does not know under which name it is published: a page of another site gets the mark `cross-site`. A page that reaches the door by pointing its own name at `127.0.0.1` (DNS rebinding) does so over plain HTTP under a foreign name, and browsers send the mark only to addresses they treat as trustworthy (HTTPS, or the local names), so that request arrives without the mark and is refused. On the full door the same attack fails on the `Host`.

## Considered Options

- **The browser's mark, nothing to configure (chosen)**: no setting, no secret on any device, and the system still knows nothing about the network it is published in. Costs that the protection of the door of the Remote rests on one property of browsers: Safari from 16.4, Chrome from 76, Firefox from 90. An older browser cannot open a Remote at all, which fails closed.
- **The mark and a configured address**: the Commander sets the address the Remote is published under, the door opens only when it is set and compares `Host` and `Origin` with it. A second, independent check. Rejected for now as a setting that must follow every change of the machine's or the network's name; it can be added later as one more condition in the same place.
- **A token in the address or in a header**: the usual answer for a local server. Rejected: a token is a login under another name, something to store on the phone and to rotate, which ADR-0020 decided not to have.
- **Refusing the public tunnel of the network product by its header**: Tailscale marks requests that came through its public tunnel. Rejected: the system would know one network product, against the constraint of the SPEC, and the header is documented only in that product's source. The public tunnel is off until the Commander allows it in the network's policy and uses another command; the README says never to do so.

## Consequences

- A program that is not a browser cannot use the door of the Remote: it sends no mark. On the Base such a program uses the full door.
- The mark is checked on the API only. The pages themselves are served without it: opening the Remote from the home screen of a phone is not a `same-origin` request.
- The protection is against pages in a browser. A program running on the Base can send any header and reach both doors, as it always could.
- In development the pages are served by Vite, which passes the browser's headers on to the full door unchanged, so nothing changes there.
- If the system ever has to be reachable without the private network, none of this is enough: a login has to be decided first, as ADR-0020 says.
