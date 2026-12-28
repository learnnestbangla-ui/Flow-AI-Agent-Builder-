import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

export type Collection =
  | 'workspaces' | 'workflows' | 'workflowVersions' | 'agents' | 'agentMessages'
  | 'integrations' | 'templates' | 'credentials' | 'apiKeys' | 'executions'
  | 'webhooks' | 'webhookEvents' | 'schedules' | 'jobs' | 'auditLogs' | 'notifications'
  | 'executionSteps' | 'executionLogs' | 'deadLetterJobs'
  | 'mcpServers' | 'mcpServerCapabilities' | 'mcpTools' | 'mcpResources' | 'mcpPrompts'
  | 'mcpToolPermissions' | 'mcpToolExecutions' | 'mcpConnectionLogs'
  | 'oauthProviders' | 'oauthConnections' | 'oauthTokens' | 'oauthStates'
  | 'connectorDefinitions' | 'connectorActions' | 'connectorTriggers' | 'connectorExecutionLogs'
  | 'customApis' | 'vectorDocuments' | 'vectorChunks' | 'knowledgeDocuments';

export interface Store {
  kind: 'file' | 'postgres';
  list<T = any>(c: Collection): Promise<T[]>;
  get<T = any>(c: Collection, id: string): Promise<T | null>;
  upsert(c: Collection, obj: any): Promise<any>;
  remove(c: Collection, id: string): Promise<boolean>;
  insertIfAbsent?(c: Collection, obj: any): Promise<boolean>;
  reset(seed: () => Record<string, any[]>): Promise<void>;
  /** Atomically claim one due job. PostgreSQL uses FOR UPDATE SKIP LOCKED. */
  claimNextJob?(): Promise<any | null>;
  /** Claim a due schedule while holding a DB row lock; callback computes the next run. */
  claimDueSchedule?(claim: (schedule: any) => any | null): Promise<any | null>;
  close?(): Promise<void>;
}

type DB = Record<Collection, any[]>;
const COLLECTIONS: Collection[] = [
  'workspaces','workflows','workflowVersions','agents','agentMessages','integrations','templates','credentials','apiKeys','executions',
  'webhooks','webhookEvents','schedules','jobs','auditLogs','notifications','executionSteps','executionLogs','deadLetterJobs',
  'mcpServers','mcpServerCapabilities','mcpTools','mcpResources','mcpPrompts','mcpToolPermissions','mcpToolExecutions','mcpConnectionLogs',
  'oauthProviders','oauthConnections','oauthTokens','oauthStates','connectorDefinitions','connectorActions','connectorTriggers','connectorExecutionLogs',
  'customApis','vectorDocuments','vectorChunks','knowledgeDocuments',
];
function emptyDb(): DB { return Object.fromEntries(COLLECTIONS.map(c => [c, []])) as unknown as DB; }

