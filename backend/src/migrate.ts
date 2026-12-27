import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
if (!config.databaseUrl) { console.error('DATABASE_URL is required for migrations. See backend/.env.example'); process.exit(1); }
const { default: pg } = await import('pg');
const pool = new pg.Pool({ connectionString: config.databaseUrl, ssl: /supabase|sslmode=require/.test(config.databaseUrl) ? { rejectUnauthorized: false } : undefined });
const dir = path.resolve('migrations');
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
  console.log('[migrate]', f);
  await pool.query(fs.readFileSync(path.join(dir, f), 'utf8'));
}
await pool.end(); console.log('[migrate] done');
