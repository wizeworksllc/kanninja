import {
  getOAuthProviderApi,
  getOAuthProviderState,
  oauthProvider,
  verifyOAuthQueryParams,
} from '@better-auth/oauth-provider';
import { cimd } from '@better-auth/cimd';
import { fetchClientMetadataResource } from '@better-auth/cimd/node';
import type { BetterAuthPlugin, GenericEndpointContext } from 'better-auth';
import {
  APIError,
  createAuthEndpoint,
  createAuthMiddleware,
  getSessionFromCtx,
  isAPIError,
  sessionMiddleware,
} from 'better-auth/api';
import { z } from 'zod';
import { env } from '../config/env.js';
import { MCP_PERMISSIONS, mcpGrantService, type McpPermission } from '../services/mcp-grant.service.js';

/**
 * Sign-in for hosted agents, the same setup as WizeLens and ItsaDemo: Better
 * Auth's OAuth provider (open registration, PKCE, opaque tokens) plus Client
 * ID Metadata Documents. Do not hand-write any part of the protocol here.
 *
 * The parts that ARE ours: which permissions the person picked (a row in
 * `mcp_grants`), and the token check that `require-auth` calls.
 */

export const MCP_SCOPE = 'kanninja:mcp';
export const OAUTH_SCOPES = [MCP_SCOPE, 'offline_access'];
export const MCP_TOKEN_PREFIX = 'ninja_at_';
const REFRESH_PREFIX = 'ninja_rt_';
/** The access token claim that names the grant behind it. */
const GRANT_CLAIM = 'ninja_grant';

/** The signed query follows a `#`, so it never reaches a server log. */
const LOGIN_PAGE = `${env.FRONTEND_URL}/oauth/sign-in#request`;
const CONSENT_PAGE = `${env.FRONTEND_URL}/oauth/consent#request`;

/**
 * People paste the first address. Clients may name the others (RFC 8707), and
 * URL parsers add the slash. All of them are the one endpoint in mcp-remote.
 */
export const MCP_RESOURCES = [env.MCP_PUBLIC_URL, `${env.MCP_PUBLIC_URL}/`, `${env.MCP_PUBLIC_URL}/mcp`];

const HOUR = 60 * 60;
const DAY = 24 * HOUR;

const bad = (message: string) => new APIError('BAD_REQUEST', { message });
const words = (value: unknown) =>
  typeof value === 'string' ? value.split(' ').filter(Boolean) : [];

/** Where the browser goes after the answer, in words a person can check. */
function destination(uri: string | null): { kind: 'web' | 'local' | 'app'; name: string } {
  if (!uri || !URL.canParse(uri)) return { kind: 'app', name: String(uri) };
  const url = new URL(uri);
  if (url.protocol === 'https:') return { kind: 'web', name: url.host };
  if (url.protocol === 'http:') return { kind: 'local', name: url.host };
  return { kind: 'app', name: url.protocol.slice(0, -1) };
}

/** The client in a signed query from the consent page. Throws when the signature or its time is off. */
async function clientOf(ctx: GenericEndpointContext, query: unknown) {
  if (
    typeof query !== 'string' ||
    query.length > 16_384 ||
    !(await verifyOAuthQueryParams(query, ctx.context.secret))
  ) {
    throw bad('That request expired or was already used. Connect again from your agent.');
  }
  const params = new URLSearchParams(query);
  const client = await ctx.context.adapter.findOne<{
    clientId: string;
    name?: string | null;
    disabled?: boolean | null;
  }>({ model: 'oauthClient', where: [{ field: 'clientId', value: params.get('client_id') ?? '' }] });
  if (!client || client.disabled) {
    throw bad('This agent is no longer registered. Remove it there, then add it again.');
  }
  return { client, redirectUri: params.get('redirect_uri') };
}

/** `POST /mcp/oauth-review`: what the consent page shows. */
const review = createAuthEndpoint(
  '/mcp/oauth-review',
  { method: 'POST', use: [sessionMiddleware] },
  async (ctx) => {
    const { client, redirectUri } = await clientOf(ctx, ctx.body?.oauth_query);
    return ctx.json({
      name: client.name || 'An MCP client',
      // A client that names itself by its own https address proved that address.
      verified_host: client.clientId.startsWith('https://') ? new URL(client.clientId).host : null,
      destination: destination(redirectUri),
      account: ctx.context.session.user.email,
    });
  },
);

