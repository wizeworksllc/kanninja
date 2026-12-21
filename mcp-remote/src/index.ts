import 'dotenv/config';
// FIRST after the env: WizeLens hooks fetch before any other module uses it.
import { wizelensPlugin } from './wizelens.js';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import formbody from '@fastify/formbody';
import rateLimit from '@fastify/rate-limit';
import cors from '@fastify/cors';
import { env } from './config/env.js';
import { authenticateRequest, AuthError, challenge, suffixOf, type RemoteContext } from './auth.js';
import { oauthRoutes } from './oauth.js';
import { toolsFor } from './permissions.js';
import { enforceOrigin, isAllowedOrigin } from './origin.js';
import { allTools } from 'kanninja-mcp/tools';
import { addSecurityHeaders } from './security-headers.js';
import { registerAllTools, serverInfo } from 'kanninja-mcp/registry';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  SUBSCRIPTION_TIERS,
  type SubscriptionTier,
} from '@kanninja/shared';

/**
 * Memoize authenticateRequest on the request object so the rate limiter and the
 * route handler don't each ask the API whose token this is.
 */
type AuthedRequest = FastifyRequest & { __auth?: Promise<RemoteContext> };
function getAuthContext(request: FastifyRequest): Promise<RemoteContext> {
  const r = request as AuthedRequest;
  r.__auth ??= authenticateRequest(r.headers.authorization);
  return r.__auth;
}

/** Everything that is not a tool call: connecting takes three or four of these. */
const HANDSHAKES_PER_MINUTE = 120;
/**
 * Requests with no valid token, per address. Every connection starts with one,
 * and Claude or ChatGPT send everybody's from a few shared addresses.
 */
const ANONYMOUS_PER_MINUTE = 600;

/** The plan's limit is for work, so only tool calls count against it. */
const callsTool = (body: unknown): boolean =>
  [body].flat().some((m) => (m as { method?: unknown } | null)?.method === 'tools/call');

async function rateLimitMaxFor(request: FastifyRequest): Promise<number> {
  const ctx = await getAuthContext(request).catch(() => null);
  if (!ctx) return ANONYMOUS_PER_MINUTE;
  if (!callsTool(request.body)) return HANDSHAKES_PER_MINUTE;
  const plan = SUBSCRIPTION_TIERS[ctx.tier as SubscriptionTier] ?? SUBSCRIPTION_TIERS.free;
  return plan.features.mcpRequestsPerMinute;
}

/** One counter per account and kind of request; per address without a valid token. */
async function rateLimitKeyFor(request: FastifyRequest): Promise<string> {
  const ctx = await getAuthContext(request).catch(() => null);
  // Caddy sets X-Client-IP, and nobody outside can. Behind Cloudflare,
  // `request.ip` is Cloudflare's address, which many visitors share.
  if (!ctx) return `ip:${request.headers['x-client-ip'] ?? request.ip}`;
  return `${callsTool(request.body) ? 'tool' : 'other'}:${ctx.userId}`;
}

async function start() {
  const fastify = Fastify({
    logger: {
      level: env.NODE_ENV === 'production' ? 'info' : env.NODE_ENV === 'test' ? 'warn' : 'debug',
    },
    // One proxy (Caddy) stands in front. Without this, `request.ip` is the
    // proxy for everybody, and strangers share a single rate limit.
    trustProxy: (_address, hop) => hop === 0,
  });

  // WizeLens goes first, so its request span wraps every other plugin's hooks.
  // Development, or production with WIZELENS_ENABLED; see wizelens.ts.
  await fastify.register(wizelensPlugin);

  // Old clients post forms to /token (see oauth.ts).
  await fastify.register(formbody);

  // Per-route rate limiting — global is OFF, opted in on the MCP route below.
  await fastify.register(rateLimit, { global: false });

  // CORS — lets browser-based MCP clients (and the MCP Inspector reviewers
  // use) complete preflight. The allowlist mirrors the Origin check.
  await fastify.register(cors, {
    origin: (origin, cb) => cb(null, !origin || isAllowedOrigin(origin)),
    methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Mcp-Session-Id', 'Mcp-Protocol-Version'],
    exposedHeaders: ['WWW-Authenticate', 'Mcp-Session-Id'],
  });

  // Reject any request carrying a disallowed Origin. No-Origin requests
  // (server-to-server, CLIs) pass — the bearer token is the real gate.
  fastify.addHook('onRequest', enforceOrigin);
  addSecurityHeaders(fastify);

  fastify.get('/health', async () => ({ status: 'ok' }));

  await fastify.register(oauthRoutes);

  // Streamable HTTP — stateless. Every request brings its own bearer token,
  // gets a context bound to it, and a server and transport that live as long as
  // the request. No shared session state, so no identity can bleed over.
  const serveMcp = async (request: FastifyRequest, reply: FastifyReply) => {
    let ctx;
    try {
      ctx = await getAuthContext(request);
    } catch (err) {
      if (!(err instanceof AuthError)) throw err;
      if (err.status === 401) {
        reply.header('WWW-Authenticate', challenge(suffixOf(request.url), err.invalidToken));
      }
      return reply.code(err.status).send({
        jsonrpc: '2.0',
        error: { code: -32001, message: err.message },
        id: null,
      });
    }

    // The streamable-HTTP transport writes straight to the raw socket, so
    // CORS headers @fastify/cors set on the Fastify reply are bypassed —
    // echo the allowed Origin onto the raw response here.
    const reqOrigin = request.headers.origin;
    if (reqOrigin && isAllowedOrigin(reqOrigin)) {
      reply.raw.setHeader('Access-Control-Allow-Origin', reqOrigin);
      reply.raw.setHeader('Vary', 'Origin');
    }

    reply.hijack();

    const server = new Server(
      { ...serverInfo, version: '0.3.0' },
      { capabilities: { tools: {} } },
    );
    registerAllTools(server, toolsFor(allTools, ctx.permissions), ctx);

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    request.raw.on('close', () => {
      void transport.close();
      void server.close();
    });

    await server.connect(transport);
    await transport.handleRequest(request.raw, reply.raw, request.body);
  };

  // GET (event stream) and DELETE (end a session) are for stateful servers.
  const notAllowed = async (_request: FastifyRequest, reply: FastifyReply) =>
    reply.code(405).header('Allow', 'POST').send({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Method not allowed.' },
      id: null,
    });

  // `https://mcp.kanninja.com` is the address. `/mcp` is the same endpoint, for
  // clients that add it and for everyone who connected with it.
  for (const url of ['/', '/mcp']) {
    fastify.post(
      url,
      {
        config: {
          rateLimit: {
            // After the body is read, because only tool calls count for the plan.
            hook: 'preHandler',
            max: rateLimitMaxFor,
            keyGenerator: rateLimitKeyFor,
            timeWindow: '1 minute',
          },
        },
      },
      serveMcp,
    );
    fastify.get(url, notAllowed);
    fastify.delete(url, notAllowed);
  }

  await fastify.listen({ port: env.PORT, host: env.HOST });
  fastify.log.info(`MCP remote listening on http://${env.HOST}:${env.PORT}`);
}

start().catch((err) => {
  console.error('Failed to start kanNINJA MCP remote:', err);
  process.exit(1);
});