export class FileStore implements Store {
  kind = 'file' as const;
  private db: DB = emptyDb();
  constructor(private file = config.dataFile, private seedFn: () => DB) {}
  async init() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      this.db = { ...emptyDb(), ...parsed };
      if (!this.db.workspaces?.length) { this.db = this.seedFn(); this.persist(); }
    } catch { this.db = this.seedFn(); this.persist(); }
    return this;
  }
  private persist() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.db, null, 2));
      fs.renameSync(tmp, this.file);
    } catch (e) { console.error('[store] persist failed', e); }
  }
  async list(c: Collection) { return structuredClone(this.db[c] ?? []); }
  async get(c: Collection, id: string) { const x = (this.db[c] ?? []).find((i: any) => i.id === id); return x ? structuredClone(x) : null; }
  async upsert(c: Collection, obj: any) {
    if (!this.db[c]) this.db[c] = [];
    const i = this.db[c].findIndex((x: any) => x.id === obj.id);
    const copy = structuredClone(obj);
    if (i >= 0) this.db[c][i] = copy; else this.db[c].unshift(copy);
    this.persist(); return copy;
  }
  async remove(c: Collection, id: string) {
    const before = (this.db[c] ?? []).length;
    this.db[c] = (this.db[c] ?? []).filter((x: any) => x.id !== id);
    const ok = this.db[c].length !== before; if (ok) this.persist(); return ok;
  }
  async insertIfAbsent(c: Collection, obj: any) {
    if ((this.db[c] ?? []).some((x: any) => x.id === obj.id)) return false;
    await this.upsert(c, obj); return true;
  }
  async reset(seed: () => Record<string, any[]>) { this.db = { ...emptyDb(), ...(seed() as DB) }; this.persist(); }
  /** Single-process file-store claim; production queue safety is provided by PgStore. */
  async claimDueSchedule(claim: (schedule: any) => any | null) {
    const due = (this.db.schedules ?? []).filter((s) => s.active && s.nextRunAt && Date.parse(s.nextRunAt) <= Date.now())
      .sort((a, b) => String(a.nextRunAt).localeCompare(String(b.nextRunAt)))[0];
    if (!due) return null;
    const scheduledFor = due.nextRunAt;
    const update = claim(structuredClone(due));
    if (!update) return null;
    Object.assign(due, update, { scheduledFor, updatedAt: new Date().toISOString() });
    this.persist(); return structuredClone(due);
  }
  async claimNextJob() {
    const jobs = this.db.jobs ?? [];
    const next = jobs.filter(j => j.status === 'pending' && (!j.runAfter || Date.parse(j.runAfter) <= Date.now()))
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))[0];
    if (!next) return null;
    next.status = 'running'; next.attempts = (next.attempts ?? 0) + 1; next.claimedAt = new Date().toISOString();
    this.persist(); return structuredClone(next);
  }
}

