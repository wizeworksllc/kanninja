import { describe, expect, it } from 'vitest';
import { allTools } from '../../../mcp-server/src/tools/index';
import { permissionOf } from '../../../mcp-remote/src/permissions';
import { permissionFor } from './mcp-permissions.js';

/** Answers a uuid for every argument, so any tool's handler can build its path. */
const ID = '6d9e1c0a-1111-4222-8333-444455556666';
const args = new Proxy({}, { get: (_target, name) => (name === 'query' ? 'x' : ID) });

/** The requests a tool makes, as "METHOD /path". */
async function requestsOf(tool: (typeof allTools)[number]): Promise<[string, string][]> {
  const made: [string, string][] = [];
  const record = (method: string) => async (path: string) => {
    made.push([method, path]);
    return { data: { lists: [], id: ID } };
  };
  const callApi = {
    get: record('GET'),
    post: record('POST'),
    patch: record('PATCH'),
    delete: record('DELETE'),
  };
  await tool.handler(args as never, { callApi } as never).catch(() => {});
  return made;
}

describe('what an agent may call', () => {
  it.each(allTools.map((t) => [t.name, t] as const))(
    '%s needs the permission its tool is offered for',
    async (_name, tool) => {
      const requests = await requestsOf(tool);
      expect(requests.length).toBeGreaterThan(0);
      for (const [method, path] of requests) {
        expect(permissionFor(method, path), `${method} ${path}`).toBe(permissionOf(tool));
      }
    },
  );

  it('denies everything the tools do not use', () => {
    for (const [method, path] of [
      ['POST', '/api/v1/auth/api-keys'],
      ['GET', '/api/v1/auth/api-keys'],
      ['GET', '/api/v1/oauth/grants'],
      ['DELETE', `/api/v1/oauth/grants/${ID}`],
      ['GET', '/api/v1/clans'],
      ['GET', '/api/v1/subscriptions'],
      ['POST', `/api/v1/boards/${ID}/clans`],
      ['POST', `/api/v1/boards/${ID}/realtime-ticket`],
      ['GET', `/api/v1/boards/${ID}/cards/${ID}/attachments`],
      ['PATCH', `/api/v1/integrations/connections/${ID}`],
      ['DELETE', `/api/v1/integrations/connections/${ID}`],
      ['PUT', '/api/v1/boards'],
      ['GET', '/api/v1/boards/../auth/api-keys'],
      ['GET', '/api/v1/auth/api-keys?x=/api/v1/boards'],
      ['GET', '/other/api/v1/boards'],
    ]) {
      expect(permissionFor(method, path), `${method} ${path}`).toBeNull();
    }
  });

  it('ignores the query string and a last slash', () => {
    expect(permissionFor('GET', '/api/v1/search?q=a/b')).toBe('read');
    expect(permissionFor('GET', '/api/v1/boards/')).toBe('read');
    expect(permissionFor('HEAD', '/api/v1/boards')).toBe('read');
  });
});
