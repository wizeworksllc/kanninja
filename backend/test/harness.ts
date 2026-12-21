import { type ChildProcess, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  type OAuthClientProvider,
  UnauthorizedError,
} from '@modelcontextprotocol/sdk/client/auth.js';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';

/** The API and the hosted MCP server, both really running on a database of their own. */

const SERVER = process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:test@localhost:25440/postgres';
export const CALLBACK = 'http://127.0.0.1:47999/callback';
export const FRONTEND = 'http://localhost:3999';

export let sql: postgres.Sql;
export let api: string;
export let mcp: string;
export let clean: () => Promise<void>;

const freePort = () =>
  new Promise<number>((resolve) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });

/** Runs the migrations up to and including `tag`, so a test can put old rows in before the next. */
async function migrateUpTo(tag: string) {
  const folder = mkdtempSync(join(tmpdir(), 'kanninja-migrations-'));
  try {
    cpSync('drizzle', folder, { recursive: true });
    const file = join(folder, 'meta/_journal.json');
    const journal = JSON.parse(readFileSync(file, 'utf8'));
    const last = journal.entries.findIndex((e: { tag: string }) => e.tag === tag);
    writeFileSync(file, JSON.stringify({ ...journal, entries: journal.entries.slice(0, last + 1) }));
    await migrate(drizzle(sql), { migrationsFolder: folder });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** Agents connected through the hand-written server that 0005 replaces. */
async function seedOldAgents() {
  await sql`INSERT INTO oauth_clients (client_id, client_name, redirect_uris) VALUES
    ('mcp_known', 'Known agent', ${[CALLBACK]}), ('mcp_idle', 'Idle agent', ${[CALLBACK]}),
    ('mcp_bad', 'Bad agent', ${['javascript:alert(1)']})`;
  await sql`INSERT INTO auth_users (id, name, email) VALUES ('old', 'Old', 'old@example.com')`;
  const [old] = await sql`INSERT INTO profiles (user_id, email) VALUES ('old', 'old@example.com') RETURNING id`;
  for (const client of ['mcp_known', 'mcp_bad']) {
    await sql`INSERT INTO oauth_refresh_tokens (token_hash, client_id, user_id, scopes, expires_at)
      VALUES (${client}, ${client}, ${old.id}, ${['read:boards']}, now() + interval '9 days')`;
  }
}

/** Starts everything. Answers the function that stops it and drops the database. */
export async function start(): Promise<() => Promise<void>> {
  const database = `kanninja_it_${randomBytes(4).toString('hex')}`;
  const databaseUrl = Object.assign(new URL(SERVER), { pathname: `/${database}` }).href;
  const admin = postgres(SERVER, { max: 1, onnotice: () => {} });
  await admin.unsafe(`CREATE DATABASE ${database}`);
  sql = postgres(databaseUrl, { max: 2, onnotice: () => {} });
  await migrateUpTo('0004_drop_ai_interactions');
  await seedOldAgents();
  await migrateUpTo('0005_mcp_better_auth');

  const [apiPort, mcpPort] = [await freePort(), await freePort()];
  api = `http://localhost:${apiPort}`;
  mcp = `http://localhost:${mcpPort}`;
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: databaseUrl,
    BETTER_AUTH_SECRET: randomBytes(32).toString('hex'),
    BETTER_AUTH_URL: api,
    FRONTEND_URL: FRONTEND,
    MCP_PUBLIC_URL: mcp,
    AUTH_COOKIE_DOMAIN: '',
    // The Stripe client refuses to exist without a key. Nothing here calls it.
    STRIPE_SECRET_KEY: 'sk_test_unused',
  });
  const { buildServer } = await import('../src/server.js');
  const server = await buildServer();
  await server.listen({ port: apiPort, host: 'localhost' });
  clean = (await import('../src/services/mcp-grant.service.js')).mcpGrantService.clean;

  const remote: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
    cwd: '../mcp-remote',
    env: { ...process.env, PORT: String(mcpPort), HOST: 'localhost', KANNINJA_API_URL: api },
    stdio: 'inherit',
  });
  await vi.waitFor(async () => expect((await fetch(`${mcp}/health`)).status).toBe(200), {
    timeout: 40_000,
    interval: 200,
  });

  return async () => {
    remote.kill();
    await server.close();
    await sql.end();
    await (await import('../src/db/index.js')).client.end();
    await admin.unsafe(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await admin.end();
  };
}

/** Plays the person's browser: one cookie jar, and the calls the pages make. */
export class Browser {
  private jar = new Map<string, string>();

  async fetch(url: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    if (this.jar.size) headers.set('cookie', [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '));
    const response = await fetch(url, { ...init, headers, redirect: 'manual' });
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(';');
      const at = pair.indexOf('=');
      if (/max-age=0/i.test(cookie)) this.jar.delete(pair.slice(0, at));
      else this.jar.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return response;
  }

  async post(path: string, body: unknown, origin = FRONTEND) {
    return json(
      await this.fetch(api + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin },
        body: JSON.stringify(body),
      }),
    );
  }
  get = async (path: string) => json(await this.fetch(api + path, { headers: { origin: FRONTEND } }));

