import type { McpPermission } from '../services/mcp-grant.service.js';

/**
 * What a hosted agent's token may reach on this API. The person picks the
 * permissions on the consent page; this is where they are enforced.
 *
 * DEFAULT DENY. An agent token reaches only what the MCP tools use. Everything
 * else — API keys, billing, profile, clans, who a board is shared with, other
 * agents' connections — needs the person's own session, whatever was granted.
 * Without that, a read-only agent could make itself a permanent API key.
 *
 * A new tool in mcp-server that calls a new path needs a line here.
 * `mcp-permissions.test.ts` reads the tools and fails when one is missing.
 */
const id = '[^/]+';
const board = `/api/v1/boards/${id}`;
const card = `${board}/cards/${id}`;

const RULES: { methods: string[]; path: string; needs: McpPermission }[] = [
  { methods: ['GET'], path: '/api/v1/boards', needs: 'read' },
  { methods: ['GET'], path: board, needs: 'read' },
  { methods: ['GET'], path: `${board}/(labels|members)`, needs: 'read' },
  { methods: ['GET'], path: card, needs: 'read' },
  { methods: ['GET'], path: `${card}/(comments|checklist|labels)`, needs: 'read' },
  { methods: ['GET'], path: '/api/v1/cards/my-work', needs: 'read' },
  { methods: ['GET'], path: '/api/v1/labels', needs: 'read' },
  { methods: ['GET'], path: '/api/v1/search', needs: 'read' },

  { methods: ['POST'], path: '/api/v1/boards(/with-structure)?', needs: 'write' },
  { methods: ['PATCH', 'DELETE'], path: board, needs: 'write' },
  { methods: ['POST'], path: `${board}/(apply-template|cards|lists)`, needs: 'write' },
  { methods: ['POST'], path: `${board}/cards/(bulk|bulk-update)`, needs: 'write' },
  { methods: ['POST'], path: `${board}/lists/reorder`, needs: 'write' },
  { methods: ['PATCH', 'DELETE'], path: `${board}/lists/${id}`, needs: 'write' },
  { methods: ['PATCH', 'DELETE'], path: card, needs: 'write' },
  { methods: ['POST'], path: `${card}/(comments|checklist|labels|duplicate|move)`, needs: 'write' },
  { methods: ['PATCH', 'DELETE'], path: `${card}/(comments|checklist)/${id}`, needs: 'write' },
  { methods: ['DELETE'], path: `${card}/labels/${id}`, needs: 'write' },
  { methods: ['POST'], path: '/api/v1/labels', needs: 'write' },
  { methods: ['PATCH', 'DELETE'], path: `/api/v1/labels/${id}`, needs: 'write' },

  { methods: ['GET'], path: '/api/v1/integrations/(providers|connections|events)', needs: 'integrations' },
  { methods: ['POST'], path: `/api/v1/integrations/connections/${id}/sync`, needs: 'integrations' },

  // Who this token is, for mcp-remote.
  { methods: ['GET'], path: '/api/v1/auth/mcp-session', needs: 'read' },
];

const compiled = RULES.map((r) => ({ ...r, pattern: new RegExp(`^${r.path}$`) }));

/** The permission a request needs, or null when no agent may make it. */
export function permissionFor(method: string, url: string): McpPermission | null {
  const path = url.split('?')[0].replace(/(.)\/+$/, '$1');
  const verb = method === 'HEAD' ? 'GET' : method;
  return compiled.find((r) => r.methods.includes(verb) && r.pattern.test(path))?.needs ?? null;
}
