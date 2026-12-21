# How agents sign in

Add `https://mcp.kanninja.com` as a connector in Claude, ChatGPT, Cursor or any MCP
client, and sign in. Nothing to paste. `https://mcp.kanninja.com/mcp` is the same
endpoint. Agents without a browser (CI, scripts) send a `ninja_live_…` API key as
the bearer token instead.

## Who does what

| Host | Role |
|---|---|
| `mcp.kanninja.com` (`mcp-remote`) | The MCP endpoint. Holds no secret and no database: it asks the API whose token it was given. |
| `api.kanninja.com` (`backend`) | The sign-in server: Better Auth with `@better-auth/oauth-provider` and `@better-auth/cimd`, under `/api/auth`. |
| `kanninja.com` (`frontend`) | The pages a person sees: `/oauth/sign-in`, `/oauth/consent`, `/oauth/error`. |

## The steps

1. The client calls the endpoint and gets a 401 with `WWW-Authenticate: Bearer
   resource_metadata="…", scope="kanninja:mcp offline_access"`.
2. It reads `/.well-known/oauth-protected-resource` there, then
   `/.well-known/oauth-authorization-server/api/auth` on the API.
3. It names itself: by an https address it controls (CIMD) or by registering (DCR).
4. The browser opens `/api/auth/oauth2/authorize`, which sends it to our pages with a
   signed query after the `#`. We always ask, even right after an approval.
5. The consent page saves what the person allowed as a row in `mcp_grants`, then
   posts the consent. Better Auth ties every token to that row.

## Permissions are on the grant, and the API enforces them

There is one scope, `kanninja:mcp`. What an agent may do is on its grant:

| Permission | Means |
|---|---|
| `read` | Boards, columns, tasks, labels, comments, search. Always there. |
| `write` | Create, change and delete those. |
| `integrations` | See connected integrations and start a sync. |

`backend/src/middleware/mcp-permissions.ts` lists every API request an agent may make.
**A request that is not on the list is refused**, so a new route is closed to agents
until someone adds it. `mcp-permissions.test.ts` runs every MCP tool and fails when a
tool needs a request the list does not allow. Agents never reach API keys, billing,
clans or other agents' connections.

## Ending access

- Settings, *Connected agents*, Disconnect: ends that agent at once.
- A password reset ends every agent, API key and browser session.
- Signing out of the browser does not disconnect agents.
- Signing in again from the same client replaces its old connection. A client that
  names itself by an https address has the same id on every computer, so there only a
  connection made from the same browser session is replaced.

- An old refresh token that turns up again may be stolen, so its connection ends. The
  person's other connections stay.

Access tokens last an hour, refresh tokens rotate. Both are stored as hashes.

A client that names itself by an https address is read from that address. We keep the
answer for an hour, and use the last good one for a day while the site is down. If it
cannot be read at all, the agent gets a 503, not "bad token", so it does not throw a
good sign-in away.

## Before you change it

- `pnpm --filter @kanninja/backend test:integration` runs the whole flow with the
  official MCP client against a real Postgres. CI runs it before every deploy.
- Keep `better-auth`, `@better-auth/oauth-provider` and `@better-auth/cimd` on the same
  exact version. `lib/mcp-oauth.test.ts` fails when an upgrade needs a new column.
- The tables `oauth_clients`, `oauth_authorization_requests`,
  `oauth_authorization_codes` and `oauth_refresh_tokens` belong to the hand-written
  server this replaced in December 2026. Nothing reads them. They, and the
  `MCP_JWT_SECRET` and `MCP_S2S_TOKEN` secrets, stay for one release so a rollback
  works. (`MCP_JWT_SECRET` is also the fallback key for realtime tickets; see
  `config/env.ts` before removing it.)
