import { getAuthTables } from 'better-auth/db';
import { getTableColumns } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from '../db/schema/index.js';
import { MCP_RESOURCES, mcpOAuthPlugins, readClaims } from './mcp-oauth.js';

describe('the OAuth tables', () => {
  const tables: Record<string, Parameters<typeof getTableColumns>[0]> = {
    user: schema.authUsers,
    session: schema.authSessions,
    account: schema.authAccounts,
    verification: schema.authVerifications,
    oauthClient: schema.authOauthClients,
    oauthResource: schema.authOauthResources,
    oauthClientResource: schema.authOauthClientResources,
    oauthRefreshToken: schema.authOauthRefreshTokens,
    oauthAccessToken: schema.authOauthAccessTokens,
    oauthConsent: schema.authOauthConsents,
    oauthClientAssertion: schema.authOauthClientAssertions,
  };

  // A missing column fails at runtime, on the first request that writes it.
  // An upgrade that adds one must fail here instead.
  it('have every field this version of Better Auth writes', () => {
    const wanted = getAuthTables({ plugins: [...mcpOAuthPlugins()] });
    expect(Object.keys(tables).sort()).toEqual(Object.keys(wanted).sort());
    for (const [model, { fields }] of Object.entries(wanted)) {
      const columns = getTableColumns(tables[model]);
      expect(Object.keys(columns), model).toEqual(expect.arrayContaining(Object.keys(fields)));
    }
  });
});

describe('readClaims', () => {
  const claims = {
    sub: 'user-1',
    client_id: 'client-1',
    scope: 'kanninja:mcp offline_access',
    aud: MCP_RESOURCES[0],
    ninja_grant: 'grant-1',
  };

  it('reads whose token it is, at every spelling of the address', () => {
    const expected = { userId: 'user-1', clientId: 'client-1', grantId: 'grant-1' };
    expect(readClaims(claims)).toEqual(expected);
    expect(readClaims({ ...claims, aud: MCP_RESOURCES })).toEqual(expected);
    // Older clients name no resource.
    expect(readClaims({ ...claims, aud: undefined })).toEqual(expected);
  });

  it.each([
    ['no token', null],
    ['another server', { ...claims, aud: 'https://mcp.example.com' }],
    ['ours and another server', { ...claims, aud: [MCP_RESOURCES[0], 'https://mcp.example.com'] }],
    ['no MCP scope', { ...claims, scope: 'offline_access' }],
    ['a scope that only looks like ours', { ...claims, scope: 'kanninja:mcp2' }],
    ['no grant', { ...claims, ninja_grant: undefined }],
    ['no person', { ...claims, sub: undefined }],
  ])('refuses %s', (_name, value) => {
    expect(readClaims(value)).toBeNull();
  });
});