  signUp = (email: string, password: string) =>
    this.post('/api/auth/sign-up/email', { email, password, name: email.split('@')[0] });
  signIn = (email: string, password: string) =>
    this.post('/api/auth/sign-in/email', { email, password });

  /** Open the agent's link. Answers the page the API sends the browser to, and its signed query. */
  async open(link: string): Promise<{ page: string; query: string; location: URL }> {
    // Better Auth answers a page load with a redirect and a script with JSON.
    // Node's fetch always says it is a script.
    const r = await json(await this.fetch(link));
    const target = r.headers.get('location') ?? r.body?.url;
    expect(target, JSON.stringify([r.status, r.body])).toBeTruthy();
    const location = new URL(target);
    return { page: location.pathname, query: location.hash.split('?')[1] ?? '', location };
  }

  /** The consent page: save the choice, then consent. Null denies. Answers where the browser goes back to. */
  async decide(query: string, permissions: string[] | null): Promise<URL> {
    if (permissions) {
      const saved = await this.post('/api/auth/mcp/oauth-grant', { oauth_query: query, permissions });
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    }
    const done = await this.post('/api/auth/oauth2/consent', {
      accept: permissions !== null,
      oauth_query: query,
    });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    return new URL(done.body.url ?? done.body.redirect_uri);
  }

  async approve(link: string, permissions: string[] = []): Promise<URL> {
    const { page, query } = await this.open(link);
    expect(page).toBe('/oauth/consent');
    return this.decide(query, permissions);
  }
}

/** An agent as the official SDK builds one, such as Claude. */
export class Agent implements OAuthClientProvider {
  info: any;
  saved: any;
  link!: URL;
  verifier!: string;
  constructor(
    readonly name: string,
    readonly clientMetadataUrl?: string,
  ) {}
  get redirectUrl() {
    return CALLBACK;
  }
  get clientMetadata() {
    return {
      client_name: this.name,
      redirect_uris: [CALLBACK],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    };
  }
  state = () => 'check*state';
  clientInformation = () => this.info;
  saveClientInformation = (info: unknown) => void (this.info = info);
  tokens = () => this.saved;
  saveTokens = (tokens: unknown) => void (this.saved = tokens);
  redirectToAuthorization = (url: URL) => void (this.link = url);
  saveCodeVerifier = (v: string) => void (this.verifier = v);
  codeVerifier = () => this.verifier;

  /** The first try: refused, and `link` is where the person must go. */
  async ask(address = mcp): Promise<StreamableHTTPClientTransport> {
    const transport = new StreamableHTTPClientTransport(new URL(address), { authProvider: this });
    await expect(new Client({ name: 'c', version: '1' }).connect(transport)).rejects.toThrow(
      UnauthorizedError,
    );
    return transport;
  }
  /** From a bare address to a working session. */
  async connect(person: Browser, permissions: string[] = [], address = mcp): Promise<Client> {
    const transport = await this.ask(address);
    const back = await person.approve(this.link.href, permissions);
    expect(back.searchParams.get('state')).toBe('check*state');
    await transport.finishAuth(back.searchParams.get('code')!);
    const client = new Client({ name: 'c', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(address), { authProvider: this }));
    return client;
  }
}

export const json = async (r: Response) => ({
  status: r.status,
  headers: r.headers,
  body: await r.json().catch(() => null),
});

const form = async (values: Record<string, string>) =>
  json(
    await fetch(`${api}/api/auth/oauth2/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(values),
    }),
  );

export const register = async (body: unknown) =>
  json(
    await fetch(`${api}/api/auth/oauth2/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );

export async function newClient(name: string, more = {}): Promise<string> {
  const r = await register({
    client_name: name,
    redirect_uris: [CALLBACK],
    token_endpoint_auth_method: 'none',
    ...more,
  });
  expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
  return r.body.client_id;
}

/** One MCP request with a bearer token. */
export const call = (token: string, method = 'tools/list', params: unknown = {}) =>
  fetch(mcp, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });

/** One request to the API itself with a bearer token. */
export const rest = (token: string, path: string, method = 'GET', body?: unknown) =>
  fetch(api + path, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

/** A sign-in made by hand, for the wrong turns the SDK never takes. */
const verifier = randomBytes(32).toString('base64url');

export const linkFor = (client_id: string, more: Record<string, string> = {}) =>
  `${api}/api/auth/oauth2/authorize?${new URLSearchParams({
    response_type: 'code',
    client_id,
    redirect_uri: CALLBACK,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    state: 'manual',
    resource: mcp,
    scope: 'kanninja:mcp',
    ...more,
  })}`;

export const exchange = (client_id: string, code: string, code_verifier = verifier) =>
  form({
    grant_type: 'authorization_code',
    code,
    code_verifier,
    client_id,
    redirect_uri: CALLBACK,
    resource: mcp,
  });

export const refresh = (client_id: string, refresh_token: string) =>
  form({ grant_type: 'refresh_token', refresh_token, client_id });

/** Approve and exchange in one go: the tokens of a new connection. */
export async function tokensFor(person: Browser, client: string, permissions: string[] = [], more = {}) {
  const back = await person.approve(linkFor(client, more), permissions);
  const r = await exchange(client, back.searchParams.get('code')!);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as { access_token: string; refresh_token: string };
}
