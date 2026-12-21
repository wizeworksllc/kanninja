import { randomBytes, randomUUID } from 'node:crypto';
import { get } from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  Agent,
  api,
  Browser,
  call,
  CALLBACK,
  clean,
  exchange,
  FRONTEND,
  json,
  linkFor,
  mcp,
  newClient,
  refresh,
  register,
  rest,
  sql,
  start,
  tokensFor,
} from './harness';

/**
 * The whole agent sign-in, with the official MCP client. Only the browser is
 * played by `Browser`, which makes the calls the sign-in and consent pages make.
 */

const mail = vi.hoisted(() => new Map<string, string>());
vi.mock('../src/services/email.service.js', () => ({
  sendVerificationCodeEmail: async () => {},
  sendPasswordResetCodeEmail: async (to: string, code: string) => void mail.set(to, code),
  sendPasswordResetEmail: async () => {},
  assertEmailConfigured: () => {},
}));

/** A client that names itself by an https address. The real fetch only reads public addresses. */
const DOCUMENT = vi.hoisted(() => ({
  client_id: 'https://client.example/oauth/client.json',
  client_name: 'Metadata agent',
  redirect_uris: ['http://127.0.0.1:47999/callback'],
  grant_types: ['authorization_code', 'refresh_token'],
  response_types: ['code'],
  token_endpoint_auth_method: 'none',
}));
/** The site that document is on: how often it was asked, and what it answers. */
const site = vi.hoisted(() => ({ asked: 0, status: 200 }));
vi.mock('@better-auth/cimd/node', () => ({
  fetchClientMetadataResource: async (input: string | URL | Request) => {
    const known = String(input instanceof Request ? input.url : input) === DOCUMENT.client_id;
    if (!known) return new Response('no', { status: 404 });
    site.asked++;
    if (site.status !== 200) return new Response('no', { status: site.status });
    // What VS Code sends.
    return Response.json(DOCUMENT, { headers: { 'cache-control': 'no-store, no-cache, max-age=0' } });
  },
}));

const email = 'person@example.com';
const password = randomUUID();
const person = new Browser();
let stop: () => Promise<void>;

beforeAll(async () => {
  stop = await start();
  expect((await person.signUp(email, password)).status).toBe(200);
});
afterAll(() => stop?.());

const rawStatus = (path: string) =>
  new Promise<number | undefined>((resolve, reject) => {
    const { hostname, port } = new URL(api);
    get({ hostname, port, path }, (r) => resolve(r.resume().statusCode)).on('error', reject);
  });
const grantsOf = (client: string) => sql`SELECT 1 FROM mcp_grants WHERE client_id = ${client}`;

describe('limits', () => {
  // What arrives behind Cloudflare and Caddy.
  const from = (visitor: string) => ({
    'x-client-ip': visitor,
    'x-forwarded-for': `${visitor}, 172.64.0.1`,
  });

  it('are per visitor at the endpoint, not per Cloudflare address', async () => {
    const left = async (visitor: string) =>
      (await fetch(mcp, { method: 'POST', headers: from(visitor) })).headers.get('x-ratelimit-remaining');
    const first = Number(await left('198.51.100.7'));
    expect(Number(await left('198.51.100.7'))).toBe(first - 1);
    expect(Number(await left('198.51.100.8'))).toBe(first);
  });

  it('are per visitor at the sign-in', async () => {
    const { auth } = await import('../src/lib/auth.js');
    const { getIP } = await import('better-auth/api');
    expect(getIP(new Headers(from('198.51.100.7')), auth.options)).toBe('198.51.100.7');
  });
});