/** PostgreSQL adapter using the normalized tables and JSONB payload records. */
const PG_TABLE: Record<Collection, string> = {
  workspaces: 'workspaces', workflows: 'workflows', workflowVersions: 'workflow_versions',
  agents: 'ai_agents', agentMessages: 'ai_agent_messages', integrations: 'integrations',
  templates: 'templates', credentials: 'encrypted_credentials', apiKeys: 'api_keys',
  executions: 'executions', webhooks: 'webhooks', webhookEvents: 'webhook_events',
  schedules: 'schedules', jobs: 'execution_queue', auditLogs: 'audit_logs', notifications: 'activity_events',
  executionSteps: 'execution_steps', executionLogs: 'execution_logs', deadLetterJobs: 'dead_letter_jobs',
  mcpServers: 'mcp_servers', mcpServerCapabilities: 'mcp_server_capabilities', mcpTools: 'mcp_tools',
  mcpResources: 'mcp_resources', mcpPrompts: 'mcp_prompts', mcpToolPermissions: 'mcp_tool_permissions',
  mcpToolExecutions: 'mcp_tool_executions', mcpConnectionLogs: 'mcp_connection_logs',
  oauthProviders: 'oauth_providers', oauthConnections: 'oauth_connections', oauthTokens: 'oauth_tokens', oauthStates: 'oauth_states',
  connectorDefinitions: 'connector_definitions', connectorActions: 'connector_actions', connectorTriggers: 'connector_triggers',
  connectorExecutionLogs: 'connector_execution_logs', customApis: 'custom_apis', vectorDocuments: 'vector_documents',
  vectorChunks: 'vector_chunks', knowledgeDocuments: 'vector_documents',
};
export class PgStore implements Store {
  kind = 'postgres' as const;
  private pool: any;
  constructor(private seedFn: () => DB) {}
  async init() {
    const { default: pg } = await import('pg');
    this.pool = new pg.Pool({ connectionString: config.databaseUrl, ssl: config.databaseUrl.includes('supabase') || config.databaseUrl.includes('sslmode=require') ? { rejectUnauthorized: false } : undefined, max: 10 });
    await this.pool.query('SELECT 1');
    const { rows } = await this.pool.query(`SELECT count(*)::int AS n FROM ${PG_TABLE.workspaces}`);
    if (rows[0].n === 0) {
      const seed = this.seedFn();
      for (const c of COLLECTIONS) for (const obj of seed[c] ?? []) await this.upsert(c, obj);
    }
    return this;
  }
  private table(c: Collection) { const t = PG_TABLE[c]; if (!/^[a-z_]+$/.test(t)) throw new Error('bad table'); return t; }
  async list(c: Collection) { const { rows } = await this.pool.query(`SELECT payload FROM ${this.table(c)} WHERE payload IS NOT NULL ORDER BY updated_at DESC NULLS LAST`); return rows.map((r: any) => r.payload); }
  async get(c: Collection, id: string) { const { rows } = await this.pool.query(`SELECT payload FROM ${this.table(c)} WHERE id=$1`, [id]); return rows[0]?.payload ?? null; }
  async upsert(c: Collection, obj: any) {
    const t = this.table(c);
    const workspaceId = obj.workspaceId ?? 'ws-demo';
    if (c === 'jobs') {
      await this.pool.query(`INSERT INTO ${t} (id, workspace_id, execution_id, type, status, attempts, run_after, payload, updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now()) ON CONFLICT (id) DO UPDATE SET execution_id=EXCLUDED.execution_id, type=EXCLUDED.type,
        status=EXCLUDED.status, attempts=EXCLUDED.attempts, run_after=EXCLUDED.run_after, payload=EXCLUDED.payload, workspace_id=EXCLUDED.workspace_id, updated_at=now()`,
        [obj.id, workspaceId, obj.executionId ?? null, obj.type ?? null, obj.status ?? 'pending', obj.attempts ?? 0, obj.runAfter ?? null, JSON.stringify(obj)]);
      return obj;
    }
    if (c === 'executions') {
      await this.pool.query(`INSERT INTO ${t} (id, workspace_id, workflow_id, status, trigger, payload, updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,now()) ON CONFLICT (id) DO UPDATE SET workflow_id=EXCLUDED.workflow_id, status=EXCLUDED.status,
        trigger=EXCLUDED.trigger, payload=EXCLUDED.payload, workspace_id=EXCLUDED.workspace_id, updated_at=now()`,
        [obj.id, workspaceId, obj.workflowId ?? null, obj.status ?? null, obj.trigger ?? null, JSON.stringify(obj)]);
      return obj;
    }
    if (c === 'webhooks') {
      await this.pool.query(`INSERT INTO ${t} (id, workspace_id, workflow_id, name, token, method, active, secret_encrypted, payload, updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,now()) ON CONFLICT (id) DO UPDATE SET workflow_id=EXCLUDED.workflow_id, name=EXCLUDED.name,
        method=EXCLUDED.method, active=EXCLUDED.active, secret_encrypted=EXCLUDED.secret_encrypted, payload=EXCLUDED.payload, workspace_id=EXCLUDED.workspace_id, updated_at=now()`,
        [obj.id, workspaceId, obj.workflowId ?? null, obj.name ?? null, obj.token ?? null, obj.method ?? 'POST', obj.active ?? true, obj.secretEncrypted ?? null, JSON.stringify(obj)]);
      return obj;
    }
    if (c === 'schedules') {
      await this.pool.query(`INSERT INTO ${t} (id, workspace_id, workflow_id, cron, timezone, active, next_run_at, payload, updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now()) ON CONFLICT (id) DO UPDATE SET workflow_id=EXCLUDED.workflow_id, cron=EXCLUDED.cron,
        timezone=EXCLUDED.timezone, active=EXCLUDED.active, next_run_at=EXCLUDED.next_run_at, payload=EXCLUDED.payload, workspace_id=EXCLUDED.workspace_id, updated_at=now()`,
        [obj.id, workspaceId, obj.workflowId ?? null, obj.cron ?? null, obj.timezone ?? 'UTC', obj.active ?? true, obj.nextRunAt ?? null, JSON.stringify(obj)]);
      return obj;
    }
    await this.pool.query(`INSERT INTO ${t} (id, workspace_id, payload, updated_at) VALUES ($1,$2,$3,now()) ON CONFLICT (id) DO UPDATE SET payload=EXCLUDED.payload, workspace_id=EXCLUDED.workspace_id, updated_at=now()`, [obj.id, workspaceId, JSON.stringify(obj)]);
    return obj;
  }
  async remove(c: Collection, id: string) {
    // execution_queue is shared by jobs and dead-letter jobs; only delete the requested id.
    const r = await this.pool.query(`DELETE FROM ${this.table(c)} WHERE id=$1`, [id]); return r.rowCount > 0;
  }
  async insertIfAbsent(c: Collection, obj: any) {
    if (c === 'jobs') {
      const result = await this.pool.query(`INSERT INTO execution_queue (id, workspace_id, execution_id, type, status, attempts, run_after, payload, updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now()) ON CONFLICT (id) DO NOTHING RETURNING id`,
        [obj.id, obj.workspaceId ?? 'ws-demo', obj.executionId ?? null, obj.type, obj.status ?? 'pending', obj.attempts ?? 0, obj.runAfter ?? null, JSON.stringify(obj)]);
      return result.rowCount > 0;
    }
    const result = await this.pool.query(`INSERT INTO ${this.table(c)} (id, workspace_id, payload, updated_at) VALUES ($1,$2,$3,now()) ON CONFLICT (id) DO NOTHING RETURNING id`, [obj.id, obj.workspaceId ?? 'ws-demo', JSON.stringify(obj)]);
    return result.rowCount > 0;
  }
  async reset(seed: () => Record<string, any[]>) {
    const tables = [...new Set(COLLECTIONS.map(c => this.table(c)))].join(',');
    await this.pool.query(`TRUNCATE TABLE ${tables} RESTART IDENTITY CASCADE`);
    const s = seed();
    for (const c of COLLECTIONS) for (const obj of (s[c] ?? [])) await this.upsert(c, obj);
  }
  async claimDueSchedule(claim: (schedule: any) => any | null) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const selected = await client.query(`SELECT payload FROM schedules WHERE active=true AND next_run_at IS NOT NULL AND next_run_at <= now()
        ORDER BY next_run_at ASC FOR UPDATE SKIP LOCKED LIMIT 1`);
      if (!selected.rows.length) { await client.query('COMMIT'); return null; }
      const current = selected.rows[0].payload;
      const scheduledFor = current.nextRunAt;
      const update = claim(current);
      if (!update) { await client.query('COMMIT'); return null; }
      const next = { ...current, ...update, scheduledFor, updatedAt: new Date().toISOString() };
      await client.query(`UPDATE schedules SET payload=$2, next_run_at=$3, active=$4, updated_at=now() WHERE id=$1`, [current.id, JSON.stringify(next), next.nextRunAt ?? null, next.active ?? true]);
      await client.query('COMMIT'); return next;
    } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
  }
  async claimNextJob() {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const selected = await client.query(`SELECT payload FROM execution_queue
        WHERE status='pending' AND (run_after IS NULL OR run_after <= now())
        ORDER BY created_at ASC FOR UPDATE SKIP LOCKED LIMIT 1`);
      if (!selected.rows.length) { await client.query('COMMIT'); return null; }
      const job = selected.rows[0].payload ?? {};
      job.status = 'running'; job.attempts = (job.attempts ?? 0) + 1; job.claimedAt = new Date().toISOString();
      await client.query(`UPDATE execution_queue SET status='running', attempts=$2, payload=$3, updated_at=now() WHERE id=$1`, [job.id, job.attempts, JSON.stringify(job)]);
      await client.query('COMMIT'); return job;
    } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
  }
  async close() { await this.pool?.end(); }
}

export async function createStore(seedFn: () => DB): Promise<Store> {
  if (!config.databaseUrl && config.requirePostgres && !config.allowFileStoreFallback) throw new Error('DATABASE_URL is required when REQUIRE_POSTGRES=true or NODE_ENV=production');
  if (config.databaseUrl) {
    try { const pg = await new PgStore(seedFn).init(); console.log('[store] PostgreSQL connected'); return pg; }
    catch (e) {
      if (config.requirePostgres && !config.allowFileStoreFallback) throw new Error(`PostgreSQL is required but unavailable: ${(e as Error).message}`);
      console.error('[store] PostgreSQL unavailable, falling back to file store:', (e as Error).message);
    }
  }
  return new FileStore(config.dataFile, seedFn).init();
}
