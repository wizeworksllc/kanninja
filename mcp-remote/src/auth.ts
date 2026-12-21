import { createApiClient, McpApiError } from 'kanninja-mcp/api-client';
import type { McpContext } from 'kanninja-mcp/context';
import { env } from './config/env.js';
import type { Permission } from './permissions.js';

/** RFC 9728: where a client that got a 401 finds out how to sign in. */
export const RESOURCE_METADATA_PATH = '/.well-known/oauth-protected-resource';
export const SCOPES = ['kanninja:mcp', 'offline_access'];

/**
 * The server answers at the bare address and at /mcp. Each names its own
 * metadata, because clients compare the `resource` in it with what they called.
 */
export const suffixOf = (url: string): '' | '/mcp' =>
  url.split('?')[0].endsWith('/mcp') ? '/mcp' : '';

export function challenge(suffix: string, invalid: boolean): string {
  return (
    `Bearer resource_metadata="${env.MCP_PUBLIC_URL}${RESOURCE_METADATA_PATH}${suffix}", ` +
    `scope="${SCOPES.join(' ')}"${invalid ? ', error="invalid_token"' : ''}`
  );
}

export class AuthError extends Error {
  constructor(
    public readonly status: 401 | 503,
    message: string,
    /** A token was sent, and it is not (or no longer) good. */
    public readonly invalidToken = false,
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

/** `permissions` is undefined for an API key, which can do everything its owner can. */
export type RemoteContext = McpContext & { permissions?: Permission[] };

interface Account {
  data: {
    userId: string;
    displayName: string | null;
    email: string;
    tier: string;
    permissions?: Permission[];
  };
}

/**
 * Resolve a bearer token into a per-request context. Two shapes:
 *   1. `ninja_live_…` — an API key the person made in Settings.
 *   2. `ninja_at_…`   — an access token from signing in (Better Auth, in the
 *                       backend; see backend/src/lib/mcp-oauth.ts).
 *
 * This server holds no secret and decides nothing. It asks the API whose token
 * it is, and every tool call carries the same token there, where the API checks
 * it again. The fresh `callApi` is bound to that token, so concurrent requests
 * can never share one.
 */
export async function authenticateRequest(authHeader: string | undefined): Promise<RemoteContext> {
  const token = /^Bearer\s+(\S+)\s*$/i.exec(authHeader ?? '')?.[1];
  if (!token) throw new AuthError(401, 'Sign in to connect, or send a kanNINJA API key.');

  const apiUrl = env.KANNINJA_API_URL;
  const callApi = createApiClient(token, apiUrl);
  try {
    const { data } = token.startsWith('ninja_live_')
      ? await callApi.post<Account>('/api/v1/auth/verify-key', { key: token })
      : await callApi.get<Account>('/api/v1/auth/mcp-session');
    return { ...data, apiUrl, callApi };
  } catch (error) {
    // Only a refusal is a bad token. If the API is down and we said "invalid",
    // the agent would throw away a good sign-in.
    if (error instanceof McpApiError && [400, 401, 403].includes(error.status)) {
      throw new AuthError(401, 'This connection ended. Sign in again.', true);
    }
    throw new AuthError(503, 'kanNINJA cannot check your sign-in right now. Try again shortly.');
  }
}
