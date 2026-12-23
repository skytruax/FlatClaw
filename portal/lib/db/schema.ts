import { sql } from "drizzle-orm";
import {
  sqliteTable,
  text,
  integer,
  foreignKey,
  primaryKey,
  index,
  unique,
} from "drizzle-orm/sqlite-core";

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  role: text("role", { enum: ["admin", "user"] }).notNull().default("user"),
  agentId: text("agent_id").unique(),
  identityName: text("identity_name"),
  identityEmoji: text("identity_emoji"),
  identityAvatar: text("identity_avatar"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  lastLoginAt: integer("last_login_at", { mode: "timestamp_ms" }),
});

export const secrets = sqliteTable(
  "secrets",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    ciphertext: text("ciphertext").notNull(),
    iv: text("iv").notNull(),
    authTag: text("auth_tag").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    lastUsedAt: integer("last_used_at", { mode: "timestamp_ms" }),
  },
  (t) => [unique("secrets_user_name").on(t.userId, t.name)],
);

export const oauthTokens = sqliteTable(
  "oauth_tokens",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider", { enum: ["google"] }).notNull(),
    googleSub: text("google_sub"),
    // Per-token IV + authTag because each AES-GCM seal produces its own.
    accessTokenCipher: text("access_token_cipher").notNull(),
    accessIv: text("access_iv").notNull(),
    accessAuthTag: text("access_auth_tag").notNull(),
    refreshTokenCipher: text("refresh_token_cipher"),
    refreshIv: text("refresh_iv"),
    refreshAuthTag: text("refresh_auth_tag"),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }),
    scope: text("scope"),
    email: text("email"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => [unique("oauth_tokens_user_provider").on(t.userId, t.provider)],
);

export const cpanelCredentials = sqliteTable(
  "cpanel_credentials",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // Plaintext metadata — never sensitive on its own.
    username: text("username").notNull(),
    serverUrl: text("server_url").notNull(),
    verifySsl: integer("verify_ssl", { mode: "boolean" }).notNull().default(true),
    // The cPanel API token is the only true secret here. AES-256-GCM with the
    // portal's PORTAL_SECRETS_KEY and an AAD that pins this row to its scope
    // (see lib/credentials/cpanel.ts).
    apiTokenCipher: text("api_token_cipher").notNull(),
    iv: text("iv").notNull(),
    authTag: text("auth_tag").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    lastUsedAt: integer("last_used_at", { mode: "timestamp_ms" }),
  },
  (t) => [unique("cpanel_credentials_user").on(t.userId)],
);

export const jiraCredentials = sqliteTable(
  "jira_credentials",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // Plaintext metadata — not sensitive on its own.
    // The Atlassian account email + the workspace URL the user generated
    // the API token under (e.g. https://kirktechsolutions.atlassian.net).
    email: text("email").notNull(),
    workspaceUrl: text("workspace_url").notNull(),
    // Atlassian API token. Cloud uses HTTP Basic with `<email>:<token>`
    // — the token alone is the secret, paired with the email at request
    // time. AES-256-GCM sealed with PORTAL_SECRETS_KEY; AAD pins each
    // row to (userId, "jira-credentials").
    apiTokenCipher: text("api_token_cipher").notNull(),
    iv: text("iv").notNull(),
    authTag: text("auth_tag").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    lastUsedAt: integer("last_used_at", { mode: "timestamp_ms" }),
  },
  (t) => [unique("jira_credentials_user").on(t.userId)],
);

export const caldavCredentials = sqliteTable(
  "caldav_credentials",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // Plaintext metadata — not sensitive on its own.
    email: text("email").notNull(),
    davUrl: text("dav_url").notNull(),
    imapHost: text("imap_host"),
    imapPort: integer("imap_port"),
    imapSecure: integer("imap_secure", { mode: "boolean" }),
    smtpHost: text("smtp_host"),
    smtpPort: integer("smtp_port"),
    smtpSecure: integer("smtp_secure", { mode: "boolean" }),
    // The mailbox-account password is the only true secret. AES-256-GCM
    // sealed with PORTAL_SECRETS_KEY; AAD pins each row to (userId, scope).
    passwordCipher: text("password_cipher").notNull(),
    iv: text("iv").notNull(),
    authTag: text("auth_tag").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    lastUsedAt: integer("last_used_at", { mode: "timestamp_ms" }),
  },
  (t) => [unique("caldav_credentials_user").on(t.userId)],
);