describe('discovery', () => {
  it('answers 401 with the way to sign in, at both spellings of the address', async () => {
    for (const suffix of ['', '/mcp']) {
      const r = await fetch(mcp + suffix, { method: 'POST' });
      expect(r.status).toBe(401);
      const header = r.headers.get('www-authenticate')!;
      expect(header).toContain('scope="kanninja:mcp offline_access"');
      const pointer = /resource_metadata="([^"]+)"/.exec(header)![1];
      expect(pointer).toBe(`${mcp}/.well-known/oauth-protected-resource${suffix}`);
      expect((await json(await fetch(pointer))).body).toMatchObject({
        resource: mcp + suffix,
        authorization_servers: [`${api}/api/auth`],
      });
    }
    const bad = await call(`ninja_at_${'x'.repeat(40)}`);
    expect(bad.status).toBe(401);
    expect(bad.headers.get('www-authenticate')).toContain('error="invalid_token"');
  });

  it('describes the sign-in server on both hosts, readable from any site', async () => {
    for (const url of [
      `${api}/.well-known/oauth-authorization-server/api/auth`,
      `${api}/.well-known/oauth-authorization-server`,
      `${mcp}/.well-known/oauth-authorization-server`,
    ]) {
      const { status, body } = await json(await fetch(url));
      expect(status).toBe(200);
      expect(body).toMatchObject({
        issuer: `${api}/api/auth`,
        authorization_endpoint: `${api}/api/auth/oauth2/authorize`,
        token_endpoint: `${api}/api/auth/oauth2/token`,
        registration_endpoint: `${api}/api/auth/oauth2/register`,
        code_challenge_methods_supported: ['S256'],
        client_id_metadata_document_supported: true,
      });
    }
    const site = { origin: 'https://inspector.example' };
    const open = await fetch(`${api}/.well-known/oauth-authorization-server`, { headers: site });
    expect(open.headers.get('access-control-allow-origin')).toBe('*');
    const preflight = await fetch(`${api}/api/auth/oauth2/token`, {
      method: 'OPTIONS',
      headers: { ...site, 'access-control-request-method': 'POST' },
    });
    expect(preflight.headers.get('access-control-allow-origin')).toBe('*');
    const closed = await fetch(`${api}/api/v1/boards`, { headers: site });
    expect(closed.headers.get('access-control-allow-origin')).toBe(FRONTEND);
  });

  it('serves only the OAuth endpoints agents need', async () => {
    for (const [method, path] of [
      ['POST', 'create-client'],
      ['GET', 'get-clients'],
      ['POST', 'introspect'],
      ['GET', 'userinfo'],
      ['GET', 'token'],
      ['POST', 'continue'],
      ['GET', 'public-client?client_id=x'],
      ['POST', 'token/x'],
      ['POST', 'create-client?x=/token'],
    ]) {
      const post = method === 'POST';
      const r = await fetch(`${api}/api/auth/oauth2/${path}`, {
        method,
        headers: post ? { 'content-type': 'application/json' } : {},
        body: post ? '{}' : undefined,
      });
      expect(r.status, path).toBe(404);
    }
    expect((await person.post('/api/auth/mcp/oauth-verify', { token: 'x' })).status).toBe(404);
    // Sent as written: `fetch` would tidy the path first.
    for (const path of ['/api/auth/./oauth2/get-consents', '/api/auth/%2e/oauth2/get-consents']) {
      expect(await rawStatus(path), path).toBe(404);
    }
    for (const path of ['/authorize', '/register']) {
      expect((await fetch(mcp + path)).status).toBe(404);
    }
  });

  it('refuses dangerous return addresses', async () => {
    for (const uri of ['javascript:alert(1)', 'data:text/html,x']) {
      const r = await register({
        client_name: 'Bad',
        redirect_uris: [uri],
        token_endpoint_auth_method: 'none',
      });
      expect(r.status, uri).toBeGreaterThanOrEqual(400);
    }
  });
});

