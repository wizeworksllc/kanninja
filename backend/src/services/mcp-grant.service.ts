import { and, desc, eq, gt, inArray, isNull, lt, sql, type SQL } from 'drizzle-orm';
import { db } from '../db/index.js';
import { authAccounts } from '../db/schema/auth.js';
import {
  authOauthAccessTokens,
  authOauthClientAssertions,
  authOauthClients,
  authOauthConsents,
  authOauthRefreshTokens,
  mcpGrants,
} from '../db/schema/auth-oauth.js';

/** What a person can let an agent do. Reading boards always comes with a connection. */
export const MCP_PERMISSIONS = ['read', 'write', 'integrations'] as const;
export type McpPermission = (typeof MCP_PERMISSIONS)[number];

/** How long a choice on the consent page waits for its consent. */
const PENDING_MS = 10 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

/** A grant counts as connected once Better Auth tied a consent to it. */
const consented = sql`EXISTS (SELECT 1 FROM ${authOauthConsents} k WHERE k.reference_id = ${mcpGrants.id}::text)`;

/**
 * A password reset ends every earlier grant. The time of the reset is itself
 * the cut-off, so this holds even when the cleanup after a reset fails.
 */
const sinceReset = sql`NOT EXISTS (SELECT 1 FROM ${authAccounts} a WHERE a.user_id = ${mcpGrants.userId}
  AND a.provider_id = 'credential' AND a.updated_at > ${mcpGrants.createdAt})`;

/**
 * An older grant that a newer, approved one took the place of. A registered
 * client id is one installation. A metadata address (https://…) is the same on
 * every computer, so there only a sign-in from the same browser replaces.
 */
const replaced = sql`EXISTS (SELECT 1 FROM ${mcpGrants} n JOIN ${authOauthConsents} k ON k.reference_id = n.id::text
  WHERE n.user_id = ${mcpGrants.userId} AND n.client_id = ${mcpGrants.clientId}
  AND (n.client_id NOT LIKE 'https://%' OR n.session_id = ${mcpGrants.sessionId})
  AND (n.created_at, n.id) > (${mcpGrants.createdAt}, ${mcpGrants.id}))`;

/**
 * Every token of the grant ended, so the agent must sign in again. A refresh
 * revokes the old token a moment before it saves the new one, so a revoked
 * token still counts for five minutes.
 */
const liveToken = (table: typeof authOauthAccessTokens | typeof authOauthRefreshTokens) =>
  sql`EXISTS (SELECT 1 FROM ${table} t WHERE t.reference_id = ${mcpGrants.id}::text AND t.expires_at > now()
    AND (t.revoked IS NULL OR t.revoked > now() - interval '5 minutes'))`;
const spent = sql`(NOT ${liveToken(authOauthAccessTokens)} AND NOT ${liveToken(authOauthRefreshTokens)})`;

/** Ends grants with their tokens and consents, so the agent has to ask again. */
async function drop(where: SQL | undefined): Promise<number> {
  return db.transaction(async (tx) => {
    const rows = await tx.select({ id: mcpGrants.id }).from(mcpGrants).where(where).for('update');
    const ids = rows.map((r) => r.id);
    if (ids.length === 0) return 0;
    for (const table of [authOauthAccessTokens, authOauthRefreshTokens, authOauthConsents]) {
      await tx.delete(table).where(inArray(table.referenceId, ids));
    }
    await tx.delete(mcpGrants).where(inArray(mcpGrants.id, ids));
    return ids.length;
  });
}

