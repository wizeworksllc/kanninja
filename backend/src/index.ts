// FIRST, before anything else loads: server.ts opens with the WizeLens hooks.
import { buildServer } from './server.js';
import { env } from './config/env.js';
import { startTokenRefreshJob } from './integrations/token-refresh.js';
import { startMcpGrantCleanup } from './services/mcp-grant.service.js';

async function start() {
  const fastify = await buildServer();
  try {
    await fastify.listen({ port: env.PORT, host: env.HOST });
    fastify.log.info(`Server running at http://${env.HOST}:${env.PORT}`);

    // Start background jobs after server is listening
    startTokenRefreshJob();
    startMcpGrantCleanup((err) => fastify.log.error({ err }, 'MCP grant cleanup failed'));
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
}

start();