describe('an agent', () => {
  const agent = new Agent('Check agent');

  it('signs in from the bare address and gets only what the person allowed', async () => {
    await agent.ask();
    // Signed out, the API sends the browser to the sign-in page first.
    expect((await new Browser().open(agent.link.href)).page).toBe('/oauth/sign-in');

    const { query } = await person.open(agent.link.href);
    const review = await person.post('/api/auth/mcp/oauth-review', { oauth_query: query });
    expect(review.body).toEqual({
      name: 'Check agent',
      verified_host: null,
      destination: { kind: 'local', name: '127.0.0.1:47999' },
      account: email,
    });

    const session = await agent.connect(person);
    const tools = (await session.listTools()).tools.map((t) => t.name);
    expect(tools).toContain('list_boards');
    expect(tools).not.toContain('create_board');
    expect(tools).not.toContain('sync_integration');
    const boards = await session.callTool({ name: 'list_boards', arguments: {} });
    expect(boards.isError, JSON.stringify(boards.content)).toBeFalsy();
    expect(agent.saved.access_token).toMatch(/^ninja_at_/);
    expect(agent.saved.refresh_token).toMatch(/^ninja_rt_/);
    expect(agent.saved.expires_in).toBeLessThanOrEqual(3600);
  });

  it('cannot do more on the API than on the MCP server', async () => {
    const token = agent.saved.access_token;
    expect((await rest(token, '/api/v1/boards')).status).toBe(200);
    expect((await rest(token, '/api/v1/boards', 'POST', { title: 'x' })).status).toBe(403);
    expect((await rest(token, '/api/v1/integrations/connections')).status).toBe(403);
    // Whatever was granted, an agent never reaches keys, clans or other agents.
    for (const [method, path] of [
      ['POST', '/api/v1/auth/api-keys'],
      ['GET', '/api/v1/auth/api-keys'],
      ['GET', '/api/v1/oauth/grants'],
      ['GET', '/api/v1/clans'],
    ]) {
      const body = method === 'POST' ? { displayName: 'x' } : undefined;
      expect((await rest(token, path, method, body)).status, path).toBe(403);
    }
  });

  it('is stored without a readable token', async () => {
    for (const table of ['access_tokens', 'refresh_tokens', 'clients', 'consents']) {
      const text = JSON.stringify(await sql.unsafe(`SELECT * FROM auth_oauth_${table}`));
      expect(text).not.toContain(agent.saved.access_token);
      expect(text).not.toContain(agent.saved.refresh_token);
    }
  });

  it('refreshes, survives a lost answer, and ends when the person disconnects it', async () => {
    const id = agent.info.client_id;
    const first = agent.saved.refresh_token;
    const renewed = (await refresh(id, first)).body;
    expect(renewed.access_token).toMatch(/^ninja_at_/);
    expect((await refresh(id, first)).body.refresh_token).toBe(renewed.refresh_token);
    expect((await call(renewed.access_token)).status).toBe(200);

    const listed = (await person.get('/api/v1/oauth/grants')).body.data;
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ client_name: 'Check agent', permissions: ['read'] });
    expect(listed[0].last_used_at).toBeTruthy();

    const stranger = new Browser();
    await stranger.signUp('stranger@example.com', password);
    const path = `${api}/api/v1/oauth/grants/${listed[0].id}`;
    expect((await stranger.fetch(path, { method: 'DELETE' })).status).toBe(404);
    expect((await person.fetch(path, { method: 'DELETE' })).status).toBe(200);
    for (const token of [renewed.access_token, agent.saved.access_token]) {
      expect((await call(token)).status).toBe(401);
      expect((await rest(token, '/api/v1/boards')).status).toBe(401);
    }
    expect((await refresh(id, renewed.refresh_token)).status).toBeGreaterThanOrEqual(400);
    expect(await sql`SELECT 1 FROM auth_oauth_consents`).toHaveLength(0);
  });

  it('may write when allowed, and works at /mcp too', async () => {
    const writer = new Agent('Writer');
    const session = await writer.connect(person, ['write', 'integrations'], `${mcp}/mcp`);
    expect((await session.listTools()).tools.map((t) => t.name)).toEqual(
      expect.arrayContaining(['list_boards', 'create_board', 'sync_integration']),
    );
    const made = await session.callTool({ name: 'create_board', arguments: { title: 'By an agent' } });
    expect(made.isError, JSON.stringify(made.content)).toBeFalsy();
    await vi.waitFor(async () => {
      const [entry] = await sql`SELECT metadata FROM audit_logs WHERE metadata->>'origin' = 'mcp'`;
      expect(entry.metadata).toMatchObject({
        client_name: 'Writer',
        permissions: ['read', 'write', 'integrations'],
      });
    });
    // The token is good at the other spelling as well.
    expect((await call(writer.saved.access_token)).status).toBe(200);
  });

  it('can name itself by an https address, one connection per browser', async () => {
    const desktop = new Agent('Metadata agent', DOCUMENT.client_id);
    await desktop.connect(person);
    expect(desktop.info.client_id).toBe(DOCUMENT.client_id);
    const { query } = await person.open(desktop.link.href);
    const review = await person.post('/api/auth/mcp/oauth-review', { oauth_query: query });
    expect(review.body.verified_host).toBe('client.example');

    // The same id on the person's second computer does not end the first one…
    const laptop = new Browser();
    expect((await laptop.signIn(email, password)).status).toBe(200);
    const second = new Agent('Metadata agent', DOCUMENT.client_id);
    await second.connect(laptop);
    expect((await call(desktop.saved.access_token)).status).toBe(200);
    // …and signing in again on that computer does replace its own.
    const again = new Agent('Metadata agent', DOCUMENT.client_id);
    await again.connect(laptop);
    expect((await call(second.saved.access_token)).status).toBe(401);
    expect((await call(desktop.saved.access_token)).status).toBe(200);
    // All of that read the document once, though it asks not to be kept.
    expect(site.asked).toBe(1);

    // A refresh token from long ago ends its own connection, not the other computer's.
    const old = again.saved.refresh_token;
    const renewed = (await refresh(DOCUMENT.client_id, old)).body;
    await sql`UPDATE auth_oauth_refresh_tokens SET rotation_replay_expires_at = now() - interval '1 minute'
      WHERE rotated_at IS NOT NULL`;
    expect((await refresh(DOCUMENT.client_id, old)).body.error).toBe('invalid_grant');
    expect((await call(renewed.access_token)).status).toBe(401);
    expect((await call(desktop.saved.access_token)).status).toBe(200);
    const kept = await refresh(DOCUMENT.client_id, desktop.saved.refresh_token);
    expect(kept.status, JSON.stringify(kept.body)).toBe(200);
  });

  it('keeps working while the site with its document is down', async () => {
    const laptop = new Browser();
    await laptop.signIn(email, password);
    const reader = new Agent('Metadata agent', DOCUMENT.client_id);
    await reader.connect(laptop);
    const token = reader.saved.access_token;
    await sql`UPDATE auth_oauth_access_tokens SET expires_at = now() + interval '3 hours'`;
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 61 * 60_000 });
    try {
      site.status = 503;
      expect((await call(token)).status).toBe(200);
      // Taken off the site for good: refused, but never as "your token is bad".
      vi.setSystemTime(Date.now() + 61 * 60_000);
      site.status = 404;
      expect((await call(token)).status).toBe(503);
    } finally {
      vi.useRealTimers();
      site.status = 200;
    }
  });
});