/**
 * Generic per-(user, service) credential vault. Replaces the bespoke
 * per-service credential tables with one shape every managed
 * MCP service can use — so adding a service (public or private) needs no new
 * table, and the public schema carries no private-service-specific columns.
 *
 *   - `data`     — JSON of non-secret metadata the service needs (username,
 *                  server URL, role, vertical, host/port, …). Service-defined.
 *   - secret*    — optional AES-256-GCM sealed secret (api token / password).
 *                  Null for services with no secret (e.g. a demo role tuple).
 *                  Sealed with PORTAL_SECRETS_KEY; AAD pins (userId, service).
 */
export const serviceCredentials = sqliteTable(
  "service_credentials",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    service: text("service").notNull(),
    data: text("data", { mode: "json" }),
    secretCipher: text("secret_cipher"),
    secretIv: text("secret_iv"),
    secretAuthTag: text("secret_auth_tag"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    lastUsedAt: integer("last_used_at", { mode: "timestamp_ms" }),
  },
  (t) => [unique("service_credentials_user_service").on(t.userId, t.service)],
);

/**
 * Generic per-(service, role, tool-group) enable matrix. Any service can
 * declare tool groups and
 * have a tenant-admin matrix gate them per role. The service's plugin reads
 * the rows for the connected user's role and emits the enabled-group set into
 * the MCP's env. (RBAC invocation-time enforcement layers on top of this.)
 */
