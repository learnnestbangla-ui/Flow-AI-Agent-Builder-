import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const config = {
  port: Number(process.env.PORT ?? 8787),
  host: process.env.HOST ?? '0.0.0.0',
  demoMode: process.env.DEMO_MODE !== 'false',
  databaseUrl: process.env.DATABASE_URL ?? '',
  dataFile: process.env.DATA_FILE ?? path.join(root, 'data', 'store.json'),
  encryptionKey: process.env.CREDENTIAL_ENCRYPTION_KEY ?? '',
  publicBaseUrl: (process.env.PUBLIC_BASE_URL ?? `http://localhost:${process.env.PORT ?? 8787}`).replace(/\/$/, ''),
  allowPrivateHttp: process.env.ALLOW_PRIVATE_HTTP === 'true',
  workerConcurrency: Math.max(1, Number(process.env.WORKER_CONCURRENCY ?? 3)),
  maxExecutionMs: Number(process.env.MAX_EXECUTION_MS ?? 120_000),
};
export function encryptionKeyBuffer(): Buffer {
  const k = config.encryptionKey;
  if (/^[0-9a-fA-F]{64}$/.test(k)) return Buffer.from(k, 'hex');
  // Dev-only deterministic fallback (documented): hashed from env or constant.
  // Production MUST set CREDENTIAL_ENCRYPTION_KEY.
  return crypto.createHash('sha256').update(k || 'flowpro-dev-only-change-me').digest();
}
export const isProd = process.env.NODE_ENV === 'production';
