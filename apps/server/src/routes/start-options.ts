import type { LoadedProject, WorkspaceKind } from '@suptron/runtime';
import type { FastifyInstance } from 'fastify';
import type { ServerContext } from '../context.js';

/** What the Start screen of a Remote may know about one Project: names and kinds only. */
interface StartOptionsProject {
  name: string;
  workspace: WorkspaceKind;
  assemblies: { name: string; title: string }[];
}

/**
 * The Project as the Start screen sees it, or null while its Profile is invalid. Only Assemblies
 * that can be launched are listed; no Profile field beyond the kind of the Workspace, no
 * Assembly content and no path leave the server.
 */
function startOptionsOf(project: LoadedProject): StartOptionsProject | null {
  if (!project.profile) return null;
  return {
    name: project.name,
    workspace: project.profile.workspace.kind,
    assemblies: project.assemblies.flatMap((a) =>
      a.status === 'valid' && a.assembly
        ? [{ name: a.name, title: a.assembly.title ?? a.name }]
        : [],
    ),
  };
}

/** `GET /api/start-options`: the Projects and Assemblies a Mission can be started from. */
export function registerStartOptionsRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.get('/api/start-options', async () => {
    const config = await ctx.config.load();
    return {
      projects: config.projects.flatMap((p) => {
        const options = startOptionsOf(p);
        return options ? [options] : [];
      }),
    };
  });
}
