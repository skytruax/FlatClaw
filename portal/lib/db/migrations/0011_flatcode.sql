CREATE TABLE flatcode_access (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  enabled INTEGER DEFAULT 0 NOT NULL,
  model_ids TEXT NOT NULL,
  default_model_id TEXT NOT NULL,
  services TEXT NOT NULL,
  workspace_ids TEXT NOT NULL,
  weekly_token_limit INTEGER,
  instructions TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE flatcode_keys (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  secret_hash TEXT NOT NULL,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  revoked_at INTEGER,
  last_used_at INTEGER,
  last_panel TEXT,
  last_device TEXT
);
--> statement-breakpoint
CREATE INDEX flatcode_keys_user ON flatcode_keys(user_id);
--> statement-breakpoint
CREATE TABLE flatcode_usage (
  day TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key_id TEXT NOT NULL REFERENCES flatcode_keys(id) ON DELETE CASCADE,
  model_id TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  refused INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  cached_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, key_id, model_id)
);
--> statement-breakpoint
CREATE INDEX flatcode_usage_week ON flatcode_usage(user_id, day);
--> statement-breakpoint
CREATE TABLE flatcode_approvals (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key_id TEXT NOT NULL REFERENCES flatcode_keys(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL,
  service TEXT NOT NULL,
  tool TEXT NOT NULL,
  sealed TEXT,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  decided_at INTEGER,
  decided_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  confirmation_ref TEXT
);
--> statement-breakpoint
CREATE INDEX flatcode_pending ON flatcode_approvals(status, expires_at);
