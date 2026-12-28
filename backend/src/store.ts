import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

export type Collection =
  | 'workspaces' | 'workflows' | 'workflowVersions' | 'agents' | 'agentMessages'
  | 'integrations' | 'templates' | 'credentials' | 'apiKeys' | 'executions'
  | 'webhooks' | 'webhookEvents' | 'schedules' | 'jobs' | 'auditLogs' | 'notifications';

export interface Store {
  kind: 'file' | 'postgres';
  list<T = any>(c: Collection): Promise<T[]>;
  get<T = any>(c: Collection, id: string): Promise<T | null>;
  upsert(c: Collection, obj: any): Promise<any>;
  remove(c: Collection, id: string): Promise<boolean>;
  reset(seed: () => Record<string, any[]>): Promise<void>;
  claimNextJob(now: Date, leaseMs: number): Promise<any | null>;
}

type DB = Record<Collection, any[]>;
const COLLECTIONS: Collection[] = ['workspaces','workflows','workflowVersions','agents','agentMessages','integrations','templates','credentials','apiKeys','executions','webhooks','webhookEvents','schedules','jobs','auditLogs','notifications'];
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
  async list(c: Collection) { return structuredClone(this.db[c]); }
  async get(c: Collection, id: string) { const x = this.db[c].find((i: any) => i.id === id); return x ? structuredClone(x) : null; }
  async upsert(c: Collection, obj: any) {
    const i = this.db[c].findIndex((x: any) => x.id === obj.id);
    const copy = structuredClone(obj);
    if (i >= 0) this.db[c][i] = copy; else this.db[c].unshift(copy);
    this.persist(); return copy;
  }
  async remove(c: Collection, id: string) {
    const before = this.db[c].length;
    this.db[c] = this.db[c].filter((x: any) => x.id !== id);
    const ok = this.db[c].length !== before; if (ok) this.persist(); return ok;
  }
  async claimNextJob(now: Date, leaseMs: number) {
    const nowMs = now.getTime();
    const next = this.db.jobs
      .filter((job: any) => (job.status === 'pending' && (!job.runAfter || Date.parse(job.runAfter) <= nowMs)) ||
        (job.status === 'running' && job.lockedUntil && Date.parse(job.lockedUntil) <= nowMs))
      .sort((a: any, b: any) => String(a.createdAt).localeCompare(String(b.createdAt)))[0];
    if (!next) return null;
    next.status = 'running';
    next.attempts = (next.attempts ?? 0) + 1;
    next.lockedUntil = new Date(nowMs + leaseMs).toISOString();
    this.persist();
    return structuredClone(next);
  }
  async reset(seed: () => Record<string, any[]>) { this.db = { ...emptyDb(), ...(seed() as DB) }; this.persist(); }
}

/**
 * PostgreSQL adapter (Supabase-compatible). Uses the normalized tables from
 * migrations/001_flowpro_init.sql; each runtime table carries a `payload jsonb`
 * with the validated application record plus indexed domain columns. FileStore
 * fallback is available only in non-production when PostgreSQL is optional.
 */
const PG_TABLE: Record<Collection, string> = {
  workspaces: 'workspaces', workflows: 'workflows', workflowVersions: 'workflow_versions',
  agents: 'ai_agents', agentMessages: 'ai_agent_messages', integrations: 'integrations',
  templates: 'templates', credentials: 'encrypted_credentials', apiKeys: 'api_keys',
  executions: 'executions', webhooks: 'webhooks', webhookEvents: 'webhook_events',
  schedules: 'schedules', jobs: 'execution_queue', auditLogs: 'audit_logs', notifications: 'activity_events',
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
    if (c === 'jobs') {
      await this.pool.query(
        `INSERT INTO ${t} (id, workspace_id, type, execution_id, status, attempts, run_after, locked_until, payload, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,now())
         ON CONFLICT (id) DO UPDATE SET type=EXCLUDED.type, execution_id=EXCLUDED.execution_id,
           status=EXCLUDED.status, attempts=EXCLUDED.attempts, run_after=EXCLUDED.run_after,
           locked_until=EXCLUDED.locked_until, payload=EXCLUDED.payload, updated_at=now()`,
        [obj.id, obj.workspaceId ?? 'ws-demo', obj.type ?? null, obj.executionId ?? null, obj.status ?? 'pending',
          obj.attempts ?? 0, obj.runAfter ?? null, obj.lockedUntil ?? null, JSON.stringify(obj)],
      );
      return obj;
    }
    await this.pool.query(`INSERT INTO ${t} (id, workspace_id, payload, updated_at) VALUES ($1,$2,$3,now()) ON CONFLICT (id) DO UPDATE SET payload=EXCLUDED.payload, workspace_id=EXCLUDED.workspace_id, updated_at=now()`, [obj.id, obj.workspaceId ?? 'ws-demo', JSON.stringify(obj)]);
    return obj;
  }
  async remove(c: Collection, id: string) { const r = await this.pool.query(`DELETE FROM ${this.table(c)} WHERE id=$1`, [id]); return r.rowCount > 0; }
  async claimNextJob(now: Date, leaseMs: number) {
    const leaseUntil = new Date(now.getTime() + leaseMs);
    const { rows } = await this.pool.query(
      `WITH candidate AS (
         SELECT id FROM execution_queue
         WHERE (status='pending' AND (run_after IS NULL OR run_after <= $1))
            OR (status='running' AND locked_until <= $1)
         ORDER BY created_at ASC
         LIMIT 1
         FOR UPDATE SKIP LOCKED
       )
       UPDATE execution_queue AS job
       SET status='running', attempts=job.attempts+1, locked_until=$2, updated_at=$1,
           payload=jsonb_set(
             jsonb_set(COALESCE(job.payload, '{}'::jsonb), '{status}', '"running"'::jsonb),
             '{attempts}', to_jsonb(job.attempts+1)
           )
       FROM candidate
       WHERE job.id=candidate.id
       RETURNING job.payload`,
      [now, leaseUntil],
    );
    return rows[0]?.payload ?? null;
  }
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
    catch (e) {
      if (config.requirePostgres) throw new Error(`PostgreSQL is required but unavailable: ${(e as Error).message}`);
      console.error('[store] PostgreSQL unavailable, falling back to file store:', (e as Error).message);
    }
  }
  if (config.requirePostgres) throw new Error('PostgreSQL is required; configure DATABASE_URL. File storage is not allowed in production.');
  return new FileStore(config.dataFile, seedFn).init();
}