describe('wrong turns', () => {
  let client: string;
  beforeAll(async () => {
    client = await newClient('Manual client');
  });

  it('a denial goes back to the agent and leaves nothing behind', async () => {
    const { query } = await person.open(linkFor(client));
    const back = await person.decide(query, null);
    expect(Object.fromEntries(back.searchParams)).toMatchObject({
      error: 'access_denied',
      state: 'manual',
    });
    expect(back.searchParams.get('code')).toBeNull();
    expect(await grantsOf(client)).toHaveLength(0);
  });

  it('a forged or changed request is refused', async () => {
    const save = (browser: Browser, body: unknown, origin?: string) =>
      browser.post('/api/auth/mcp/oauth-grant', body, origin);
    const { query } = await person.open(linkFor(client));
    const forged = `client_id=${client}&sig=forged&exp=9999999999`;
    for (const oauth_query of [forged, query.replace(client, 'mcp_known'), undefined]) {
      expect((await save(person, { oauth_query, permissions: [] })).status).toBe(400);
      expect((await person.post('/api/auth/mcp/oauth-review', { oauth_query })).status).toBe(400);
    }
    for (const permissions of ['write', ['admin'], undefined]) {
      expect((await save(person, { oauth_query: query, permissions })).status).toBe(400);
    }
    const good = { oauth_query: query, permissions: [] };
    expect((await save(person, good, 'https://evil.example')).status).toBe(403);
    expect((await save(new Browser(), good)).status).toBe(401);
  });

  it('a consent with no saved choice gives a token that opens nothing', async () => {
    const other = await newClient('No choice');
    const { query } = await person.open(linkFor(other));
    const done = await person.post('/api/auth/oauth2/consent', { accept: true, oauth_query: query });
    const code = new URL(done.body.url ?? done.body.redirect_uri).searchParams.get('code')!;
    const token = (await exchange(other, code)).body.access_token;
    expect(token).toBeTruthy();
    expect((await call(token)).status).toBe(401);
    expect((await rest(token, '/api/v1/boards')).status).toBe(401);
  });

  it('a code needs its verifier and works once', async () => {
    const wrong = (await person.approve(linkFor(client))).searchParams.get('code')!;
    const guess = randomBytes(32).toString('base64url');
    expect((await exchange(client, wrong, guess)).status).toBeGreaterThanOrEqual(400);

    const code = (await person.approve(linkFor(client))).searchParams.get('code')!;
    const token = (await exchange(client, code)).body.access_token;
    expect((await call(token)).status).toBe(200);
    expect((await exchange(client, code)).status).toBeGreaterThanOrEqual(400);
    // A replayed code may be stolen, so the tokens from its first use end too.
    expect((await call(token)).status).toBe(401);
  });

  it('an unknown client, return address or resource never reaches the consent page', async () => {
    for (const link of [
      linkFor(client, { redirect_uri: `${CALLBACK}/other` }),
      linkFor('gone'),
    ]) {
      const { location } = await person.open(link);
      expect(location.origin + location.pathname).toBe(`${FRONTEND}/oauth/error`);
    }
    const foreign = await person.fetch(linkFor(client, { resource: 'https://mcp.example.com' }));
    expect(foreign.headers.get('location') ?? '').not.toContain('/oauth/consent');
  });

  it('an agent that asks for old or too few scopes still gets a working token', async () => {
    const narrow = await newClient('Narrow', { scope: 'read:boards write:tasks' });
    const tokens = await tokensFor(person, narrow, [], {
      scope: 'read:boards ai:capabilities',
      prompt: 'select_account',
    });
    expect(tokens.refresh_token).toBeTruthy();
    expect((await call(tokens.access_token)).status).toBe(200);
  });

  it('asks again right after an approval, and prompt=login goes to sign-in', async () => {
    await person.approve(linkFor(client));
    expect((await person.open(linkFor(client))).page).toBe('/oauth/consent');
    expect((await person.open(linkFor(client, { prompt: 'login' }))).page).toBe('/oauth/sign-in');
    const silent = (await person.open(linkFor(client, { prompt: 'none' }))).location;
    expect(silent.searchParams.get('error')).toBe('consent_required');
    expect(silent.searchParams.get('code')).toBeNull();
  });

  it('keeps the old connection until the new one is approved', async () => {
    const id = await newClient('Reconnect');
    const first = await tokensFor(person, id);
    const { query } = await person.open(linkFor(id));
    // The choice is saved twice, but the consent call never arrives.
    const choice = { oauth_query: query, permissions: ['write'] };
    await person.post('/api/auth/mcp/oauth-grant', choice);
    await person.post('/api/auth/mcp/oauth-grant', choice);
    expect(await grantsOf(id)).toHaveLength(2);
    expect((await call(first.access_token)).status).toBe(200);

    const code = (await person.decide(query, ['write'])).searchParams.get('code')!;
    const second = (await exchange(id, code)).body;
    expect((await call(second.access_token)).status).toBe(200);
    expect((await call(first.access_token)).status).toBe(401);
    expect(await grantsOf(id)).toHaveLength(1);
  });

  it('gives two agents that ask at once their own choice', async () => {
    const [a, b] = [await newClient('A'), await newClient('B')];
    const queryA = (await person.open(linkFor(a))).query;
    const queryB = (await person.open(linkFor(b))).query;
    await person.post('/api/auth/mcp/oauth-grant', { oauth_query: queryA, permissions: ['write'] });
    await person.post('/api/auth/mcp/oauth-grant', { oauth_query: queryB, permissions: [] });
    const done = (await person.post('/api/auth/oauth2/consent', { accept: true, oauth_query: queryA })).body;
    const code = new URL(done.url ?? done.redirect_uri).searchParams.get('code')!;
    const token = (await exchange(a, code)).body.access_token;
    const session = await json(await rest(token, '/api/v1/auth/mcp-session'));
    expect(session.body.data.permissions).toEqual(['read', 'write']);
  });

  it('connecting never uses up the plan, tool calls do', async () => {
    const { access_token: token } = await tokensFor(person, await newClient('Busy'));
    const many = (method: string, params: unknown) =>
      Promise.all(Array.from({ length: 25 }, () => call(token, method, params)));
    expect((await many('tools/list', {})).every((r) => r.status === 200)).toBe(true);
    const calls = await many('tools/call', { name: 'list_boards', arguments: {} });
    expect(calls.some((r) => r.status === 429)).toBe(true);
    expect((await call(token)).status).toBe(200);
  });
});

