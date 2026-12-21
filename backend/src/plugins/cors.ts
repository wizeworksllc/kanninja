import fp from 'fastify-plugin';
import cors, { type FastifyCorsOptions } from '@fastify/cors';
import { env } from '../config/env.js';
import { isOpenOAuthPath } from './better-auth.js';

export const corsPlugin = fp(async (fastify) => {
  const frontend: FastifyCorsOptions = {
    // Single exact origin, not a wildcard — `credentials: true` requires it,
    // and the browser refuses to send the session cookie to `*`.
    origin: env.FRONTEND_URL,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    // Authorization is still needed: browsers authenticate with the Better
    // Auth cookie, but API keys (ninja_live_*) and MCP OAuth tokens arrive as
    // bearer headers on the same routes. `traceparent` is WizeLens: the
    // browser's fetch span and this API's request join one trace.
    allowedHeaders: ['Content-Type', 'Authorization', 'traceparent'],
  };
  // An agent that runs in a browser signs in from its own site. These answer
  // anyone, and never with a session: the wildcard rules credentials out.
  const open: FastifyCorsOptions = { origin: '*', methods: ['GET', 'POST', 'OPTIONS'] };

  await fastify.register(cors, {
    delegator: (request, done) => done(null, isOpenOAuthPath(request.url ?? '') ? open : frontend),
  });
});
