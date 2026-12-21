import {
  type AnyPgColumn,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { authSessions, authUsers } from './auth';

/**
 * Sign-in for hosted agents (Claude, ChatGPT, …): the tables of Better Auth's
 * OAuth provider, plus `mcp_grants`, which is ours. Everything except
 * `mcp_grants` and `last_grant_at` belongs to `@better-auth/oauth-provider`
 * 1.7.30 — property names must match its fields exactly, see `./auth.ts`.
 * `lib/mcp-oauth.test.ts` fails when an upgrade adds a field these lack.
 *
 * The older `oauth_*` tables (./oauth.ts) held the hand-written server this
 * replaced. Nothing reads them; a later release drops them.
 */

const time = (name: string) => timestamp(name, { withTimezone: true });

export const authOauthClients = pgTable(
  'auth_oauth_clients',
  {
    id: text('id').primaryKey(),
    // A random id from open registration, or the client's own https address
    // when it uses a Client ID Metadata Document.
    clientId: text('client_id').notNull().unique(),
    clientSecret: text('client_secret'),
    clientDiscoveryId: text('client_discovery_id'),
    disabled: boolean('disabled'),
    skipConsent: boolean('skip_consent'),
    enableEndSession: boolean('enable_end_session'),
    subjectType: text('subject_type'),
    scopes: text('scopes').array(),
    clientCredentialsScopes: text('client_credentials_scopes').array(),
    userId: text('user_id').references(() => authUsers.id, { onDelete: 'cascade' }),
    createdAt: time('created_at'),
    updatedAt: time('updated_at'),
    name: text('name'),
    uri: text('uri'),
    icon: text('icon'),
    contacts: text('contacts').array(),
    tos: text('tos'),
    policy: text('policy'),
    softwareId: text('software_id'),
    softwareVersion: text('software_version'),
    softwareStatement: text('software_statement'),
    redirectUris: text('redirect_uris').array().notNull(),
    postLogoutRedirectUris: text('post_logout_redirect_uris').array(),
    backchannelLogoutUri: text('backchannel_logout_uri'),
    backchannelLogoutSessionRequired: boolean('backchannel_logout_session_required'),
    tokenEndpointAuthMethod: text('token_endpoint_auth_method'),
    applicationType: text('application_type'),
    jwks: text('jwks'),
    jwksUri: text('jwks_uri'),
    grantTypes: text('grant_types').array(),
    responseTypes: text('response_types').array(),
    requirePKCE: boolean('require_pkce'),
    dpopBoundAccessTokens: boolean('dpop_bound_access_tokens'),
    referenceId: text('reference_id'),
    metadata: jsonb('metadata'),
    /** Ours: when a person last approved this client. Unused clients are pruned. */
    lastGrantAt: time('last_grant_at'),
  },
  (t) => [index('auth_oauth_clients_user_id_idx').on(t.userId)],
);

export const authOauthResources = pgTable('auth_oauth_resources', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull().unique(),
  name: text('name').notNull(),
  accessTokenTtl: integer('access_token_ttl'),
  refreshTokenTtl: integer('refresh_token_ttl'),
  signingAlgorithm: text('signing_algorithm'),
  signingKeyId: text('signing_key_id'),
  allowedScopes: text('allowed_scopes').array(),
  customClaims: jsonb('custom_claims'),
  dpopBoundAccessTokensRequired: boolean('dpop_bound_access_tokens_required'),
  disabled: boolean('disabled'),
  createdAt: time('created_at'),
  updatedAt: time('updated_at'),
  policyVersion: integer('policy_version'),
  metadata: jsonb('metadata'),
});

const clientRef = () =>
  text('client_id')
    .notNull()
    .references(() => authOauthClients.clientId, { onDelete: 'cascade' });

export const authOauthClientResources = pgTable(
  'auth_oauth_client_resources',
  {
    id: text('id').primaryKey(),
    clientId: clientRef(),
    resourceId: text('resource_id')
      .notNull()
      .references(() => authOauthResources.identifier, { onDelete: 'cascade' }),
    metadata: jsonb('metadata'),
    createdAt: time('created_at'),
  },
  (t) => [
    index('auth_oauth_client_resources_client_id_idx').on(t.clientId),
    index('auth_oauth_client_resources_resource_id_idx').on(t.resourceId),
  ],
);