describe('people who connected an agent before', () => {
  it('get a clean "sign in again", and the agent can use its old id', async () => {
    expect((await call('header.payload.signature')).status).toBe(401);
    const old = await json(
      await fetch(`${mcp}/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: 'grant_type=refresh_token&refresh_token=mcp_rt_old&client_id=mcp_known',
      }),
    );
    expect([old.status, old.body.error]).toEqual([400, 'invalid_grant']);

    const copied = await sql`SELECT client_id FROM auth_oauth_clients WHERE client_id LIKE 'mcp_%'`;
    expect(copied.map((c) => c.client_id)).toEqual(['mcp_known']);
    const tokens = await tokensFor(person, 'mcp_known');
    expect((await call(tokens.access_token)).status).toBe(200);
    expect((await refresh('mcp_known', tokens.refresh_token)).status).toBe(200);
  });

  it('keep their API keys', async () => {
    const made = await person.post('/api/v1/auth/api-keys', { displayName: 'Script' });
    const key = made.body.data.fullKey;
    expect((await call(key)).status).toBe(200);
    expect((await rest(key, '/api/v1/boards')).status).toBe(200);
  });
});

describe('ending access', () => {
  it('signing out of the browser does not disconnect agents', async () => {
    const browser = new Browser();
    await browser.signIn(email, password);
    const id = await newClient('Stays');
    const tokens = await tokensFor(browser, id);
    expect((await browser.post('/api/auth/sign-out', {})).status).toBe(200);
    const next = await refresh(id, tokens.refresh_token);
    expect(next.status, JSON.stringify(next.body)).toBe(200);
    expect((await call(next.body.access_token)).status).toBe(200);
  });

  it('cleanup drops strangers and dead connections, and nothing in use', async () => {
    const [unused, used, dead] = [await newClient('Unused'), await newClient('Used'), await newClient('Dead')];
    const tokens = await tokensFor(person, used);
    await tokensFor(person, dead);
    await sql`UPDATE auth_oauth_clients SET created_at = now() - interval '2 days'`;
    await sql`UPDATE auth_accounts SET updated_at = now() - interval '2 hours'`;
    await sql`UPDATE mcp_grants SET created_at = now() - interval '1 hour' WHERE client_id IN (${used}, ${dead})`;
    // Halfway through a refresh the old token is revoked and the new one not saved yet.
    await sql`UPDATE auth_oauth_access_tokens SET expires_at = now() WHERE client_id = ${dead}`;
    await sql`UPDATE auth_oauth_refresh_tokens SET revoked = now() WHERE client_id = ${dead}`;
    await clean();
    expect(await grantsOf(dead)).toHaveLength(1);
    await sql`UPDATE auth_oauth_refresh_tokens SET revoked = now() - interval '6 minutes' WHERE client_id = ${dead}`;
    await clean();
    expect(await grantsOf(dead)).toHaveLength(0);
    const left = (await sql`SELECT client_id FROM auth_oauth_clients`).map((r) => r.client_id);
    expect(left).toEqual(expect.arrayContaining([used, dead]));
    expect(left).not.toContain(unused);
    expect((await call(tokens.access_token)).status).toBe(200);
  });

  it('a password reset ends agents, API keys and other sessions', async () => {
    const id = await newClient('Before reset');
    const tokens = await tokensFor(person, id);
    const made = await person.post('/api/v1/auth/api-keys', { displayName: 'Old key' });
    const key = made.body.data.fullKey;
    expect((await call(tokens.access_token)).status).toBe(200);

    await person.post('/api/auth/email-otp/request-password-reset', { email });
    await vi.waitFor(() => expect(mail.get(email)).toBeTruthy());
    const reset = await person.post('/api/auth/email-otp/reset-password', {
      email,
      otp: mail.get(email),
      password: randomUUID(),
    });
    expect(reset.status, JSON.stringify(reset.body)).toBe(200);

    expect((await call(tokens.access_token)).status).toBe(401);
    expect((await refresh(id, tokens.refresh_token)).status).toBeGreaterThanOrEqual(400);
    expect((await call(key)).status).toBe(401);
    expect((await person.get('/api/v1/oauth/grants')).status).toBe(401);
    const left = await sql`SELECT 1 FROM mcp_grants g JOIN auth_users u ON u.id = g.user_id WHERE u.email = ${email}`;
    expect(left).toHaveLength(0);
  });
});
