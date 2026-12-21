import { describe, it, expect, vi, beforeEach } from 'vitest';
import rateLimit from '@fastify/rate-limit';
import Fastify from 'fastify';

/**
 * Coverage for the authentication chokepoint. 139 route registrations depend
 * on this middleware and it had no tests before the Better Auth migration —
 * which is exactly the code you don't want to swap providers in blind.
 *
 * Each collaborator is mocked so the branches can be exercised without a
 * database or a real session.
 */

const mocks = vi.hoisted(() => ({
  verifyKey: vi.fn(),
  verifyToken: vi.fn(),
  activeGrant: vi.fn(),
  getSession: vi.fn(),
  resolveProfileId: vi.fn(),
  provisionProfile: vi.fn(),
}));

vi.mock('../services/api-key.service.js', () => ({
  apiKeyService: { verifyKey: mocks.verifyKey },
}));
vi.mock('../services/mcp-grant.service.js', () => ({
  mcpGrantService: { active: mocks.activeGrant },
}));
vi.mock('../lib/mcp-oauth.js', () => ({
  MCP_TOKEN_PREFIX: 'ninja_at_',
  readClaims: (claims: unknown) => claims,
}));
vi.mock('../lib/auth.js', () => ({
  auth: { api: { getSession: mocks.getSession, mcpOAuthVerify: mocks.verifyToken } },
}));
vi.mock('../services/profile-lookup.service.js', () => ({ resolveProfileId: mocks.resolveProfileId }));
vi.mock('../services/profile-provisioning.service.js', () => ({
  provisionProfile: mocks.provisionProfile,
}));

const { requireAuth } = await import('./require-auth.js');

/** Minimal app that echoes whatever requireAuth resolved. */
async function buildApp() {
  const app = Fastify({ logger: false });
  await app.register(rateLimit, { max: 100, timeWindow: '1 minute' });
  app.decorateRequest('authUserId', undefined);
  app.decorateRequest('profileId', undefined);
  app.decorateRequest('apiKeyId', undefined);
  app.decorateRequest('mcpPermissions', undefined);
  app.decorateRequest('mcpClientId', undefined);
  app.decorateRequest('mcpClientName', undefined);

  app.setErrorHandler((error, _request, reply) => {
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    return reply.status(status).send({ error: error.message });
  });

  // One path no agent may call, and one that reads and writes.
  for (const url of ['/probe', '/api/v1/boards']) {
    app.all(url, { preHandler: [requireAuth] }, async (request) => ({
      profileId: request.profileId,
      authUserId: request.authUserId,
      apiKeyId: request.apiKeyId,
      mcpClientId: request.mcpClientId,
      mcpClientName: request.mcpClientName,
    }));
  }

  await app.ready();
  return app;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getSession.mockResolvedValue(null);
});

