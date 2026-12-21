import type { FastifyInstance, FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { auth } from '../../lib/auth.js';
import { db } from '../../db/index.js';
import { profiles } from '../../db/schema/profiles.js';
import { subscriptions } from '../../db/schema/subscriptions.js';
import { env } from '../../config/env.js';
import { requireAuth } from '../../middleware/require-auth.js';
import { mcpGrantService } from '../../services/mcp-grant.service.js';
import { AppError } from '../../utils/errors.js';

const SERVER_METADATA = '/.well-known/oauth-authorization-server';

/** Connections belong to the person. An agent or an API key does not manage them. */
function browserUser(request: FastifyRequest): string {
  if (!request.authUserId) throw AppError.forbidden('Sign in to kanNINJA to manage agents.');
  return request.authUserId;
}

export async function oauthRoutes(fastify: FastifyInstance) {
  // RFC 8414. The issuer is `<api>/api/auth`, so clients ask for the second
  // address first; the bare one serves older clients.
  for (const url of [`${SERVER_METADATA}/api/auth`, SERVER_METADATA]) {
    fastify.get(url, async (request, reply) => {
      reply.header('cache-control', 'public, max-age=3600');
      return auth.api.getOAuthServerConfig({
        request: new Request(new URL(request.url, env.BETTER_AUTH_URL)),
        asResponse: false,
      });
    });
  }

  // Who a hosted agent's token stands for. mcp-remote calls this on every
  // request, with the agent's own token: there is no shared secret between them.
  fastify.get('/api/v1/auth/mcp-session', { preHandler: requireAuth }, async (request) => {
    if (!request.mcpPermissions) throw AppError.forbidden('Only for agent connections.');
    const [row] = await db
      .select({
        displayName: profiles.displayName,
        email: profiles.email,
        tier: subscriptions.subscriptionTier,
      })
      .from(profiles)
      .leftJoin(subscriptions, eq(subscriptions.userId, profiles.id))
      .where(eq(profiles.id, request.profileId!))
      .limit(1);
    if (!row) throw AppError.unauthorized('Unknown account');
    return {
      data: {
        userId: request.profileId,
        displayName: row.displayName,
        email: row.email,
        tier: row.tier ?? 'free',
        permissions: request.mcpPermissions,
      },
    };
  });

  // ---- Connected agents (Settings → Connected Agents) ----

  fastify.get('/api/v1/oauth/grants', { preHandler: requireAuth }, async (request) => {
    const grants = await mcpGrantService.list(browserUser(request));
    return {
      data: grants.map((g) => ({
        id: g.id,
        client_name: g.clientName ?? 'Unknown agent',
        permissions: g.permissions,
        authorized_at: g.createdAt,
        last_used_at: g.lastUsedAt,
      })),
    };
  });

  fastify.delete<{ Params: { id: string } }>(
    '/api/v1/oauth/grants/:id',
    { preHandler: requireAuth },
    async (request) => {
      const revoked = await mcpGrantService.revoke(browserUser(request), request.params.id);
      if (!revoked) throw AppError.notFound('Agent connection');
      return { data: { revoked } };
    },
  );
}
