import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const productionMode = process.env.NODE_ENV === 'production';
const corsAllowlist = (process.env.CORS_ORIGINS ?? '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
export const config = {
  port: Number(process.env.PORT ?? 8787),
  host: process.env.HOST ?? '0.0.0.0',
  isProd: productionMode,
  requirePostgres: productionMode || process.env.REQUIRE_POSTGRES === 'true',
  corsAllowlist,
  adminApiToken: process.env.ADMIN_API_TOKEN ?? '',
  demoMode: productionMode ? process.env.DEMO_MODE === 'true' : process.env.DEMO_MODE !== 'false',
  databaseUrl: process.env.DATABASE_URL ?? '',
  dataFile: process.env.DATA_FILE ?? path.join(root, 'data', 'store.json'),
  encryptionKey: process.env.CREDENTIAL_ENCRYPTION_KEY ?? '',
  publicBaseUrl: (process.env.PUBLIC_BASE_URL ?? `http://localhost:${process.env.PORT ?? 8787}`).replace(/\/$/, ''),
  allowPrivateHttp: !productionMode && process.env.ALLOW_PRIVATE_HTTP === 'true',
  workerConcurrency: Math.max(1, Number(process.env.WORKER_CONCURRENCY ?? 3)),
  maxExecutionMs: Number(process.env.MAX_EXECUTION_MS ?? 120_000),
};
export function validateRuntimeConfig(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_ENV !== 'production') return;
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL is required in production; file storage is development-only.');
  if (!/^[0-9a-fA-F]{64}$/.test(env.CREDENTIAL_ENCRYPTION_KEY ?? '')) {
    throw new Error('CREDENTIAL_ENCRYPTION_KEY must be set to 64 hexadecimal characters in production.');
  }
  const origins = (env.CORS_ORIGINS ?? '').split(',').map((origin) => origin.trim()).filter(Boolean);
  if (origins.length === 0 || origins.some((origin) => {
    try { return new URL(origin).origin !== origin || new URL(origin).protocol !== 'https:'; }
    catch { return true; }
  })) {
    throw new Error('CORS_ORIGINS must contain an explicit comma-separated allowlist of HTTPS origins in production.');
  }
}
export function encryptionKeyBuffer(): Buffer {
  const k = config.encryptionKey;
  if (/^[0-9a-fA-F]{64}$/.test(k)) return Buffer.from(k, 'hex');
  if (config.isProd) throw new Error('CREDENTIAL_ENCRYPTION_KEY must be configured in production.');
  // Development-only fallback.
  return crypto.createHash('sha256').update(k || 'flowpro-dev-only-change-me').digest();
}
export const isProd = config.isProd;