export const mcpGrantService = {
  /** Saves the choice made on the consent page, before the consent itself. */
  async create(opts: {
    userId: string;
    clientId: string;
    sessionId: string;
    permissions: McpPermission[];
  }): Promise<string> {
    // Only an unapproved choice of this same browser goes now. The connection
    // this one replaces stays until the new consent exists (settle): if that
    // call fails, the person must not end up with nothing.
    await drop(
      and(
        eq(mcpGrants.userId, opts.userId),
        eq(mcpGrants.clientId, opts.clientId),
        eq(mcpGrants.sessionId, opts.sessionId),
        sql`NOT ${consented}`,
      ),
    );
    const permissions = MCP_PERMISSIONS.filter((p) => p === 'read' || opts.permissions.includes(p));
    return db.transaction(async (tx) => {
      await tx
        .update(authOauthClients)
        .set({ lastGrantAt: new Date() })
        .where(eq(authOauthClients.clientId, opts.clientId));
      const [row] = await tx
        .insert(mcpGrants)
        .values({ ...opts, permissions })
        .returning({ id: mcpGrants.id });
      return row.id;
    });
  },

  /** The choice this browser just made for this client, for Better Auth to tie the consent to. */
  async pendingId(sessionId: string, clientId: string): Promise<string | undefined> {
    const [row] = await db
      .select({ id: mcpGrants.id })
      .from(mcpGrants)
      .where(
        and(
          eq(mcpGrants.sessionId, sessionId),
          eq(mcpGrants.clientId, clientId),
          gt(mcpGrants.createdAt, new Date(Date.now() - PENDING_MS)),
        ),
      )
      .orderBy(desc(mcpGrants.createdAt))
      .limit(1);
    return row?.id;
  },

  /** After a consent: the grants it replaced end. */
  settle: (userId: string) => drop(and(eq(mcpGrants.userId, userId), replaced)),

  /** The open grant behind a token, or null. Notes the use, at most once a minute. */
  async active(id: string, userId: string, clientId: string) {
    const [row] = await db
      .select({
        id: mcpGrants.id,
        permissions: mcpGrants.permissions,
        lastUsedAt: mcpGrants.lastUsedAt,
        clientName: authOauthClients.name,
      })
      .from(mcpGrants)
      .innerJoin(authOauthClients, eq(authOauthClients.clientId, mcpGrants.clientId))
      .where(
        and(
          sql`${mcpGrants.id}::text = ${id}`,
          eq(mcpGrants.userId, userId),
          eq(mcpGrants.clientId, clientId),
          sql`${authOauthClients.disabled} IS NOT TRUE`,
          consented,
          sinceReset,
        ),
      )
      .limit(1);
    if (!row) return null;

    if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) {
      db.update(mcpGrants)
        .set({ lastUsedAt: new Date() })
        .where(eq(mcpGrants.id, row.id))
        .execute()
        .catch(() => {});
    }
    return { ...row, clientName: row.clientName ?? 'Unknown agent' };
  },

  /** Agents that can act for this person now, newest first. */
  list: (userId: string) =>
    db
      .select({
        id: mcpGrants.id,
        clientName: authOauthClients.name,
        permissions: mcpGrants.permissions,
        createdAt: mcpGrants.createdAt,
        lastUsedAt: mcpGrants.lastUsedAt,
      })
      .from(mcpGrants)
      .innerJoin(authOauthClients, eq(authOauthClients.clientId, mcpGrants.clientId))
      .where(and(eq(mcpGrants.userId, userId), consented, sinceReset, sql`NOT ${replaced}`))
      .orderBy(desc(mcpGrants.createdAt)),

  revoke: (userId: string, id: string) =>
    drop(and(eq(mcpGrants.userId, userId), sql`${mcpGrants.id}::text = ${id}`)),

  /** Which client an unexpired token belongs to, whatever Better Auth thought of it. */
  async clientOfToken(hash: string): Promise<string | undefined> {
    const [row] = await db
      .select({ clientId: authOauthAccessTokens.clientId })
      .from(authOauthAccessTokens)
      .where(
        and(
          eq(authOauthAccessTokens.token, hash),
          gt(authOauthAccessTokens.expiresAt, new Date()),
          isNull(authOauthAccessTokens.revoked),
        ),
      )
      .limit(1);
    return row?.clientId;
  },

  /** Ends the connection of a refresh token that was replaced, and is past its second chance. */
  async endReused(hash: string): Promise<void> {
    const t = authOauthRefreshTokens;
    await drop(sql`${mcpGrants.id}::text = (SELECT ${t.referenceId} FROM ${t} WHERE ${t.token} = ${hash}
      AND ${t.revoked} IS NOT NULL
      AND (${t.rotationReplayExpiresAt} IS NULL OR ${t.rotationReplayExpiresAt} < now()))`);
  },

  /** After a password reset: every connection, token and consent of this person ends. */
  async revokeAll(userId: string): Promise<void> {
    await drop(eq(mcpGrants.userId, userId));
    for (const table of [authOauthAccessTokens, authOauthRefreshTokens, authOauthConsents]) {
      await db.delete(table).where(eq(table.userId, userId));
    }
  },

  /**
   * Housekeeping: replaced, spent and never-approved grants, expired tokens,
   * and clients nobody connected. Registration is open to the internet, so an
   * unused client goes after a day. One that somebody connected stays half a
   * year, so an agent can come back without being added again.
   */
  async clean(): Promise<void> {
    const now = new Date();
    const waited = lt(mcpGrants.createdAt, new Date(now.getTime() - PENDING_MS));
    await drop(sql`(${replaced} OR NOT ${sinceReset} OR (${waited} AND (NOT ${consented} OR ${spent})))`);

    // The answer kept for a repeated refresh can be decrypted. Its time is over.
    await db
      .update(authOauthRefreshTokens)
      .set({ rotationReplayResponse: null })
      .where(lt(authOauthRefreshTokens.rotationReplayExpiresAt, now));
    for (const table of [authOauthAccessTokens, authOauthRefreshTokens, authOauthClientAssertions]) {
      await db.delete(table).where(lt(table.expiresAt, now));
    }
    const used = new Date(now.getTime() - 180 * DAY_MS);
    await db.delete(authOauthClients).where(
      and(
        lt(authOauthClients.createdAt, new Date(now.getTime() - DAY_MS)),
        sql`(${authOauthClients.lastGrantAt} IS NULL OR ${authOauthClients.lastGrantAt} < ${used.toISOString()})`,
        sql`NOT EXISTS (SELECT 1 FROM ${mcpGrants} g WHERE g.client_id = ${authOauthClients.clientId})`,
      ),
    );
  },
};

const CLEAN_EVERY_MS = 10 * 60_000;

export function startMcpGrantCleanup(onError: (error: unknown) => void): void {
  const run = () => void mcpGrantService.clean().catch(onError);
  setInterval(run, CLEAN_EVERY_MS).unref();
  run();
}
