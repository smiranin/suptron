import {
  ConfigWriter,
  type Engine,
  type GitClient,
  type MissionRegistry,
  type RepoHost,
} from '@suptron/runtime';
import Fastify, { type FastifyInstance } from 'fastify';
import { ConfigService } from './config-service.js';
import type { ServerContext } from './context.js';
import { registerOwnPages } from './own-pages.js';
import { registerAccountUsageRoutes } from './routes/account-usage.js';
import { registerCheckoutRoutes } from './routes/checkouts.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerMissionRoutes } from './routes/missions.js';
import { registerProjectRoutes } from './routes/projects.js';
import { registerPromptRoutes } from './routes/prompts.js';
import { registerStartOptionsRoutes } from './routes/start-options.js';
import { registerToolRoutes } from './routes/tools.js';
import { registerTransferRoutes } from './routes/transfer.js';
import { registerUnitRoutes } from './routes/units.js';
import { EventHub } from './sse.js';
import { registerStatic } from './static.js';
import { TranscriptStore } from './transcript-store.js';
import { UsageService } from './usage-service.js';

export interface BuildAppOptions {
  home: string;
  registry: MissionRegistry;
  engine: Engine;
  host: RepoHost;
  git: GitClient;
  /** Directory of the built web application; served when it exists. */
  webDist?: string;
  logger?: boolean;
  heartbeatMs?: number;
  openInEditor?: (path: string) => Promise<void>;
}

export interface BuiltApp {
  /** The full door. */
  app: FastifyInstance;
  /** The door of the Remote. */
  remote: FastifyInstance;
  context: ServerContext;
}

/** The page of the full view; the full door answers every page address with it. */
const FULL_PAGE = 'index.html';
/** The page of the Remote; the door of the Remote answers every page address with it. */
const REMOTE_PAGE = 'remote.html';

/** Answers an address no route knows with `404 { reason: 'not_found' }`. */
function registerNotFound(app: FastifyInstance): void {
  app.setNotFoundHandler((_request, reply) => reply.status(404).send({ reason: 'not_found' }));
}

/**
 * Builds the services and the `ServerContext` once and from them the two doors: the full door
 * with every route, and the door of the Remote with only what a Remote may do. This is the one
 * place that decides which route group goes on which door; a route reaches the door of the
 * Remote only by being registered there.
 */
export async function buildApp(options: BuildAppOptions): Promise<BuiltApp> {
  const context = buildContext(options);

  const app = Fastify({ logger: options.logger ?? false });
  registerOwnPages(app, 'full');
  registerHealthRoutes(app, context);
  registerUnitRoutes(app, context);
  registerProjectRoutes(app, context);
  registerCheckoutRoutes(app, context);
  registerStartOptionsRoutes(app, context);
  registerMissionRoutes(app, context);
  registerAccountUsageRoutes(app, context);
  registerToolRoutes(app, context);
  registerPromptRoutes(app, context);
  registerTransferRoutes(app, context);
  const fullPage =
    options.webDist !== undefined &&
    (await registerStatic(app, options.webDist, { page: FULL_PAGE }));
  if (!fullPage) registerNotFound(app);

  const remote = Fastify({ logger: options.logger ?? false });
  registerOwnPages(remote, 'remote');
  registerCheckoutRoutes(remote, context);
  registerStartOptionsRoutes(remote, context);
  registerMissionRoutes(remote, context);
  registerAccountUsageRoutes(remote, context);
  const remotePage =
    options.webDist !== undefined &&
    (await registerStatic(remote, options.webDist, {
      page: REMOTE_PAGE,
      hidden: [`/${FULL_PAGE}`],
    }));
  if (!remotePage) registerNotFound(remote);

  return { app, remote, context };
}

/**
 * The services both doors share; the registry's events feed the transcripts and the hub once,
 * and every reading of the account goes to the hub.
 */
function buildContext(options: BuildAppOptions): ServerContext {
  const transcripts = new TranscriptStore();
  const events = new EventHub(options.heartbeatMs);
  options.registry.events.onAny((event) => {
    transcripts.apply(event);
    events.publish(event);
  });
  options.registry.accountUsage.onReading((usage) => events.publishAccountUsage(usage));
  return {
    config: new ConfigService(options.home),
    writer: new ConfigWriter(options.home),
    usage: new UsageService(options.registry),
    registry: options.registry,
    engine: options.engine,
    host: options.host,
    git: options.git,
    transcripts,
    events,
    ...(options.openInEditor && { openInEditor: options.openInEditor }),
  };
}
