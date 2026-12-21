import type { FastifyInstance } from 'fastify';
import { env } from './config/env.js';
import { RESOURCE_METADATA_PATH, SCOPES, suffixOf } from './auth.js';

const PUBLIC = 'public, max-age=3600';

/**
 * Discovery only. Signing in happens at the API (Better Auth) and on
 * kanninja.com; this host just says where.
 */
export async function oauthRoutes(fastify: FastifyInstance) {
  for (const url of [RESOURCE_METADATA_PATH, `${RESOURCE_METADATA_PATH}/mcp`]) {
    fastify.get(url, async (request, reply) => {
      reply.header('Cache-Control', PUBLIC);
      return {
        resource: `${env.MCP_PUBLIC_URL}${suffixOf(request.url)}`,
        authorization_servers: [`${env.KANNINJA_API_URL}/api/auth`],
        scopes_supported: SCOPES,
        bearer_methods_supported: ['header'],
        resource_name: 'kanNINJA',
        resource_documentation: 'https://kanninja.com/mcp',
      };
    });
  }

  // Clients from before RFC 9728 look for the sign-in server on this host.
  fastify.get('/.well-known/oauth-authorization-server', async (_request, reply) => {
    const answer = await fetch(`${env.KANNINJA_API_URL}/.well-known/oauth-authorization-server`);
    if (!answer.ok) return reply.code(503).send({ error: 'temporarily_unavailable' });
    return reply.header('Cache-Control', PUBLIC).send(await answer.json());
  });

  // Until December 2026 this host was itself the sign-in server. Agents
  // connected back then still refresh here. "invalid_grant" is the answer that
  // makes them look up the new server and ask the person again; a 404 would
  // leave them stuck. Remove once those 30-day refresh tokens have run out.
  fastify.post('/token', async (_request, reply) =>
    reply.code(400).header('Cache-Control', 'no-store').send({
      error: 'invalid_grant',
      error_description: 'kanNINJA has a new sign-in. Connect again.',
    }),
  );
}
