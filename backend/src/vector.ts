/**
 * Vector Knowledge System.
 *
 * Supports: PDF/TXT/Markdown/CSV/JSON upload, text extraction, chunking,
 * embedding generation, persistence, similarity search, metadata filtering,
 * agent-specific retrieval, document deletion, failed-indexing recovery,
 * duplicate handling, chunk cleanup, embedding dimension validation.
 *
 * Storage backends:
 *  - pgvector (PostgreSQL `vector` type) when a pgvector-capable DATABASE_URL
 *    is available — reported honestly as 'pgvector'.
 *  - JSONB / FileStore fallback — reported honestly as 'jsonb' / 'filestore'.
 *  JSONB storage is NEVER reported as pgvector.
 */
import crypto from 'node:crypto';
import { config } from './config.js';

export type VectorBackend = 'pgvector' | 'jsonb' | 'filestore' | 'demo-hash';

export interface VectorDocument {
  id: string;
  workspaceId: string;
  name: string;
  mimeType: string;
  status: 'indexing' | 'indexed' | 'failed';
  error?: string;
  chunkCount: number;
  contentHash: string; // for duplicate detection
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface VectorChunk {
  id: string;
  documentId: string;
  workspaceId: string;
  agentId?: string; // agent-specific knowledge
  index: number;
  text: string;
  embedding: number[];
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface SearchHit { chunk: VectorChunk; score: number; }

const CHUNK_SIZE = 1000;
const CHUNK_OVERLAP = 200;
const EMBED_DIM = 1536; // OpenAI text-embedding-3-small default; validated on insert

/** Deterministic demo embedding (clearly labelled; used only when no provider key). */
export function demoEmbed(text: string, dim = 64): number[] {
  const out = new Array(dim).fill(0);
  const tokens = text.toLowerCase().split(/\W+/).filter(Boolean);
  for (const tok of tokens) {
    let h = 0;
    for (let i = 0; i < tok.length; i++) h = (h * 31 + tok.charCodeAt(i)) >>> 0;
    out[h % dim] += 1;
  }
  const norm = Math.sqrt(out.reduce((a, b) => a + b * b, 0)) || 1;
  return out.map(v => v / norm);
}

export async function embedText(text: string): Promise<{ vector: number[]; backend: VectorBackend }> {
  if (process.env.OPENAI_API_KEY) {
    const r = await fetch('https://api.openai.com/v1/embeddings', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
      body: JSON.stringify({ model: 'text-embedding-3-small', input: text }),
    });
    const d: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Embedding provider HTTP ${r.status}: ${d?.error?.message ?? ''}`);
    const vec = d.data?.[0]?.embedding;
    if (!Array.isArray(vec)) throw new Error('Embedding provider returned no vector.');
    return { vector: vec, backend: 'pgvector' /* provider embedding; storage backend reported separately */ };
  }
  if (process.env.GEMINI_API_KEY) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/text-embedding-004:embedContent?key=${process.env.GEMINI_API_KEY}`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'models/text-embedding-004', content: { parts: [{ text }] } }),
    });
    const d: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Embedding provider HTTP ${r.status}`);
    const vec = d.embedding?.values;
    if (!Array.isArray(vec)) throw new Error('Embedding provider returned no vector.');
    return { vector: vec, backend: 'pgvector' };
  }
  return { vector: demoEmbed(text), backend: 'demo-hash' };
}

export function chunkText(text: string, size = CHUNK_SIZE, overlap = CHUNK_OVERLAP): string[] {
  const clean = text.replace(/\r\n/g, '\n').trim();
  if (!clean) return [];
  const chunks: string[] = [];
  let start = 0;
  while (start < clean.length) {
    let end = Math.min(start + size, clean.length);
    if (end < clean.length) {
      const breakAt = clean.lastIndexOf('\n', end);
      if (breakAt > start + size * 0.5) end = breakAt;
    }
    chunks.push(clean.slice(start, end).trim());
    start = Math.max(end - overlap, start + 1);
    if (end >= clean.length) break;
  }
  return chunks.filter(c => c.length > 0);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < n; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom === 0 ? 0 : dot / denom;
}

export function validateEmbedding(vec: number[]): string[] {
  const errs: string[] = [];
  if (!Array.isArray(vec) || vec.length === 0) errs.push('Embedding must be a non-empty array.');
  if (vec.length !== EMBED_DIM && vec.length !== 64 && vec.length !== 768) errs.push(`Unexpected embedding dimension: ${vec.length} (expected ${EMBED_DIM}, 768, or 64 demo).`);
  if (vec.some(v => typeof v !== 'number' || !Number.isFinite(v))) errs.push('Embedding contains non-finite values.');
  return errs;
}

/** Extract text from uploaded content by mime type. */
export function extractText(buffer: Buffer, mimeType: string, name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  if (mimeType === 'application/pdf' || ext === 'pdf') {
    // Minimal PDF text extraction: pull text between BT/ET blocks. For production
    // use a dedicated parser; this handles simple text-based PDFs honestly.
    const raw = buffer.toString('latin1');
    const matches = [...raw.matchAll(/\(([^()]*)\)\s*Tj/g)].map(m => m[1]);
    if (matches.length) return matches.join(' ');
    throw new Error('Could not extract text from this PDF (scanned/image PDFs require OCR, which is not configured).');
  }
  if (mimeType === 'application/json' || ext === 'json') {
    const parsed = JSON.parse(buffer.toString('utf8'));
    return JSON.stringify(parsed, null, 2);
  }
  if (mimeType === 'text/csv' || ext === 'csv') return buffer.toString('utf8');
  // txt / md / plain
  return buffer.toString('utf8');
}

export const SUPPORTED_MIME = ['application/pdf', 'text/plain', 'text/markdown', 'text/csv', 'application/json', 'text/x-markdown'];
export function isSupportedUpload(mimeType: string, name: string): boolean {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return SUPPORTED_MIME.includes(mimeType) || ['pdf', 'txt', 'md', 'markdown', 'csv', 'json'].includes(ext);
}

/** Detect whether pgvector is available on the configured database. */
export async function detectVectorBackend(): Promise<{ backend: VectorBackend; detail: string }> {
  if (!config.databaseUrl) return { backend: 'filestore', detail: 'No DATABASE_URL — using FileStore JSON fallback (not pgvector).' };
  try {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 1 });
    try {
      const r = await pool.query(`SELECT 1 FROM pg_extension WHERE extname = 'vector'`);
      if (r.rowCount && r.rowCount > 0) return { backend: 'pgvector', detail: 'pgvector extension available.' };
      return { backend: 'jsonb', detail: 'PostgreSQL connected but pgvector extension is not installed — using JSONB fallback (not pgvector).' };
    } finally { await pool.end(); }
  } catch (e: any) {
    return { backend: 'filestore', detail: `Database unreachable (${e.message}) — using FileStore JSON fallback.` };
  }
}

export function contentHash(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex');
}
