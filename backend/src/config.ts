import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const production = process.env.NODE_ENV === 'production';
const list = (value: string | undefined) => (value ?? '').split(',').map((v) => v.trim()).filter(Boolean);

export const config = {
  port: Number(process.env.PORT ?? 8787),
  host: process.env.HOST ?? '0.0.0.0',
  demoMode: process.env.DEMO_MODE !== 'false',
  databaseUrl: process.env.DATABASE_URL ?? '',
  /** Production never silently falls back to the development file store. */
  requirePostgres: production || process.env.REQUIRE_POSTGRES === 'true',
  allowFileStoreFallback: process.env.ALLOW_FILE_STORE_FALLBACK === 'true',
  dataFile: process.env.DATA_FILE ?? path.join(root, 'data', 'store.json'),
  encryptionKey: process.env.CREDENTIAL_ENCRYPTION_KEY ?? '',
  publicBaseUrl: (process.env.PUBLIC_BASE_URL ?? `http://localhost:${process.env.PORT ?? 8787}`).replace(/\/$/, ''),
  allowPrivateHttp: process.env.ALLOW_PRIVATE_HTTP === 'true',
  workerConcurrency: Math.max(1, Number(process.env.WORKER_CONCURRENCY ?? 3)),
  maxExecutionMs: Number(process.env.MAX_EXECUTION_MS ?? 120_000),
  maxRequestBytes: Number(process.env.MAX_REQUEST_BYTES ?? 1_048_576),
  maxResponseBytes: Number(process.env.MAX_RESPONSE_BYTES ?? 1_048_576),
  corsOrigins: list(process.env.CORS_ORIGINS),
  /** Stdio is opt-in; the command allowlist must also be explicitly configured. */
  mcpStdioEnabled: process.env.MCP_STDIO_ENABLED === 'true',
  mcpConnectTimeoutMs: Number(process.env.MCP_CONNECT_TIMEOUT_MS ?? 15_000),
  mcpToolTimeoutMs: Number(process.env.MCP_TOOL_TIMEOUT_MS ?? 30_000),
  schedulerEnabled: process.env.SCHEDULER_ENABLED !== 'false',
};
export const isProd = production;
export function encryptionKeyBuffer(): Buffer {
  const k = config.encryptionKey;
  if (/^[0-9a-fA-F]{64}$/.test(k)) return Buffer.from(k, 'hex');
  if (isProd) throw new Error('CREDENTIAL_ENCRYPTION_KEY must be a 64-character hexadecimal key in production');
  // Dev-only deterministic fallback (documented): hashed from env or constant.
  return crypto.createHash('sha256').update(k || 'flowpro-dev-only-change-me').digest();
}