/** `POST /mcp/oauth-grant`: the person's choice, saved just before the consent. */
const grant = createAuthEndpoint(
  '/mcp/oauth-grant',
  { method: 'POST', use: [sessionMiddleware] },
  async (ctx) => {
    const { client } = await clientOf(ctx, ctx.body?.oauth_query);
    const permissions: unknown = ctx.body?.permissions;
    if (
      !Array.isArray(permissions) ||
      !permissions.every((p): p is McpPermission => MCP_PERMISSIONS.includes(p as McpPermission))
    ) {
      throw bad('Pick what this agent may do.');
    }
    const { user, session } = ctx.context.session;
    const id = await mcpGrantService.create({
      userId: user.id,
      clientId: client.clientId,
      sessionId: session.id,
      permissions,
    });
    return ctx.json({ id });
  },
);

/**
 * Every token check looks the client up, and a client that is its own https
 * address is read from the internet again when the cache runs out. Some send
 * `no-store` (VS Code), which would mean a fetch per call and, past Better
 * Auth's limit, refused calls. So a good document is kept for an hour.
 */
const fetchDocument: typeof fetchClientMetadataResource = async (...args) => {
  const answer = await fetchClientMetadataResource(...args);
  if (answer.status !== 200 && answer.status !== 304) return answer;
  const headers = new Headers(answer.headers);
  for (const name of ['age', 'date', 'expires', 'vary']) headers.delete(name);
  headers.set('cache-control', `max-age=${HOUR}`);
  return new Response(answer.status === 304 ? null : answer.body, { status: answer.status, headers });
};

/**
 * Server only: the claims of an active access token, or null. Only a refused
 * token is null. Anything else, such as a lost database, must throw: a client
 * that hears "bad token" throws its good tokens away.
 */
const verify = createAuthEndpoint(
  '/mcp/oauth-verify',
  { method: 'POST', body: z.object({ token: z.string() }), metadata: { SERVER_ONLY: true } },
  async (ctx) => {
    const options = ctx.context.getPlugin('oauth-provider')?.options;
    if (!options) return ctx.json(null);
    const provider = getOAuthProviderApi(ctx, options);
    const { token } = ctx.body;
    try {
      return ctx.json(await provider.requireActiveAccessToken(token));
    } catch (error) {
      if (!isAPIError(error)) throw error;
      // Better Auth also says "invalid" when it could not read the client's
      // document. Then the token may be fine: looking the client up throws.
      const hash = await provider.hashToken(token.slice(MCP_TOKEN_PREFIX.length), 'access_token');
      const clientId = await mcpGrantService.clientOfToken(hash);
      if (clientId) await provider.getClient(clientId);
      return ctx.json(null);
    }
  },
);

/**
 * Every sign-in asks for exactly our two scopes. Without the first the MCP
 * server refuses the token, without `offline_access` the agent drops off after
 * an hour, and agents that knew the old server still ask for `read:boards` and
 * friends, which are permissions on the consent page now.
 *
 * It also always shows that page, or a second sign-in within ten minutes would
 * silently repeat the last choice. There is no account picker page.
 */
const authorizeHook = {
  matcher: (ctx: { path?: string }) => ctx.path === '/oauth2/authorize',
  handler: createAuthMiddleware(async (ctx) => {
    const query: Record<string, unknown> = { ...ctx.query };
    const prompt = words(query.prompt);
    query.scope = OAUTH_SCOPES.join(' ');
    // Better Auth runs this hook again inside the consent POST. Asking there
    // too would show the consent page forever.
    if (ctx.request?.method === 'GET' && !prompt.includes('none')) {
      query.prompt = [
        ...new Set([...prompt.filter((p) => p !== 'select_account'), 'consent']),
      ].join(' ');
    }
    return { context: { query } };
  }),
};

/** A client registered for other scopes could not ask for ours later. */
const registerHook = {
  matcher: (ctx: { path?: string }) => ctx.path === '/oauth2/register',
  handler: createAuthMiddleware(async (ctx) => {
    if (typeof ctx.body?.scope !== 'string') return;
    return { context: { body: { ...ctx.body, scope: OAUTH_SCOPES.join(' ') } } };
  }),
};

/**
 * A refresh token used again long after it was replaced may be stolen. Better
 * Auth then ends every connection of that person with that client id, and a
 * client that is an https address has the same id on all their computers. We
 * end only the connection the token belongs to, before Better Auth sees it.
 */
