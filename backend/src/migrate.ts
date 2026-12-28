import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';

if (!config.databaseUrl) { console.error('DATABASE_URL is required for migrations. See backend/.env.example'); process.exit(1); }
const { default: pg } = await import('pg');
const pool = new pg.Pool({ connectionString: config.databaseUrl, ssl: /supabase|sslmode=require/.test(config.databaseUrl) ? { rejectUnauthorized: false } : undefined });
const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
try {
  await pool.query('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ DEFAULT now())');
  const applied = new Set((await pool.query('SELECT name FROM schema_migrations')).rows.map((r: any) => r.name));
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    if (applied.has(f)) { console.log('[migrate] already applied', f); continue; }
    console.log('[migrate] applying', f);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(fs.readFileSync(path.join(dir, f), 'utf8'));
      await client.query('INSERT INTO schema_migrations(name) VALUES($1)', [f]);
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; } finally { client.release(); }
  }
  console.log('[migrate] done');
} finally { await pool.end(); }
