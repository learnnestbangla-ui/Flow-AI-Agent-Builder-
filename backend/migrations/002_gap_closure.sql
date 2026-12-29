-- FlowPro gap-closure schema (migration 002)
-- Adds: MCP servers/tools/executions, OAuth connections/states, connectors,
-- custom APIs, vector knowledge (documents/chunks), triggers/events,
-- approvals, agent tool permissions, dead-letter queue.
-- All statements are idempotent (IF NOT EXISTS) and safe to re-run.
-- NOTE: pgvector is optional. The vector_chunks table uses JSONB for the
-- embedding in the portable schema; when the pgvector extension is present,
-- an additional `embedding_vec vector(1536)` column can be used for
-- native similarity search. JSONB storage is never reported as pgvector.

-- MCP
CREATE TABLE IF NOT EXISTS mcp_servers (id TEXT PRIMARY KEY, workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE, name TEXT, payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS mcp_tools (id TEXT PRIMARY KEY, workspace_id TEXT, server_id TEXT REFERENCES mcp_servers(id) ON DELETE CASCADE, name TEXT, enabled BOOLEAN DEFAULT true, requires_approval BOOLEAN DEFAULT false, payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS mcp_tool_executions (id TEXT PRIMARY KEY, workspace_id TEXT, server_id TEXT, tool_name TEXT, agent_id TEXT, status TEXT, payload JSONB, created_at TIMESTAMPTZ DEFAULT now());

-- OAuth
CREATE TABLE IF NOT EXISTS oauth_connections (id TEXT PRIMARY KEY, workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE, provider TEXT, status TEXT DEFAULT 'pending', payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS oauth_states (id TEXT PRIMARY KEY, state TEXT UNIQUE, provider TEXT, redirect_uri TEXT, expires_at TIMESTAMPTZ, consumed_at TIMESTAMPTZ, payload JSONB, created_at TIMESTAMPTZ DEFAULT now());

-- Connectors + custom APIs
CREATE TABLE IF NOT EXISTS connectors (id TEXT PRIMARY KEY, workspace_id TEXT, name TEXT, category TEXT, payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS custom_apis (id TEXT PRIMARY KEY, workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE, name TEXT, method TEXT, payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());

-- Vector knowledge
CREATE TABLE IF NOT EXISTS vector_documents (id TEXT PRIMARY KEY, workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE, name TEXT, status TEXT DEFAULT 'indexing', content_hash TEXT, payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS vector_chunks (id TEXT PRIMARY KEY, workspace_id TEXT, document_id TEXT REFERENCES vector_documents(id) ON DELETE CASCADE, agent_id TEXT, embedding JSONB, payload JSONB, created_at TIMESTAMPTZ DEFAULT now());
-- Optional pgvector column (created only if the extension exists).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') THEN
    EXECUTE 'ALTER TABLE vector_chunks ADD COLUMN IF NOT EXISTS embedding_vec vector(1536)';
  END IF;
END $$;

-- Triggers
CREATE TABLE IF NOT EXISTS triggers (id TEXT PRIMARY KEY, workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE, name TEXT, event TEXT, status TEXT DEFAULT 'inactive', payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS trigger_events (id TEXT PRIMARY KEY, workspace_id TEXT, trigger_id TEXT REFERENCES triggers(id) ON DELETE CASCADE, dedupe_key TEXT, payload JSONB, received_at TIMESTAMPTZ DEFAULT now());

-- Approvals + permissions + DLQ
CREATE TABLE IF NOT EXISTS approvals (id TEXT PRIMARY KEY, workspace_id TEXT, agent_id TEXT, tool_id TEXT, status TEXT DEFAULT 'pending', token_hash TEXT, expires_at TIMESTAMPTZ, payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS agent_tool_permissions (id TEXT PRIMARY KEY, workspace_id TEXT, agent_id TEXT REFERENCES ai_agents(id) ON DELETE CASCADE, tool_id TEXT, enabled BOOLEAN DEFAULT true, requires_approval BOOLEAN DEFAULT false, payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS dead_letter_jobs (id TEXT PRIMARY KEY, job_id TEXT, type TEXT, execution_id TEXT, attempts INT, error TEXT, payload JSONB, created_at TIMESTAMPTZ DEFAULT now());

-- Indexes
CREATE INDEX IF NOT EXISTS idx_mcp_tools_server ON mcp_tools(server_id);
CREATE INDEX IF NOT EXISTS idx_mcp_exec_server ON mcp_tool_executions(server_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_oauth_conn_provider ON oauth_connections(provider, status);
CREATE INDEX IF NOT EXISTS idx_oauth_states_expires ON oauth_states(expires_at);
CREATE INDEX IF NOT EXISTS idx_vector_chunks_doc ON vector_chunks(document_id);
CREATE INDEX IF NOT EXISTS idx_vector_chunks_agent ON vector_chunks(agent_id);
CREATE INDEX IF NOT EXISTS idx_vector_docs_hash ON vector_documents(content_hash);
CREATE INDEX IF NOT EXISTS idx_triggers_status ON triggers(status);
CREATE INDEX IF NOT EXISTS idx_trigger_events_dedupe ON trigger_events(trigger_id, dedupe_key);
CREATE INDEX IF NOT EXISTS idx_approvals_agent ON approvals(agent_id, status);
CREATE INDEX IF NOT EXISTS idx_agent_tool_perms_agent ON agent_tool_permissions(agent_id);
CREATE INDEX IF NOT EXISTS idx_dlq_created ON dead_letter_jobs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_jobs_lease ON execution_queue(status, lease_expires_at);