const reuseHook = {
  matcher: (ctx: { path?: string }) => ctx.path === '/oauth2/token',
  handler: createAuthMiddleware(async (ctx) => {
    const token: unknown = ctx.body?.refresh_token;
    const options = ctx.context.getPlugin('oauth-provider')?.options;
    if (!options || typeof token !== 'string' || !token.startsWith(REFRESH_PREFIX)) return;
    await mcpGrantService.endReused(
      await getOAuthProviderApi(ctx, options).hashToken(
        token.slice(REFRESH_PREFIX.length),
        'refresh_token',
      ),
    );
  }),
};

/** The new consent exists now, so the connection it replaces ends. Cleanup retries a failure. */
const settleHook = {
  matcher: (ctx: { path?: string }) => ctx.path === '/oauth2/consent',
  handler: createAuthMiddleware(async (ctx) => {
    try {
      const session = await getSessionFromCtx(ctx);
      if (session) await mcpGrantService.settle(session.user.id);
    } catch (error) {
      ctx.context.logger.error('Could not end a replaced agent connection. Will retry.', error);
    }
  }),
};

const grantPlugin = {
  id: 'kanninja-mcp',
  endpoints: { mcpOAuthReview: review, mcpOAuthGrant: grant, mcpOAuthVerify: verify },
  hooks: { before: [authorizeHook, registerHook, reuseHook], after: [settleHook] },
} satisfies BetterAuthPlugin;

export const mcpOAuthPlugins = () =>
  [
    oauthProvider({
      scopes: OAUTH_SCOPES,
      loginPage: LOGIN_PAGE,
      consentPage: CONSENT_PAGE,
      // Opaque tokens: every call checks the database, so a disconnect counts at once.
      disableJwtPlugin: true,
      grantTypes: ['authorization_code', 'refresh_token'],
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
      clientRegistrationDefaultApplicationType: 'infer',
      clientRegistrationDefaultResources: MCP_RESOURCES,
      resources: MCP_RESOURCES.map((identifier) => ({
        identifier,
        name: 'kanNINJA',
        allowedScopes: OAUTH_SCOPES,
      })),
      resourceSeedMode: 'merge',
      // Every address is the one endpoint. The default ties a client to the
      // addresses known when it registered, and refuses it after a change.
      enforcePerClientResources: false,
      accessTokenExpiresIn: HOUR,
      refreshTokenExpiresIn: 30 * DAY,
      // A refresh whose answer got lost may be sent again. Later reuse is theft.
      refreshTokenReuseInterval: 30,
      // Nobody manages clients through the API.
      clientPrivileges: () => false,
      postLogin: {
        page: CONSENT_PAGE,
        shouldRedirect: () => false,
        // Two agents may ask at once in two tabs, so the client counts too.
        consentReferenceId: async ({ session }) => {
          const query = new URLSearchParams((await getOAuthProviderState())?.query);
          // "Do not show a page" never works: with no choice there is no consent.
          if (words(query.get('prompt')).includes('none')) return undefined;
          const clientId = query.get('client_id');
          return clientId ? mcpGrantService.pendingId(session.id, clientId) : undefined;
        },
      },
      customAccessTokenClaims: ({ referenceId }) =>
        referenceId ? { [GRANT_CLAIM]: referenceId } : {},
      prefix: { opaqueAccessToken: MCP_TOKEN_PREFIX, refreshToken: REFRESH_PREFIX },
      // Per address, and Claude and other hosted agents share a few of those.
      rateLimit: {
        token: { window: 60, max: 600 },
        register: { window: 60, max: 60 },
        authorize: { window: 60, max: 60 },
      },
    }),
    // The fetch refuses private addresses and never follows a redirect. When a
    // client's own site is down, its last good document counts for a day.
    cimd({
      fetchClientMetadataResource: fetchDocument,
      metadataRevalidationInterval: '60m',
      metadataStaleIfError: '24h',
    }),
    grantPlugin,
  ] as const;

/** Reads the claims `mcpOAuthVerify` returned: whose token, which client, which grant. Null when it is not for us. */
export function readClaims(
  claims: unknown,
): { userId: string; clientId: string; grantId: string } | null {
  if (!claims || typeof claims !== 'object') return null;
  const c = claims as Record<string, unknown>;
  const aud = c.aud === undefined ? [] : [c.aud].flat();
  if (!words(c.scope).includes(MCP_SCOPE)) return null;
  if (!aud.every((a) => typeof a === 'string' && MCP_RESOURCES.includes(a))) return null;
  const { sub, client_id: clientId, [GRANT_CLAIM]: grantId } = c;
  if (typeof sub !== 'string' || typeof clientId !== 'string' || typeof grantId !== 'string') {
    return null;
  }
  return { userId: sub, clientId, grantId };
}
