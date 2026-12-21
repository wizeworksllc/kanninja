import { z } from 'zod';
import 'dotenv/config';

const envSchema = z.object({
  PORT: z.coerce.number().default(3002),
  HOST: z.string().default('0.0.0.0'),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),

  // The REST API the MCP server proxies tool calls to. Each request runs as
  // the user identified by the bearer token on the request — no shared
  // identity, no shared key.
  KANNINJA_API_URL: z.string().url().default('https://api.kanninja.com'),

  // This server's public origin, no path and no trailing slash. It is the
  // address people paste into their agent, and the `resource` tokens are for;
  // the backend must have the same value.
  MCP_PUBLIC_URL: z.string().url().default('https://mcp.kanninja.com'),

  // Comma-separated host allowlist for the inbound Origin header. Requests
  // with no Origin (server-to-server, CLIs) are always allowed; a request
  // that carries an Origin must resolve to one of these hosts (or a
  // subdomain). localhost is included so the MCP Inspector works.
  MCP_ALLOWED_ORIGINS: z
    .string()
    .default(
      'claude.ai,claude.com,anthropic.com,chatgpt.com,openai.com,gemini.google.com,aistudio.google.com,kanninja.com,localhost,127.0.0.1',
    ),
});

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    console.error('Invalid environment variables:');
    console.error(result.error.format());
    process.exit(1);
  }
  return result.data;
}

export const env = loadEnv();
