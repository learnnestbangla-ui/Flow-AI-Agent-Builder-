-- FlowPro hybrid integration gateway, MCP, OAuth, permissions and vector storage.
-- Every table is idempotent and carries a payload JSONB record for the store adapter.

CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ DEFAULT now());

-- Execution persistence (the original tables predate the generic payload adapter).
ALTER TABLE execution_steps ADD COLUMN IF NOT EXISTS workspace_id TEXT;
ALTER TABLE execution_steps ADD COLUMN IF NOT EXISTS payload JSONB;
ALTER TABLE execution_steps ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT now();
ALTER TABLE execution_logs ADD COLUMN IF NOT EXISTS workspace_id TEXT;
ALTER TABLE execution_logs ADD COLUMN IF NOT EXISTS payload JSONB;
ALTER TABLE execution_logs ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT now();

CREATE TABLE IF NOT EXISTS dead_letter_jobs (
  id TEXT PRIMARY KEY, workspace_id TEXT, execution_id TEXT, type TEXT, status TEXT DEFAULT 'dead',
  attempts INT DEFAULT 0, payload JSONB, error TEXT, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now()
);

-- MCP server registration and discovery.
CREATE TABLE IF NOT EXISTS mcp_servers (
  id TEXT PRIMARY KEY, workspace_id TEXT, name TEXT, transport TEXT, url TEXT, command TEXT,
  args JSONB DEFAULT '[]', env_encrypted TEXT, headers_encrypted TEXT, status TEXT DEFAULT 'disconnected',
  capabilities JSONB DEFAULT '{}', payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(workspace_id, name)
);
CREATE TABLE IF NOT EXISTS mcp_server_capabilities (
  id TEXT PRIMARY KEY, workspace_id TEXT, server_id TEXT REFERENCES mcp_servers(id) ON DELETE CASCADE,
  kind TEXT, name TEXT, payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS mcp_tools (
  id TEXT PRIMARY KEY, workspace_id TEXT, server_id TEXT REFERENCES mcp_servers(id) ON DELETE CASCADE,
  name TEXT, description TEXT, input_schema JSONB DEFAULT '{}', enabled BOOLEAN DEFAULT true,
  requires_approval BOOLEAN DEFAULT false, payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(server_id, name)
);
CREATE TABLE IF NOT EXISTS mcp_resources (
  id TEXT PRIMARY KEY, workspace_id TEXT, server_id TEXT REFERENCES mcp_servers(id) ON DELETE CASCADE,
  name TEXT, uri TEXT, description TEXT, payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(server_id, uri)
);
CREATE TABLE IF NOT EXISTS mcp_prompts (
  id TEXT PRIMARY KEY, workspace_id TEXT, server_id TEXT REFERENCES mcp_servers(id) ON DELETE CASCADE,
  name TEXT, description TEXT, payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(server_id, name)
);
CREATE TABLE IF NOT EXISTS mcp_tool_permissions (
  id TEXT PRIMARY KEY, workspace_id TEXT, agent_id TEXT REFERENCES ai_agents(id) ON DELETE CASCADE,
  server_id TEXT REFERENCES mcp_servers(id) ON DELETE CASCADE, tool_id TEXT REFERENCES mcp_tools(id) ON DELETE CASCADE,
  allowed BOOLEAN DEFAULT false, requires_approval BOOLEAN DEFAULT true, config JSONB DEFAULT '{}',
  payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now(), UNIQUE(agent_id, tool_id)
);
CREATE TABLE IF NOT EXISTS mcp_tool_executions (
  id TEXT PRIMARY KEY, workspace_id TEXT, agent_id TEXT, server_id TEXT, tool_id TEXT,
  status TEXT, input_json JSONB, output_json JSONB, error TEXT, duration_ms INT,
  payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS mcp_connection_logs (
  id TEXT PRIMARY KEY, workspace_id TEXT, server_id TEXT, level TEXT, message TEXT, meta JSONB,
  payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now()
);

-- OAuth 2.0 provider configuration, connections, tokens and short-lived states.
CREATE TABLE IF NOT EXISTS oauth_providers (
  id TEXT PRIMARY KEY, workspace_id TEXT, provider_key TEXT, name TEXT, authorization_url TEXT,
  token_url TEXT, revocation_url TEXT, scopes JSONB DEFAULT '[]', client_id TEXT,
  client_secret_encrypted TEXT, payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(workspace_id, provider_key)
);
CREATE TABLE IF NOT EXISTS oauth_connections (
  id TEXT PRIMARY KEY, workspace_id TEXT, provider_id TEXT REFERENCES oauth_providers(id) ON DELETE CASCADE,
  integration_id TEXT, account_label TEXT, status TEXT DEFAULT 'disconnected', expires_at TIMESTAMPTZ,
  payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS oauth_tokens (
  id TEXT PRIMARY KEY, workspace_id TEXT, connection_id TEXT REFERENCES oauth_connections(id) ON DELETE CASCADE,
  access_token_encrypted TEXT, refresh_token_encrypted TEXT, token_type TEXT, expires_at TIMESTAMPTZ,
  scope TEXT, payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS oauth_states (
  id TEXT PRIMARY KEY, workspace_id TEXT, state_hash TEXT UNIQUE, connection_id TEXT,
  verifier_encrypted TEXT, redirect_uri TEXT, expires_at TIMESTAMPTZ, payload JSONB,
  created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now()
);

-- Reusable connector registry and execution audit records.
CREATE TABLE IF NOT EXISTS connector_definitions (
  id TEXT PRIMARY KEY, workspace_id TEXT, name TEXT, category TEXT, auth_type TEXT,
  definition JSONB DEFAULT '{}', payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(workspace_id, name)
);
CREATE TABLE IF NOT EXISTS connector_actions (
  id TEXT PRIMARY KEY, workspace_id TEXT, connector_id TEXT REFERENCES connector_definitions(id) ON DELETE CASCADE,
  name TEXT, input_schema JSONB DEFAULT '{}', output_schema JSONB DEFAULT '{}', payload JSONB,
  created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now(), UNIQUE(connector_id, name)
);
CREATE TABLE IF NOT EXISTS connector_triggers (
  id TEXT PRIMARY KEY, workspace_id TEXT, connector_id TEXT REFERENCES connector_definitions(id) ON DELETE CASCADE,
  name TEXT, event TEXT, config JSONB DEFAULT '{}', payload JSONB,
  created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now(), UNIQUE(connector_id, name)
);
CREATE TABLE IF NOT EXISTS connector_execution_logs (
  id TEXT PRIMARY KEY, workspace_id TEXT, connector_id TEXT, action_id TEXT, status TEXT,
  request_meta JSONB, response_meta JSONB, error TEXT, payload JSONB,
  created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now()
);

-- Custom HTTP API builder configurations. Secrets are encrypted, never returned by list APIs.
CREATE TABLE IF NOT EXISTS custom_apis (
  id TEXT PRIMARY KEY, workspace_id TEXT, name TEXT, base_url TEXT, endpoint TEXT, method TEXT,
  config JSONB DEFAULT '{}', credentials_encrypted TEXT, payload JSONB,
  created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now(), UNIQUE(workspace_id, name)
);

-- Vector knowledge. embedding_vector is added only when pgvector is available.
CREATE TABLE IF NOT EXISTS vector_documents (
  id TEXT PRIMARY KEY, workspace_id TEXT, name TEXT, source_type TEXT, content_text TEXT,
  metadata JSONB DEFAULT '{}', status TEXT DEFAULT 'processing', payload JSONB,
  created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS vector_chunks (
  id TEXT PRIMARY KEY, workspace_id TEXT, document_id TEXT REFERENCES vector_documents(id) ON DELETE CASCADE,
  chunk_index INT, content_text TEXT, metadata JSONB DEFAULT '{}', embedding JSONB,
  payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now()
);

DO $$
BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS vector;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pgvector unavailable; JSONB embedding fallback will be used';
  END;
  IF to_regtype('vector') IS NOT NULL THEN
    BEGIN
      EXECUTE 'ALTER TABLE vector_chunks ADD COLUMN IF NOT EXISTS embedding_vector vector(1536)';
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'Could not add pgvector column; JSONB embedding fallback will be used';
    END;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_mcp_servers_ws ON mcp_servers(workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_mcp_tools_server ON mcp_tools(server_id, name);
CREATE INDEX IF NOT EXISTS idx_mcp_permissions_agent ON mcp_tool_permissions(agent_id, allowed);
CREATE INDEX IF NOT EXISTS idx_mcp_executions_agent ON mcp_tool_executions(agent_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_oauth_connections_provider ON oauth_connections(provider_id, status);
CREATE INDEX IF NOT EXISTS idx_oauth_tokens_connection ON oauth_tokens(connection_id);
CREATE INDEX IF NOT EXISTS idx_connector_logs_connector ON connector_execution_logs(connector_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vector_chunks_document ON vector_chunks(document_id, chunk_index);
CREATE INDEX IF NOT EXISTS idx_dead_letter_jobs_status ON dead_letter_jobs(status, created_at);
