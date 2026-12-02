import { existsSync } from 'node:fs';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';

/** Which page of the build output a door serves. */
export interface StaticPage {
  /** The file of the build output a door answers every page address with. */
  page: string;
  /** Files of the build output this door does not serve; their addresses give the page instead. */
  hidden?: readonly string[];
}

/**
 * Serves the built web application with `page` as the answer to every address outside `/api/`,
 * when that page exists in `distDir`. Returns false and registers nothing when it does not.
 */
export async function registerStatic(
  app: FastifyInstance,
  distDir: string,
  { page, hidden = [] }: StaticPage,
): Promise<boolean> {
  if (!existsSync(join(distDir, page))) return false;
  const hiddenPaths = new Set(hidden);
  await app.register(fastifyStatic, {
    root: distDir,
    wildcard: false,
    index: false,
    allowedPath: (pathName) => !hiddenPaths.has(pathName),
  });
  app.get('/', (_request, reply) => reply.sendFile(page));
  app.setNotFoundHandler((request, reply) => {
    if (request.method === 'GET' && !request.url.startsWith('/api/')) {
      return reply.sendFile(page);
    }
    return reply.status(404).send({ reason: 'not_found' });
  });
  return true;
}