describe('requireAuth', () => {
  it('rejects a request with no credentials at all', async () => {
    const app = await buildApp();
    const res = await app.inject({ method: 'GET', url: '/probe' });

    expect(res.statusCode).toBe(401);
    expect(mocks.getSession).toHaveBeenCalledOnce();
  });

  describe('API key branch', () => {
    it('resolves a ninja_live_ token without touching any other verifier', async () => {
      mocks.verifyKey.mockResolvedValue({ userId: 'profile-1', keyId: 'key-9' });
      const app = await buildApp();

      const res = await app.inject({
        method: 'GET',
        url: '/probe',
        headers: { authorization: 'Bearer ninja_live_abc123' },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ profileId: 'profile-1', apiKeyId: 'key-9' });
      // The whole point of ordering the branches: no session lookup at all.
      expect(mocks.getSession).not.toHaveBeenCalled();
    });

    it('propagates a rejected key as an error rather than falling through', async () => {
      mocks.verifyKey.mockRejectedValue(
        Object.assign(new Error('Invalid API key'), { statusCode: 401 }),
      );
      const app = await buildApp();

      const res = await app.inject({
        method: 'GET',
        url: '/probe',
        headers: { authorization: 'Bearer ninja_live_revoked' },
      });

      expect(res.statusCode).toBe(401);
      expect(mocks.getSession).not.toHaveBeenCalled();
    });
  });

  describe('hosted agent branch', () => {
    const agent = async (method: 'GET' | 'POST', url: string) =>
      (await buildApp()).inject({ method, url, headers: { authorization: 'Bearer ninja_at_x' } });

    beforeEach(() => {
      mocks.verifyToken.mockResolvedValue({ userId: 'u2', clientId: 'client-abc', grantId: 'g1' });
      mocks.activeGrant.mockResolvedValue({ permissions: ['read'], clientName: 'Claude' });
      mocks.resolveProfileId.mockResolvedValue('profile-2');
    });

    it('acts for the person behind the grant, within its permissions', async () => {
      const res = await agent('GET', '/api/v1/boards');
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        profileId: 'profile-2',
        mcpClientId: 'client-abc',
        mcpClientName: 'Claude',
      });
      expect(mocks.activeGrant).toHaveBeenCalledWith('g1', 'u2', 'client-abc');
      expect((await agent('POST', '/api/v1/boards')).statusCode).toBe(403);
    });

    it('never reaches what no agent may do, whatever was granted', async () => {
      mocks.activeGrant.mockResolvedValue({ permissions: ['read', 'write', 'integrations'] });
      expect((await agent('GET', '/probe')).statusCode).toBe(403);
    });

    it('is refused when the token or the grant is gone, even beside a good session', async () => {
      mocks.getSession.mockResolvedValue({ user: { id: 'u1', email: 'a@b.co', name: 'A' } });
      mocks.activeGrant.mockResolvedValue(null);
      expect((await agent('GET', '/api/v1/boards')).statusCode).toBe(401);
      mocks.verifyToken.mockResolvedValue(null);
      expect((await agent('GET', '/api/v1/boards')).statusCode).toBe(401);
      expect(mocks.getSession).not.toHaveBeenCalled();
    });

    it('a broken database is not a bad token', async () => {
      mocks.verifyToken.mockRejectedValue(new Error('connection lost'));
      expect((await agent('GET', '/api/v1/boards')).statusCode).toBe(500);
    });
  });

  describe('Better Auth session branch', () => {
    it('maps a session user to their profile', async () => {
      mocks.getSession.mockResolvedValue({
        user: { id: 'auth-user-1', email: 'ninja@kanninja.com', name: 'Ninja', image: null },
      });
      mocks.resolveProfileId.mockResolvedValue('profile-4');
      const app = await buildApp();

      const res = await app.inject({ method: 'GET', url: '/probe' });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ profileId: 'profile-4', authUserId: 'auth-user-1' });
      expect(mocks.provisionProfile).not.toHaveBeenCalled();
    });

    it('provisions a profile on first sign-in for an imported user', async () => {
      mocks.getSession.mockResolvedValue({
        user: { id: 'auth-user-2', email: 'new@kanninja.com', name: 'New', image: null },
      });
      mocks.resolveProfileId.mockResolvedValue(null);
      mocks.provisionProfile.mockResolvedValue('profile-5');
      const app = await buildApp();

      const res = await app.inject({ method: 'GET', url: '/probe' });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ profileId: 'profile-5' });
      expect(mocks.provisionProfile).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 'auth-user-2', email: 'new@kanninja.com' }),
      );
    });
  });

  describe('an unrecognised bearer token', () => {
    it('is rejected rather than falling through to anonymous access', async () => {
      // This used to reach the legacy Clerk branch. With Clerk gone there is
      // nothing left to try, and the one behaviour that must not regress is
      // the request being refused instead of quietly arriving unauthenticated.
      const app = await buildApp();

      const res = await app.inject({
        method: 'GET',
        url: '/probe',
        headers: { authorization: 'Bearer some.other.jwt' },
      });

      expect(res.statusCode).toBe(401);
      expect(mocks.provisionProfile).not.toHaveBeenCalled();
    });
  });
});
