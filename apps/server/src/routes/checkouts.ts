import type { FastifyInstance } from 'fastify';
import type { ServerContext } from '../context.js';
import { fail, notFound } from '../errors.js';

/** `GET /api/projects/:project/checkouts`: the Checkouts of a repository Project, busy or free. */
export function registerCheckoutRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.get<{ Params: { project: string } }>(
    '/api/projects/:project/checkouts',
    async (request, reply) => {
      const { project } = await ctx.config.project(request.params.project);
      if (!project?.profile) return notFound(reply, 'Project');
      try {
        const checkouts = await ctx.registry.listCheckouts(project.name);
        if (checkouts === null) {
          return fail(reply, 404, {
            reason: 'not_found',
            message: 'This Project has no Checkouts',
          });
        }
        return checkouts.map((c) => ({
          path: c.path,
          branch: c.branch,
          isMainWorktree: c.isMainWorktree,
          busyMissionId: c.busyMissionId,
        }));
      } catch (error) {
        return fail(reply, 500, {
          reason: 'checkouts_unavailable',
          message: String(error instanceof Error ? error.message : error),
        });
      }
    },
  );
}
