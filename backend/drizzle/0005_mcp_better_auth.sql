CREATE TABLE "auth_oauth_access_tokens" (
	"id" text PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"client_id" text NOT NULL,
	"session_id" text,
	"user_id" text,
	"reference_id" text,
	"authorization_code_id" text,
	"resources" text[],
	"requested_user_info_claims" text[],
	"refresh_id" text,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"revoked" timestamp with time zone,
	"confirmation" jsonb,
	"scopes" text[] NOT NULL,
	CONSTRAINT "auth_oauth_access_tokens_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "auth_oauth_client_assertions" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth_oauth_client_resources" (
	"id" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"resource_id" text NOT NULL,
	"metadata" jsonb,
	"created_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "auth_oauth_clients" (
	"id" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"client_secret" text,
	"client_discovery_id" text,
	"disabled" boolean,
	"skip_consent" boolean,
	"enable_end_session" boolean,
	"subject_type" text,
	"scopes" text[],
	"client_credentials_scopes" text[],
	"user_id" text,
	"created_at" timestamp with time zone,
	"updated_at" timestamp with time zone,
	"name" text,
	"uri" text,
	"icon" text,
	"contacts" text[],
	"tos" text,
	"policy" text,
	"software_id" text,
	"software_version" text,
	"software_statement" text,
	"redirect_uris" text[] NOT NULL,
	"post_logout_redirect_uris" text[],
	"backchannel_logout_uri" text,
	"backchannel_logout_session_required" boolean,
	"token_endpoint_auth_method" text,
	"application_type" text,
	"jwks" text,
	"jwks_uri" text,
	"grant_types" text[],
	"response_types" text[],
	"require_pkce" boolean,
	"dpop_bound_access_tokens" boolean,
	"reference_id" text,
	"metadata" jsonb,
	"last_grant_at" timestamp with time zone,
	CONSTRAINT "auth_oauth_clients_client_id_unique" UNIQUE("client_id")
);
--> statement-breakpoint
CREATE TABLE "auth_oauth_consents" (
	"id" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"user_id" text,
	"reference_id" text,
	"resources" text[],
	"requested_user_info_claims" text[],
	"scopes" text[] NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth_oauth_refresh_tokens" (
	"id" text PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"client_id" text NOT NULL,
	"session_id" text,
	"user_id" text NOT NULL,
	"reference_id" text,
	"authorization_code_id" text,
	"resources" text[],
	"requested_user_info_claims" text[],
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"revoked" timestamp with time zone,
	"rotated_at" timestamp with time zone,
	"rotation_replay_response" text,
	"rotation_replay_expires_at" timestamp with time zone,
	"auth_time" timestamp with time zone,
	"confirmation" jsonb,
	"scopes" text[] NOT NULL,
	CONSTRAINT "auth_oauth_refresh_tokens_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "auth_oauth_resources" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"name" text NOT NULL,
	"access_token_ttl" integer,
	"refresh_token_ttl" integer,
	"signing_algorithm" text,
	"signing_key_id" text,
	"allowed_scopes" text[],
	"custom_claims" jsonb,
	"dpop_bound_access_tokens_required" boolean,
	"disabled" boolean,
	"created_at" timestamp with time zone,
	"updated_at" timestamp with time zone,
	"policy_version" integer,
	"metadata" jsonb,
	CONSTRAINT "auth_oauth_resources_identifier_unique" UNIQUE("identifier")
);
--> statement-breakpoint
CREATE TABLE "mcp_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"client_id" text NOT NULL,
	"session_id" text NOT NULL,
	"permissions" text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "auth_oauth_access_tokens" ADD CONSTRAINT "auth_oauth_access_tokens_client_id_auth_oauth_clients_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."auth_oauth_clients"("client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_oauth_access_tokens" ADD CONSTRAINT "auth_oauth_access_tokens_session_id_auth_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."auth_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_oauth_access_tokens" ADD CONSTRAINT "auth_oauth_access_tokens_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_oauth_access_tokens" ADD CONSTRAINT "auth_oauth_access_tokens_refresh_id_auth_oauth_refresh_tokens_id_fk" FOREIGN KEY ("refresh_id") REFERENCES "public"."auth_oauth_refresh_tokens"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_oauth_client_resources" ADD CONSTRAINT "auth_oauth_client_resources_client_id_auth_oauth_clients_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."auth_oauth_clients"("client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_oauth_client_resources" ADD CONSTRAINT "auth_oauth_client_resources_resource_id_auth_oauth_resources_identifier_fk" FOREIGN KEY ("resource_id") REFERENCES "public"."auth_oauth_resources"("identifier") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_oauth_clients" ADD CONSTRAINT "auth_oauth_clients_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_oauth_consents" ADD CONSTRAINT "auth_oauth_consents_client_id_auth_oauth_clients_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."auth_oauth_clients"("client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_oauth_consents" ADD CONSTRAINT "auth_oauth_consents_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_oauth_refresh_tokens" ADD CONSTRAINT "auth_oauth_refresh_tokens_client_id_auth_oauth_clients_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."auth_oauth_clients"("client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_oauth_refresh_tokens" ADD CONSTRAINT "auth_oauth_refresh_tokens_session_id_auth_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."auth_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_oauth_refresh_tokens" ADD CONSTRAINT "auth_oauth_refresh_tokens_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_grants" ADD CONSTRAINT "mcp_grants_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_grants" ADD CONSTRAINT "mcp_grants_client_id_auth_oauth_clients_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."auth_oauth_clients"("client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "auth_oauth_access_tokens_client_id_idx" ON "auth_oauth_access_tokens" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_access_tokens_session_id_idx" ON "auth_oauth_access_tokens" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_access_tokens_user_id_idx" ON "auth_oauth_access_tokens" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_access_tokens_reference_id_idx" ON "auth_oauth_access_tokens" USING btree ("reference_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_access_tokens_code_id_idx" ON "auth_oauth_access_tokens" USING btree ("authorization_code_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_access_tokens_refresh_id_idx" ON "auth_oauth_access_tokens" USING btree ("refresh_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_client_resources_client_id_idx" ON "auth_oauth_client_resources" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_client_resources_resource_id_idx" ON "auth_oauth_client_resources" USING btree ("resource_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_clients_user_id_idx" ON "auth_oauth_clients" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_consents_client_id_idx" ON "auth_oauth_consents" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_consents_user_id_idx" ON "auth_oauth_consents" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_consents_reference_id_idx" ON "auth_oauth_consents" USING btree ("reference_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_refresh_tokens_client_id_idx" ON "auth_oauth_refresh_tokens" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_refresh_tokens_session_id_idx" ON "auth_oauth_refresh_tokens" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_refresh_tokens_user_id_idx" ON "auth_oauth_refresh_tokens" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_refresh_tokens_reference_id_idx" ON "auth_oauth_refresh_tokens" USING btree ("reference_id");--> statement-breakpoint
CREATE INDEX "auth_oauth_refresh_tokens_code_id_idx" ON "auth_oauth_refresh_tokens" USING btree ("authorization_code_id");--> statement-breakpoint
CREATE INDEX "mcp_grants_user_id_idx" ON "mcp_grants" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "mcp_grants_client_id_idx" ON "mcp_grants" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "mcp_grants_session_id_idx" ON "mcp_grants" USING btree ("session_id");
--> statement-breakpoint
-- Agents that are connected today keep their client id, so they can ask again
-- without being removed and added. Their tokens cannot move: every person
-- approves each agent once more. Only return addresses the new server would
-- accept come along; the old one never checked.
INSERT INTO "auth_oauth_clients" ("id", "client_id", "name", "redirect_uris", "scopes", "token_endpoint_auth_method",
  "grant_types", "response_types", "require_pkce", "disabled", "created_at", "updated_at", "last_grant_at")
SELECT c."id"::text, c."client_id", c."client_name", c."redirect_uris", ARRAY['kanninja:mcp', 'offline_access'], 'none',
  ARRAY['authorization_code', 'refresh_token'], ARRAY['code'], true, false, now(), now(), now()
FROM "oauth_clients" c
WHERE EXISTS (SELECT 1 FROM "oauth_refresh_tokens" t WHERE t."client_id" = c."client_id" AND t."expires_at" > now())
  AND NOT EXISTS (SELECT 1 FROM unnest(c."redirect_uris") u
    WHERE u !~ '^(https://|http://(localhost|127\.0\.0\.1|\[::1\])[:/])');
