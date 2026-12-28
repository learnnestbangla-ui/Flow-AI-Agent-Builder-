-- FlowPro PostgreSQL schema (Supabase-compatible, free-tier friendly)
-- Runtime tables carry a validated `payload jsonb` record + indexed domain columns;
-- satellite tables below model the normalized relationships for production evolution.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- A. Workspace
CREATE TABLE IF NOT EXISTS workspaces (id TEXT PRIMARY KEY, workspace_id TEXT, name TEXT, slug TEXT, payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS workspace_settings (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, settings JSONB DEFAULT '{}', updated_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS workspace_preferences (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, preferences JSONB DEFAULT '{}');
CREATE TABLE IF NOT EXISTS workspace_memberships (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, user_id TEXT, role TEXT DEFAULT 'owner', created_at TIMESTAMPTZ DEFAULT now()); -- future multi-user, unused in demo

-- B. Workflows
CREATE TABLE IF NOT EXISTS workflows (id TEXT PRIMARY KEY, workspace_id TEXT REFERENCES workspaces(id), name TEXT, description TEXT, active BOOLEAN DEFAULT false, archived BOOLEAN DEFAULT false, version INT DEFAULT 1, definition JSONB, payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS workflow_versions (id TEXT PRIMARY KEY, workspace_id TEXT, workflow_id TEXT REFERENCES workflows(id) ON DELETE CASCADE, version INT, definition JSONB, payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS workflow_nodes (id TEXT PRIMARY KEY, workflow_id TEXT REFERENCES workflows(id) ON DELETE CASCADE, node_id TEXT, type TEXT, config JSONB DEFAULT '{}', position JSONB DEFAULT '{}');
CREATE TABLE IF NOT EXISTS workflow_connections (id TEXT PRIMARY KEY, workflow_id TEXT REFERENCES workflows(id) ON DELETE CASCADE, source_id TEXT, target_id TEXT, source_handle TEXT, target_handle TEXT);
CREATE TABLE IF NOT EXISTS workflow_settings (id TEXT PRIMARY KEY, workflow_id TEXT REFERENCES workflows(id) ON DELETE CASCADE, settings JSONB DEFAULT '{}');
CREATE TABLE IF NOT EXISTS workflow_favorites (workflow_id TEXT REFERENCES workflows(id) ON DELETE CASCADE, workspace_id TEXT, PRIMARY KEY (workflow_id, workspace_id));
CREATE TABLE IF NOT EXISTS workflow_tags (workflow_id TEXT REFERENCES workflows(id) ON DELETE CASCADE, tag TEXT, PRIMARY KEY (workflow_id, tag));
CREATE TABLE IF NOT EXISTS workflow_shares (id TEXT PRIMARY KEY, workflow_id TEXT REFERENCES workflows(id) ON DELETE CASCADE, shared_with TEXT, permission TEXT DEFAULT 'view', created_at TIMESTAMPTZ DEFAULT now());

-- C. Nodes
CREATE TABLE IF NOT EXISTS node_categories (id TEXT PRIMARY KEY, label TEXT);
CREATE TABLE IF NOT EXISTS node_definitions (id TEXT PRIMARY KEY, type TEXT UNIQUE, name TEXT, category TEXT REFERENCES node_categories(id), version TEXT DEFAULT '1.0.0', definition JSONB, payload JSONB, updated_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS node_versions (id TEXT PRIMARY KEY, node_type TEXT REFERENCES node_definitions(type) ON DELETE CASCADE, version TEXT, definition JSONB);
CREATE TABLE IF NOT EXISTS node_configurations (id TEXT PRIMARY KEY, node_type TEXT, config JSONB DEFAULT '{}');
CREATE TABLE IF NOT EXISTS custom_nodes (id TEXT PRIMARY KEY, workspace_id TEXT REFERENCES workspaces(id), name TEXT, definition JSONB, payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());

-- D. AI Agents
CREATE TABLE IF NOT EXISTS ai_agents (id TEXT PRIMARY KEY, workspace_id TEXT REFERENCES workspaces(id), name TEXT, model TEXT, status TEXT DEFAULT 'draft', payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS ai_agent_versions (id TEXT PRIMARY KEY, agent_id TEXT REFERENCES ai_agents(id) ON DELETE CASCADE, version INT, payload JSONB);
CREATE TABLE IF NOT EXISTS ai_agent_models (id TEXT PRIMARY KEY, provider TEXT, model TEXT, UNIQUE(provider, model));
CREATE TABLE IF NOT EXISTS ai_agent_tools (id TEXT PRIMARY KEY, agent_id TEXT REFERENCES ai_agents(id) ON DELETE CASCADE, tool_name TEXT, enabled BOOLEAN DEFAULT true, config JSONB DEFAULT '{}');
CREATE TABLE IF NOT EXISTS ai_agent_memory (id TEXT PRIMARY KEY, agent_id TEXT REFERENCES ai_agents(id) ON DELETE CASCADE, memory_type TEXT, window_size INT, state JSONB DEFAULT '{}');
CREATE TABLE IF NOT EXISTS ai_agent_knowledge (id TEXT PRIMARY KEY, agent_id TEXT REFERENCES ai_agents(id) ON DELETE CASCADE, name TEXT, source_type TEXT, storage_key TEXT);
CREATE TABLE IF NOT EXISTS ai_agent_sessions (id TEXT PRIMARY KEY, agent_id TEXT REFERENCES ai_agents(id) ON DELETE CASCADE, created_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS ai_agent_messages (id TEXT PRIMARY KEY, workspace_id TEXT, agent_id TEXT REFERENCES ai_agents(id) ON DELETE CASCADE, role TEXT, content TEXT, payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());

-- E. Integrations
CREATE TABLE IF NOT EXISTS integration_definitions (id TEXT PRIMARY KEY, name TEXT, auth_type TEXT, definition JSONB);
CREATE TABLE IF NOT EXISTS integrations (id TEXT PRIMARY KEY, workspace_id TEXT REFERENCES workspaces(id), name TEXT, connected BOOLEAN DEFAULT false, status TEXT, payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS integration_connections (id TEXT PRIMARY KEY, integration_id TEXT REFERENCES integrations(id) ON DELETE CASCADE, account_label TEXT, status TEXT, last_synced_at TIMESTAMPTZ);
CREATE TABLE IF NOT EXISTS integration_credentials (id TEXT PRIMARY KEY, integration_id TEXT REFERENCES integrations(id) ON DELETE CASCADE, credential_id TEXT, encrypted_value TEXT); -- never plaintext
CREATE TABLE IF NOT EXISTS integration_logs (id TEXT PRIMARY KEY, integration_id TEXT, level TEXT, message TEXT, created_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS webhooks (id TEXT PRIMARY KEY, workspace_id TEXT, workflow_id TEXT REFERENCES workflows(id) ON DELETE SET NULL, name TEXT, token TEXT UNIQUE, method TEXT DEFAULT 'POST', active BOOLEAN DEFAULT true, secret_encrypted TEXT, payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS webhook_events (id TEXT PRIMARY KEY, workspace_id TEXT, webhook_id TEXT REFERENCES webhooks(id) ON DELETE CASCADE, dedupe_key TEXT, payload JSONB, received_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());

-- F. Executions + queue
CREATE TABLE IF NOT EXISTS executions (id TEXT PRIMARY KEY, workspace_id TEXT, workflow_id TEXT REFERENCES workflows(id) ON DELETE SET NULL, status TEXT, trigger TEXT, payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS execution_steps (id TEXT PRIMARY KEY, execution_id TEXT REFERENCES executions(id) ON DELETE CASCADE, node_id TEXT, status TEXT, input JSONB, output JSONB, duration_ms INT);
CREATE TABLE IF NOT EXISTS execution_logs (id TEXT PRIMARY KEY, execution_id TEXT REFERENCES executions(id) ON DELETE CASCADE, node TEXT, message TEXT, status TEXT, created_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS execution_events (id TEXT PRIMARY KEY, execution_id TEXT REFERENCES executions(id) ON DELETE CASCADE, event_type TEXT, payload JSONB, created_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS execution_errors (id TEXT PRIMARY KEY, execution_id TEXT REFERENCES executions(id) ON DELETE CASCADE, message TEXT, created_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS execution_queue (id TEXT PRIMARY KEY, workspace_id TEXT, execution_id TEXT, type TEXT, status TEXT DEFAULT 'pending', attempts INT DEFAULT 0, run_after TIMESTAMPTZ, payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());
ALTER TABLE execution_queue ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ;
UPDATE execution_queue SET status='pending', payload=jsonb_set(COALESCE(payload, '{}'::jsonb), '{status}', '"pending"'::jsonb), updated_at=now() WHERE status='running' AND locked_until IS NULL;
CREATE TABLE IF NOT EXISTS execution_metrics (id TEXT PRIMARY KEY, execution_id TEXT, duration_ms INT, steps_completed INT, created_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS schedules (id TEXT PRIMARY KEY, workspace_id TEXT, workflow_id TEXT REFERENCES workflows(id) ON DELETE CASCADE, cron TEXT, timezone TEXT DEFAULT 'Asia/Dhaka', active BOOLEAN DEFAULT true, next_run_at TIMESTAMPTZ, payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());

-- G. Templates
CREATE TABLE IF NOT EXISTS template_categories (id TEXT PRIMARY KEY, label TEXT);
CREATE TABLE IF NOT EXISTS templates (id TEXT PRIMARY KEY, workspace_id TEXT, name TEXT, category TEXT, payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS template_versions (id TEXT PRIMARY KEY, template_id TEXT REFERENCES templates(id) ON DELETE CASCADE, version INT, definition JSONB);
CREATE TABLE IF NOT EXISTS template_favorites (template_id TEXT REFERENCES templates(id) ON DELETE CASCADE, workspace_id TEXT, PRIMARY KEY (template_id, workspace_id));
CREATE TABLE IF NOT EXISTS template_usage (id TEXT PRIMARY KEY, template_id TEXT REFERENCES templates(id) ON DELETE CASCADE, workflow_id TEXT, created_at TIMESTAMPTZ DEFAULT now());

-- H. Security
CREATE TABLE IF NOT EXISTS encrypted_credentials (id TEXT PRIMARY KEY, workspace_id TEXT, name TEXT, kind TEXT, integration_id TEXT, encrypted TEXT, masked TEXT, status TEXT DEFAULT 'active', payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS api_keys (id TEXT PRIMARY KEY, workspace_id TEXT, name TEXT, prefix TEXT, key_hash TEXT, scope TEXT, status TEXT DEFAULT 'active', payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS audit_logs (id TEXT PRIMARY KEY, workspace_id TEXT, action TEXT, meta JSONB, payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS security_events (id TEXT PRIMARY KEY, workspace_id TEXT, event_type TEXT, detail JSONB, created_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS access_policies (id TEXT PRIMARY KEY, workspace_id TEXT, policy JSONB DEFAULT '{}');

-- I. Subscription (demo only)
CREATE TABLE IF NOT EXISTS plans (id TEXT PRIMARY KEY, name TEXT, price_monthly NUMERIC DEFAULT 0, features JSONB DEFAULT '[]');
CREATE TABLE IF NOT EXISTS subscriptions (id TEXT PRIMARY KEY, workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE, plan_id TEXT REFERENCES plans(id), status TEXT DEFAULT 'demo');
CREATE TABLE IF NOT EXISTS invoices (id TEXT PRIMARY KEY, subscription_id TEXT REFERENCES subscriptions(id) ON DELETE CASCADE, amount NUMERIC, status TEXT);
CREATE TABLE IF NOT EXISTS usage_records (id TEXT PRIMARY KEY, workspace_id TEXT, metric TEXT, quantity INT, recorded_at TIMESTAMPTZ DEFAULT now());

-- J. Admin / analytics
CREATE TABLE IF NOT EXISTS platform_metrics (id TEXT PRIMARY KEY, metric TEXT, value NUMERIC, recorded_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS workflow_metrics (id TEXT PRIMARY KEY, workflow_id TEXT, metric TEXT, value NUMERIC, recorded_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS activity_events (id TEXT PRIMARY KEY, workspace_id TEXT, type TEXT, title TEXT, description TEXT, payload JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS system_health_logs (id TEXT PRIMARY KEY, status TEXT, detail JSONB, created_at TIMESTAMPTZ DEFAULT now());

-- Indexes
CREATE INDEX IF NOT EXISTS idx_workflows_ws ON workflows(workspace_id);
CREATE INDEX IF NOT EXISTS idx_workflows_name ON workflows USING gin (to_tsvector('simple', coalesce(name,'')));
CREATE INDEX IF NOT EXISTS idx_executions_wf ON executions(workflow_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_executions_status ON executions(status);
CREATE INDEX IF NOT EXISTS idx_queue_status ON execution_queue(status, run_after);
CREATE INDEX IF NOT EXISTS idx_webhook_events_dedupe ON webhook_events(webhook_id, dedupe_key);
CREATE INDEX IF NOT EXISTS idx_agent_messages_agent ON ai_agent_messages(agent_id, created_at);
CREATE INDEX IF NOT EXISTS idx_templates_category ON templates(category);
CREATE INDEX IF NOT EXISTS idx_audit_ws ON audit_logs(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_schedules_due ON schedules(active, next_run_at);
