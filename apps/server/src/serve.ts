import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { MissionRegistry, type Engine, type GitClient, type RepoHost } from '@suptron/runtime';
import { buildApp } from './app.js';

const DEFAULT_PORT = 4777;
/** The port of the door of the Remote, set by `SUPTRON_REMOTE_PORT`. */
const DEFAULT_REMOTE_PORT = 4778;
/** Both doors listen here only; the Remote reaches the network through a proxy on the Base. */
const LISTEN_HOST = '127.0.0.1';

export interface ServeOptions {
  home: string;
  engine: Engine;
  host: RepoHost;
  git: GitClient;
  /** How often CI is polled; the registry's default when absent. */
  ciPollIntervalMs?: number;
}

/**
 * Wires the adapters into the Runner and opens the two doors on 127.0.0.1 until SIGINT or
 * SIGTERM: the full door (port `SUPTRON_PORT`, 4777 by default) and the door of the Remote (port
 * `SUPTRON_REMOTE_PORT`, 4778 by default), both serving apps/web/dist.
 */
export async function serve({
  home,
  engine,
  host,
  git,
  ciPollIntervalMs,
}: ServeOptions): Promise<void> {
  const port = Number(process.env.SUPTRON_PORT ?? DEFAULT_PORT);
  const remotePort = Number(process.env.SUPTRON_REMOTE_PORT ?? DEFAULT_REMOTE_PORT);
  if (port === remotePort) {
    throw new Error(
      `SUPTRON_PORT and SUPTRON_REMOTE_PORT must differ: both are ${port}. The full view and the Remote need a door each.`,
    );
  }
  const registry = new MissionRegistry({
    home,
    engine,
    host,
    git,
    ...(ciPollIntervalMs !== undefined && { ciPollIntervalMs }),
  });
  const recovered = await registry.recoverInterrupted();
  const webDist = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../web/dist');
  const { app, remote } = await buildApp({
    home,
    registry,
    engine,
    host,
    git,
    webDist,
    logger: true,
  });
  await app.listen({ host: LISTEN_HOST, port });
  await remote.listen({ host: LISTEN_HOST, port: remotePort });
  app.log.info(
    { home, recovered: recovered.length },
    `Suptron server listening on http://${LISTEN_HOST}:${port}, the Remote on http://${LISTEN_HOST}:${remotePort} (SUPTRON_HOME=${home})`,
  );
  const shutdown = async () => {
    await Promise.all([app.close(), remote.close()]);
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}
