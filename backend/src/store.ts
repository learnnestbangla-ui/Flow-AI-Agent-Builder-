import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

export type Collection =
  | 'workspaces' | 'workflows' | 'workflowVersions' | 'agents' | 'agentMessages'
  | 'integrations' | 'templates' | 'credentials' | 'apiKeys' | 'executions'
  | 'webhooks' | 'webhookEvents' | 'schedules' | 'jobs' | 'auditLogs' | 'notifications'
  | 'mcpServers' | 'mcpTools' | 'mcpToolExecutions' | 'oauthConnections' | 'oauthStates'
  | 'connectors' | 'customApis' | 'vectorDocuments' | 'vectorChunks' | 'triggers'
  | 'triggerEvents' | 'approvals' | 'agentToolPermissions' | 'deadLetterJobs';

export interface Store {
  kind: 'file' | 'postgres';
  list<T = any>(c: Collection): Promise<T[]>;
  get<T = any>(c: Collection, id: string): Promise<T | null>;
  upsert(c: Collection, obj: any): Promise<any>;
  remove(c: Collection, id: string): Promise<boolean>;
  reset(seed: () => Record<string, any[]>): Promise<void>;
}

type DB = Record<Collection, any[]>;
const COLLECTIONS: Collection[] = ['workspaces','workflows','workflowVersions','agents','agentMessages','integrations','templates','credentials','apiKeys','executions','webhooks','webhookEvents','schedules','jobs','auditLogs','notifications','mcpServers','mcpTools','mcpToolExecutions','oauthConnections','oauthStates','connectors','customApis','vectorDocuments','vectorChunks','triggers','triggerEvents','approvals','agentToolPermissions','deadLetterJobs'];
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
      if (!this.db.workspaces?.length) { this.db = { ...emptyDb(), ...this.seedFn() }; this.persist(); }
    } catch { this.db = { ...emptyDb(), ...this.seedFn() }; this.persist(); }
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
  /** Ensure a collection bucket exists (guards stores seeded before a collection was added). */
  private col(c: Collection): any[] { return (this.db[c] ??= []); }
  async list(c: Collection) { return structuredClone(this.col(c)); }
  async get(c: Collection, id: string) { const x = this.col(c).find((i: any) => i.id === id); return x ? structuredClone(x) : null; }
  async upsert(c: Collection, obj: any) {
    const i = this.col(c).findIndex((x: any) => x.id === obj.id);
    const copy = structuredClone(obj);
    if (i >= 0) this.db[c][i] = copy; else this.db[c].unshift(copy);
    this.persist(); return copy;
  }
  async remove(c: Collection, id: string) {
    const before = this.col(c).length;
    this.db[c] = this.col(c).filter((x: any) => x.id !== id);
    const ok = this.db[c].length !== before; if (ok) this.persist(); return ok;
  }
  async reset(seed: () => Record<string, any[]>) { this.db = { ...emptyDb(), ...(seed() as DB) }; this.persist(); }
}

/**
 * PostgreSQL adapter (Supabase-compatible). Uses the normalized tables from
 * migrations/001_flowpro_init.sql; each runtime table carries a `payload jsonb`
 * with the validated application record plus indexed domain columns.
 * Falls back to FileStore at startup if DATABASE_URL is unreachable.
 */
const PG_TABLE: Record<Collection, string> = {
  workspaces: 'workspaces', workflows: 'workflows', workflowVersions: 'workflow_versions',
  agents: 'ai_agents', agentMessages: 'ai_agent_messages', integrations: 'integrations',
  templates: 'templates', credentials: 'encrypted_credentials', apiKeys: 'api_keys',
  executions: 'executions', webhooks: 'webhooks', webhookEvents: 'webhook_events',
  schedules: 'schedules', jobs: 'execution_queue', auditLogs: 'audit_logs', notifications: 'activity_events',
  mcpServers: 'mcp_servers', mcpTools: 'mcp_tools', mcpToolExecutions: 'mcp_tool_executions',
  oauthConnections: 'oauth_connections', oauthStates: 'oauth_states',
  connectors: 'connectors', customApis: 'custom_apis',
  vectorDocuments: 'vector_documents', vectorChunks: 'vector_chunks',
  triggers: 'triggers', triggerEvents: 'trigger_events', approvals: 'approvals',
  agentToolPermissions: 'agent_tool_permissions', deadLetterJobs: 'dead_letter_jobs',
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
    await this.pool.query(`INSERT INTO ${t} (id, workspace_id, payload, updated_at) VALUES ($1,$2,$3,now()) ON CONFLICT (id) DO UPDATE SET payload=EXCLUDED.payload, workspace_id=EXCLUDED.workspace_id, updated_at=now()`, [obj.id, obj.workspaceId ?? 'ws-demo', JSON.stringify(obj)]);
    return obj;
  }
  async remove(c: Collection, id: string) { const r = await this.pool.query(`DELETE FROM ${this.table(c)} WHERE id=$1`, [id]); return r.rowCount > 0; }
  async reset(seed: () => Record<string, any[]>) {
    for (const c of COLLECTIONS) await this.pool.query(`DELETE FROM ${this.table(c)}`);
    const s = seed();
    for (const c of COLLECTIONS) for (const obj of (s[c] ?? [])) await this.upsert(c, obj);
  }
  async close() { await this.pool?.end(); }
}

export async function createStore(seedFn: () => DB): Promise<Store> {
  if (config.databaseUrl) {
    try { const pg = await new PgStore(seedFn).init(); console.log('[store] PostgreSQL connected'); return pg; }
    catch (e) { console.error('[store] PostgreSQL unavailable, falling back to file store:', (e as Error).message); }
  }
  return new FileStore(config.dataFile, seedFn).init();
}
