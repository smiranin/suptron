import type { FastifyInstance } from 'fastify';
import type { ServerContext } from '../context.js';

/**
 * The state of the account's Usage Windows, read now. Always answers: what could not be read
 * is the kind `unknown` with its reason.
 */
export function registerAccountUsageRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.get('/api/account-usage', async () => ctx.registry.accountUsage.read());
}