export const authOauthRefreshTokens = pgTable(
  'auth_oauth_refresh_tokens',
  {
    id: text('id').primaryKey(),
    token: text('token').notNull().unique(),
    clientId: clientRef(),
    sessionId: text('session_id').references(() => authSessions.id, { onDelete: 'set null' }),
    userId: text('user_id')
      .notNull()
      .references(() => authUsers.id, { onDelete: 'cascade' }),
    referenceId: text('reference_id'),
    authorizationCodeId: text('authorization_code_id'),
    resources: text('resources').array(),
    requestedUserInfoClaims: text('requested_user_info_claims').array(),
    expiresAt: time('expires_at').notNull(),
    createdAt: time('created_at').notNull(),
    revoked: time('revoked'),
    rotatedAt: time('rotated_at'),
    rotationReplayResponse: text('rotation_replay_response'),
    rotationReplayExpiresAt: time('rotation_replay_expires_at'),
    authTime: time('auth_time'),
    confirmation: jsonb('confirmation'),
    scopes: text('scopes').array().notNull(),
  },
  (t) => [
    index('auth_oauth_refresh_tokens_client_id_idx').on(t.clientId),
    index('auth_oauth_refresh_tokens_session_id_idx').on(t.sessionId),
    index('auth_oauth_refresh_tokens_user_id_idx').on(t.userId),
    index('auth_oauth_refresh_tokens_reference_id_idx').on(t.referenceId),
    index('auth_oauth_refresh_tokens_code_id_idx').on(t.authorizationCodeId),
  ],
);

export const authOauthAccessTokens = pgTable(
  'auth_oauth_access_tokens',
  {
    id: text('id').primaryKey(),
    token: text('token').notNull().unique(),
    clientId: clientRef(),
    sessionId: text('session_id').references(() => authSessions.id, { onDelete: 'set null' }),
    userId: text('user_id').references(() => authUsers.id, { onDelete: 'cascade' }),
    referenceId: text('reference_id'),
    authorizationCodeId: text('authorization_code_id'),
    resources: text('resources').array(),
    requestedUserInfoClaims: text('requested_user_info_claims').array(),
    refreshId: text('refresh_id').references((): AnyPgColumn => authOauthRefreshTokens.id, {
      onDelete: 'cascade',
    }),
    expiresAt: time('expires_at').notNull(),
    createdAt: time('created_at').notNull(),
    revoked: time('revoked'),
    confirmation: jsonb('confirmation'),
    scopes: text('scopes').array().notNull(),
  },
  (t) => [
    index('auth_oauth_access_tokens_client_id_idx').on(t.clientId),
    index('auth_oauth_access_tokens_session_id_idx').on(t.sessionId),
    index('auth_oauth_access_tokens_user_id_idx').on(t.userId),
    index('auth_oauth_access_tokens_reference_id_idx').on(t.referenceId),
    index('auth_oauth_access_tokens_code_id_idx').on(t.authorizationCodeId),
    index('auth_oauth_access_tokens_refresh_id_idx').on(t.refreshId),
  ],
);

export const authOauthConsents = pgTable(
  'auth_oauth_consents',
  {
    id: text('id').primaryKey(),
    clientId: clientRef(),
    userId: text('user_id').references(() => authUsers.id, { onDelete: 'cascade' }),
    referenceId: text('reference_id'),
    resources: text('resources').array(),
    requestedUserInfoClaims: text('requested_user_info_claims').array(),
    scopes: text('scopes').array().notNull(),
    createdAt: time('created_at').notNull(),
    updatedAt: time('updated_at').notNull(),
  },
  (t) => [
    index('auth_oauth_consents_client_id_idx').on(t.clientId),
    index('auth_oauth_consents_user_id_idx').on(t.userId),
    index('auth_oauth_consents_reference_id_idx').on(t.referenceId),
  ],
);

export const authOauthClientAssertions = pgTable('auth_oauth_client_assertions', {
  id: text('id').primaryKey(),
  expiresAt: time('expires_at').notNull(),
});

/**
 * One row per connected agent: what one person let one client do. THIS is the
 * permission — the OAuth scope only says "may call the MCP server". Consents
 * and tokens point here through `reference_id`, and every call reads the row
 * again, so a change or a disconnect counts at once.
 */
export const mcpGrants = pgTable(
  'mcp_grants',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => authUsers.id, { onDelete: 'cascade' }),
    clientId: clientRef(),
    // The browser session that approved it. No foreign key: the grant must
    // outlive a sign-out.
    sessionId: text('session_id').notNull(),
    permissions: text('permissions').array().notNull(),
    createdAt: time('created_at').defaultNow().notNull(),
    lastUsedAt: time('last_used_at'),
  },
  (t) => [
    index('mcp_grants_user_id_idx').on(t.userId),
    index('mcp_grants_client_id_idx').on(t.clientId),
    index('mcp_grants_session_id_idx').on(t.sessionId),
  ],
);
