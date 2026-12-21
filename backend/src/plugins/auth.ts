import fp from 'fastify-plugin';

declare module 'fastify' {
  interface FastifyRequest {
    /** Better Auth `auth_users.id`. Set on the browser session path. */
    authUserId?: string;
    /** `profiles.id`. The only identity the rest of the app should read. */
    profileId?: string;
    apiKeyId?: string;
    /** What the person let this agent do. Set only for hosted agents. */
    mcpPermissions?: string[];
    mcpClientId?: string;
    mcpClientName?: string;
  }
}

export const authPlugin = fp(async (fastify) => {
  fastify.decorateRequest('authUserId', undefined);
  fastify.decorateRequest('profileId', undefined);
  fastify.decorateRequest('apiKeyId', undefined);
  fastify.decorateRequest('mcpPermissions', undefined);
  fastify.decorateRequest('mcpClientId', undefined);
  fastify.decorateRequest('mcpClientName', undefined);
});