export const serviceToolGroupPolicy = sqliteTable(
  "service_tool_group_policy",
  {
    id: text("id").primaryKey(),
    service: text("service").notNull(),
    role: text("role").notNull(),
    groupId: text("group_id").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => [
    unique("service_tool_group_policy_svc_role_group").on(
      t.service,
      t.role,
      t.groupId,
    ),
  ],
);

/**
 * Tenant-level enable/disable per managed service. The dispatcher consults
 * this table whenever it provisions a per-user MCP — service must be
 * enabled here AND the user must have credentials in their vault for the
 * MCP to be registered in openclaw config. Updated only by admins.
 */
export const serviceSettings = sqliteTable("service_settings", {
  service: text("service").primaryKey(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(false),
  // UI-only visibility flag (separate from `enabled`). When true the service's
  // connection card is hidden from the per-user connections panel — used to
  // simplify a demo without disabling/deprovisioning the service. Toggled from
  // the admin Settings page; does NOT touch provisioning.
  hidden: integer("hidden", { mode: "boolean" }).notNull().default(false),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

/**
 * Tenant-level allowlist for openclaw OOTB skills. Default-deny: a skill is
 * only visible to any agent if it has a row here with `enabled = true`.
 *
 * Enforced via per-agent allowlist (`agents.entries.<id>.skills` in
 * openclaw config), NOT by writing `skills.entries.<name>.enabled = false`
 * globally. That keeps openclaw config minimal and lets us layer Cedar
 * policies on top later without competing with explicit-disable writes.
 */
export const tenantSkillSettings = sqliteTable("tenant_skill_settings", {
  skill: text("skill").primaryKey(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(false),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

/**
 * Per-(user, service) OAuth tokens. Replaces the legacy `oauth_tokens` table
 * which was hardcoded to provider="google". Each service plugin (gmail,
 * slack, notion, jira, hubspot, github-oauth, ...) writes its tokens here
 * and reads them back via lib/credentials/oauth.ts.
 *
 * The plain `service` column matches the plugin's `service` id (managed-mcp
 * descriptor). `identity` carries provider-specific account info (gmail
 * email, slack workspace, jira cloud id) for display in the admin UI.
 */
export const serviceOauthTokens = sqliteTable(
  "service_oauth_tokens",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    service: text("service").notNull(),
    identity: text("identity"),
    accessTokenCipher: text("access_token_cipher").notNull(),
    accessIv: text("access_iv").notNull(),
    accessAuthTag: text("access_auth_tag").notNull(),
    refreshTokenCipher: text("refresh_token_cipher"),
    refreshIv: text("refresh_iv"),
    refreshAuthTag: text("refresh_auth_tag"),
    scope: text("scope"),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => [unique("service_oauth_tokens_user_service").on(t.userId, t.service)],
);

/**
 * Per-tenant OAuth-app config. Each service plugin that uses the OAuth
 * flow needs a client_id + client_secret + redirect_uri configured ONCE
 * by the tenant admin (not per-user). Replaces the Google-only
 * `oauth_app_config` singleton.
 */
export const serviceOauthApps = sqliteTable("service_oauth_apps", {
  service: text("service").primaryKey(),
  clientId: text("client_id").notNull(),
  clientSecretCipher: text("client_secret_cipher").notNull(),
  clientSecretIv: text("client_secret_iv").notNull(),
  clientSecretAuthTag: text("client_secret_auth_tag").notNull(),
  redirectUri: text("redirect_uri").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export const oauthAppConfig = sqliteTable("oauth_app_config", {
  id: integer("id").primaryKey(),
  googleClientId: text("google_client_id"),
  googleClientSecretCipher: text("google_client_secret_cipher"),
  iv: text("iv"),
  authTag: text("auth_tag"),
  redirectUri: text("redirect_uri"),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

export const agentCapabilities = sqliteTable(
  "agent_capabilities",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    capabilityToken: text("capability_token").notNull().unique(),
    scope: text("scope").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
  },
  (t) => [unique("agent_capabilities_user_scope").on(t.userId, t.scope)],
);

export const sessionsMeta = sqliteTable(
  "sessions_meta",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    openclawSessionKey: text("openclaw_session_key").notNull(),
    title: text("title"),
    lastMessageAt: integer("last_message_at", { mode: "timestamp_ms" }),
    messageCount: integer("message_count").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => [index("sessions_meta_user_recent").on(t.userId, t.lastMessageAt)],
);

export const auditLog = sqliteTable(
  "audit_log",
  {
    id: text("id").primaryKey(),
    actorUserId: text("actor_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    action: text("action").notNull(),
    targetUserId: text("target_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    metadata: text("metadata", { mode: "json" }),
    ts: integer("ts", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => [index("audit_log_actor_ts").on(t.actorUserId, t.ts)],
);

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Secret = typeof secrets.$inferSelect;
export type OAuthToken = typeof oauthTokens.$inferSelect;
export type AgentCapability = typeof agentCapabilities.$inferSelect;
export type SessionMeta = typeof sessionsMeta.$inferSelect;
export type CpanelCredential = typeof cpanelCredentials.$inferSelect;
export type NewCpanelCredential = typeof cpanelCredentials.$inferInsert;
export type CaldavCredential = typeof caldavCredentials.$inferSelect;
export type NewCaldavCredential = typeof caldavCredentials.$inferInsert;
export type JiraCredential = typeof jiraCredentials.$inferSelect;
export type NewJiraCredential = typeof jiraCredentials.$inferInsert;
export type ServiceOauthToken = typeof serviceOauthTokens.$inferSelect;
export type NewServiceOauthToken = typeof serviceOauthTokens.$inferInsert;
export type ServiceOauthApp = typeof serviceOauthApps.$inferSelect;
export type NewServiceOauthApp = typeof serviceOauthApps.$inferInsert;

/**
 * One row per per-user gateway (FLATCLAW_GATEWAY_MODE=per-user): where its
 * state lives, which loopback port it listens on, the Unix account it runs as
 * (null when the portal is not root), and its gateway token, AES-256-GCM
 * sealed with PORTAL_SECRETS_KEY (AAD pins the row to its agent). Shared mode
 * never writes here. See lib/gateways/.
 */
export const agentGateways = sqliteTable("agent_gateways", {
  agentId: text("agent_id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  stateDir: text("state_dir").notNull(),
  port: integer("port").notNull().unique(),
  uid: integer("uid"),
  gid: integer("gid"),
  unixUser: text("unix_user"),
  tokenSealed: text("token_sealed").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

/**
 * Operator settings the portal owns, as key/value. Today: the inference
 * endpoint (`inference.*`), so an admin can point every gateway at a model
 * server from the portal instead of editing a Northflank secret and
 * redeploying. Values are not secret; secrets stay in the vault tables.
 */
export const portalSettings = sqliteTable("portal_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .default(sql`(unixepoch() * 1000)`),
});

// The v1 clients share an access policy, never a device credential. Membership
// only narrows what the user's existing OpenClaw connections already allow.
export const flatcodeAccess = sqliteTable("flatcode_access", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(false),
  modelIds: text("model_ids", { mode: "json" }).$type<string[]>().notNull(),
  defaultModelId: text("default_model_id").notNull(),
  reasoning: text("reasoning", { mode: "json" }).$type<import("../flatcode/reasoning").ReasoningRules>().notNull().default({}),
  services: text("services", { mode: "json" }).$type<string[]>().notNull(),
  workspaceIds: text("workspace_ids", { mode: "json" }).$type<string[]>().notNull(),
  weeklyTokenLimit: integer("weekly_token_limit"),
  instructions: text("instructions").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
});

export const flatcodeKeys = sqliteTable("flatcode_keys", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  secretHash: text("secret_hash").notNull(),
  createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }),
  revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
  lastUsedAt: integer("last_used_at", { mode: "timestamp_ms" }),
  lastPanel: text("last_panel"),
  lastDevice: text("last_device"),
}, (t) => [index("flatcode_keys_user").on(t.userId)]);

export const flatcodeUsage = sqliteTable("flatcode_usage", {
  day: text("day").notNull(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  keyId: text("key_id").notNull().references(() => flatcodeKeys.id, { onDelete: "cascade" }),
  modelId: text("model_id").notNull(),
  requests: integer("requests").notNull().default(0),
  refused: integer("refused").notNull().default(0),
  inputTokens: integer("input_tokens").notNull().default(0),
  cachedTokens: integer("cached_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
}, (t) => [primaryKey({ columns: [t.day, t.keyId, t.modelId] }), index("flatcode_usage_week").on(t.userId, t.day)]);

export const flatCrateManagedServices = sqliteTable("flat_crate_managed_services", {
  service: text("service").primaryKey(),
});

export const flatCrates = sqliteTable("flat_crates", {
  id: text("id").primaryKey(),
  allowAddons: integer("allow_addons", { mode: "boolean" }).notNull().default(false),
  name: text("name").notNull(),
  seed: text("seed").unique(),
  revision: integer("revision").notNull().default(1),
});

export const flatCrateMembers = sqliteTable("flat_crate_members", {
  crateId: text("crate_id").notNull().references(() => flatCrates.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  files: text("files", { enum: ["read", "write"] }).notNull().default("read"),
}, t => [primaryKey({ columns: [t.crateId, t.userId] }), index("flat_crate_user").on(t.userId)]);

export const flatCrateServices = sqliteTable("flat_crate_member_services", {
  crateId: text("crate_id").notNull(),
  userId: text("user_id").notNull(),
  service: text("service").notNull(),
  mode: text("mode", { enum: ["read", "write"] }).notNull(),
}, t => [
  primaryKey({ columns: [t.crateId, t.userId, t.service] }),
  foreignKey({ columns: [t.crateId, t.userId], foreignColumns: [flatCrateMembers.crateId, flatCrateMembers.userId] }).onDelete("cascade"),
]);

// A review requirement belongs to the team, never to a member or grant.
export const flatCrateToolReviews = sqliteTable("flat_crate_tool_reviews", {
  crateId: text("crate_id").notNull().references(() => flatCrates.id, { onDelete: "cascade" }),
  service: text("service").notNull(),
  tool: text("tool").notNull(),
}, t => [primaryKey({ columns: [t.crateId, t.service, t.tool] })]);

export const addonDefaults = sqliteTable("addon_defaults", {
  service: text("service").primaryKey(),
});

export const personalAddons = sqliteTable("personal_addons", {
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  service: text("service").notNull(),
}, t => [primaryKey({ columns: [t.userId, t.service] })]);

export const teamAddons = sqliteTable("team_addons", {
  crateId: text("crate_id").notNull(),
  userId: text("user_id").notNull(),
  service: text("service").notNull(),
}, t => [
  primaryKey({ columns: [t.crateId, t.userId, t.service] }),
  foreignKey({ columns: [t.crateId, t.userId], foreignColumns: [flatCrateMembers.crateId, flatCrateMembers.userId] }).onDelete("cascade"),
]);

export const flatcodeApprovals = sqliteTable("flatcode_approvals", {
  crateId: text("crate_id").references(() => flatCrates.id),
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  keyId: text("key_id").notNull().references(() => flatcodeKeys.id, { onDelete: "cascade" }),
  agentId: text("agent_id").notNull(),
  service: text("service").notNull(),
  tool: text("tool").notNull(),
  sealed: text("sealed"),
  status: text("status").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  decidedAt: integer("decided_at", { mode: "timestamp_ms" }),
  decidedBy: text("decided_by").references(() => users.id, { onDelete: "set null" }),
  confirmationRef: text("confirmation_ref"),
}, (t) => [index("flatcode_pending").on(t.status, t.expiresAt)]);
