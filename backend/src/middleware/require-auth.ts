import { FastifyRequest, FastifyReply } from 'fastify';
import { fromNodeHeaders } from 'better-auth/node';
import { auth } from '../lib/auth.js';
import { MCP_TOKEN_PREFIX, readClaims } from '../lib/mcp-oauth.js';
import { resolveProfileId } from '../services/profile-lookup.service.js';
import { AppError } from '../utils/errors.js';
import { provisionProfile } from '../services/profile-provisioning.service.js';
import { apiKeyService } from '../services/api-key.service.js';
import { mcpGrantService } from '../services/mcp-grant.service.js';
import { permissionFor } from './mcp-permissions.js';

const API_KEY_PREFIX = 'ninja_live_';

/**
 * The single authentication chokepoint — every protected route runs through
 * this preHandler. Three credential shapes reach it, in this order:
 *
 *   1. `Authorization: Bearer ninja_live_…`  → API key (stdio MCP, scripts)
 *   2. `Authorization: Bearer ninja_at_…`    → a hosted agent's OAuth token
 *   3. Session cookie                        → Better Auth (browsers)
 *
 * Bearer tokens are checked before the cookie because machine clients never
 * send cookies, so a bearer header is an unambiguous signal.
 */
export async function requireAuth(request: FastifyRequest, _reply: FastifyReply) {
  const authHeader = request.headers.authorization;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;

  if (token) {
    // API key path — token starts with ninja_live_
    if (token.startsWith(API_KEY_PREFIX)) {
      const result = await apiKeyService.verifyKey(token);
      request.profileId = result.userId;
      request.apiKeyId = result.keyId;
      return;
    }

    // Hosted agent. Never falls through to the cookie: a dead token is a 401,
    // so the agent knows to sign in again.
    if (token.startsWith(MCP_TOKEN_PREFIX)) {
      await authenticateAgent(request, token);
      return;
    }
  }

  // Better Auth session cookie — the browser path.
  const session = await auth.api
    .getSession({ headers: fromNodeHeaders(request.headers) })
    .catch(() => null);

  if (session?.user) {
    request.authUserId = session.user.id;

    let profileId = await resolveProfileId({ userId: session.user.id });
    if (!profileId) {
      // A session exists but no profile does — the case a databaseHooks
      // failure would leave behind. provisionProfile is idempotent, so this is
      // safe to race.
      profileId = await provisionProfile({
        userId: session.user.id,
        email: session.user.email,
        displayName: session.user.name || null,
        avatarUrl: session.user.image ?? null,
      });
    }

    request.profileId = profileId;
    return;
  }

  throw AppError.unauthorized('Missing or invalid credentials');
}

/** The token, then the grant behind it, then what that grant lets this request do. */
async function authenticateAgent(request: FastifyRequest, token: string): Promise<void> {
  const claims = readClaims(await auth.api.mcpOAuthVerify({ body: { token } }));
  const grant = claims && (await mcpGrantService.active(claims.grantId, claims.userId, claims.clientId));
  const profileId = grant && (await resolveProfileId({ userId: claims.userId }));
  if (!profileId) throw AppError.unauthorized('This agent is no longer connected. Sign in again.');

  const needs = permissionFor(request.method, request.url);
  if (!needs) throw AppError.forbidden('Agents cannot do this. Use kanNINJA itself.');
  if (!grant.permissions.includes(needs)) {
    throw AppError.forbidden(
      `This agent was connected without the "${needs}" permission. Connect it again and allow that.`,
    );
  }

  request.profileId = profileId;
  request.mcpPermissions = grant.permissions;
  request.mcpClientId = claims.clientId;
  request.mcpClientName = grant.clientName;
}
