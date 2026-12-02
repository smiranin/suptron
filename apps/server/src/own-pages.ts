import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

/** Which door a Fastify instance is: the full one at the Base, or the door of the Remote. */
export type Door = 'full' | 'remote';

/** The host names under which the full door may be addressed: the Base itself only. */
const LOCAL_HOST_NAMES: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

/** The browser's mark on a request: where the page that sent it comes from. */
const SEC_FETCH_SITE = 'sec-fetch-site';
const SAME_ORIGIN = 'same-origin';
/** Marks the full door refuses: a page of another site, or of another program on `localhost`. */
const FOREIGN_MARKS: ReadonlySet<string> = new Set(['cross-site', 'same-site']);

/** Forbids every page from showing ours in a frame. */
const FRAME_POLICY = "frame-ancestors 'none'";
const API_PREFIX = '/api';

const FOREIGN_HOST_MESSAGE = 'The full view of Suptron answers only on the Base itself';
const FOREIGN_PAGE_MESSAGE = 'Suptron answers only its own pages';

/** The host name of a `Host` header without its port; `[::1]:4777` gives `[::1]`. */
function hostName(host: string | undefined): string | null {
  if (!host) return null;
  const match = /^(\[[^\]]*\]|[^:]*)(?::\d+)?$/.exec(host.trim().toLowerCase());
  return match?.[1] ?? null;
}

/** The single value of the browser's mark, or null when the request carries none. */
function fetchSite(request: FastifyRequest): string | null {
  const header = request.headers[SEC_FETCH_SITE];
  const value = Array.isArray(header) ? header[0] : header;
  return value?.trim().toLowerCase() || null;
}

/** True for a request to the API rather than for a page or a file. */
function isApiRequest(request: FastifyRequest): boolean {
  const path = request.url.split('?', 1)[0] ?? '';
  return path === API_PREFIX || path.startsWith(`${API_PREFIX}/`);
}

/** Ends the request with `403` and the reason it was refused. */
function refuse(
  reply: FastifyReply,
  reason: 'foreign_host' | 'foreign_page',
  message: string,
): FastifyReply {
  return reply.status(403).send({ reason, message });
}

/**
 * Adds the `onRequest` hook that lets in only requests from the system's own pages. The full door
 * refuses a `Host` that is not a local name and an API request the browser marked as coming from
 * another site; a request without a mark passes there, so `curl` on the Base keeps working. The
 * door of the Remote lets an API request in only when the browser marked it `same-origin`; its
 * pages and files are served to anyone who reaches the door. Every response forbids framing.
 */
export function registerOwnPages(app: FastifyInstance, door: Door): void {
  app.addHook('onRequest', async (request, reply) => {
    reply.header('Content-Security-Policy', FRAME_POLICY);
    if (door === 'full') {
      const name = hostName(request.headers.host);
      if (name === null || !LOCAL_HOST_NAMES.has(name)) {
        return refuse(reply, 'foreign_host', FOREIGN_HOST_MESSAGE);
      }
      const site = fetchSite(request);
      if (isApiRequest(request) && site !== null && FOREIGN_MARKS.has(site)) {
        return refuse(reply, 'foreign_page', FOREIGN_PAGE_MESSAGE);
      }
      return;
    }
    if (isApiRequest(request) && fetchSite(request) !== SAME_ORIGIN) {
      return refuse(reply, 'foreign_page', FOREIGN_PAGE_MESSAGE);
    }
  });
}
