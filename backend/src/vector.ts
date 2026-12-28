import crypto from 'node:crypto';
import type { Store } from './store.js';
import { config } from './config.js';
import { redactSecrets, safeFetch } from './security.js';

const uid = (p: string) => `${p}-${crypto.randomUUID()}`;
const iso = () => new Date().toISOString();

export interface VectorChunkRecord {
  id: string; documentId: string; workspaceId: string; chunkIndex: number; contentText: string;
  metadata: Record<string, any>; embedding: number[]; createdAt?: string; updatedAt?: string;
}
export interface VectorSearchResult { id: string; documentId: string; score: number; contentText: string; metadata: Record<string, any>; mode: string; }
export interface VectorAdapter {
  readonly mode: string;
  upsertChunk(chunk: VectorChunkRecord): Promise<void>;
  search(vector: number[], limit: number, metadata?: Record<string, any>): Promise<VectorSearchResult[]>;
  deleteDocument(documentId: string): Promise<void>;
  close?(): Promise<void>;
}

export function chunkText(text: string, size = 1000, overlap = 200, maxChunks = 100): string[] {
  const clean = text.replace(/\r\n/g, '\n').trim();
  if (!clean) return [];
  size = Math.min(4000, Math.max(200, size));
  overlap = Math.min(size - 1, Math.max(0, overlap));
  maxChunks = Math.min(500, Math.max(1, maxChunks));
  const chunks: string[] = [];
  let start = 0;
  while (start < clean.length && chunks.length < maxChunks) {
    let end = Math.min(clean.length, start + size);
    if (end < clean.length) {
      const breakpoint = clean.lastIndexOf(' ', end);
      if (breakpoint > start + size * 0.6) end = breakpoint;
    }
    chunks.push(clean.slice(start, end).trim());
    start = end + Math.max(1, overlap);
  }
  return chunks.filter(Boolean);
}

export async function extractText(input: any): Promise<string> {
  const mime = String(input.mimeType ?? input.type ?? '').toLowerCase();
  const name = String(input.fileName ?? input.name ?? '').toLowerCase();
  if (input.text !== undefined) return String(input.text);
  if (input.content !== undefined && typeof input.content === 'string') return input.content;
  const encoded = input.data ?? input.file?.data;
  if (encoded && typeof encoded === 'string') {
    const buffer = Buffer.from(encoded.replace(/^data:[^;]+;base64,/, ''), 'base64');
    if (buffer.byteLength > 5_242_880) throw new Error('Document exceeds the 5 MB extraction limit');
    if (mime.includes('pdf') || name.endsWith('.pdf')) {
      const mod: any = await import('pdf-parse');
      const parse = mod.default ?? mod;
      const result = await parse(buffer);
      return String(result.text ?? '');
    }
    if (mime.startsWith('text/') || /\.(txt|md|markdown|csv|json)$/.test(name) || !mime) return buffer.toString('utf8');
    throw new Error(`Unsupported document type: ${mime || name || 'unknown'}`);
  }
  throw new Error('Document text or base64 file data is required');
}

export async function embedWithProvider(text: string, provider = 'openai', model?: string): Promise<{ vector: number[]; provider: string; model: string }> {
  const key = provider === 'gemini' ? process.env.GEMINI_API_KEY : process.env.OPENAI_API_KEY;
  if (!key) throw new Error(`EMBEDDING_CONFIGURATION_REQUIRED: set ${provider === 'gemini' ? 'GEMINI_API_KEY' : 'OPENAI_API_KEY'} to generate real embeddings`);
  const selectedModel = model || process.env.EMBEDDING_MODEL || (provider === 'gemini' ? 'text-embedding-004' : 'text-embeddings-3-small');
  let url: string;
  let headers: Record<string, string>;
  let body: any;
  if (provider === 'gemini') {
    url = `https://generativelanguage.googleapis.com/v1beta/models/${selectedModel}:embedContent`;
    headers = { 'content-type': 'application/json', 'x-goog-api-key': key };
    body = { content: { parts: [{ text }] } };
  } else if (provider === 'openai') {
    url = 'https://api.openai.com/v1/embeddings';
    headers = { 'content-type': 'application/json', authorization: `Bearer ${key}` };
    body = { model: selectedModel, input: text };
  } else throw new Error(`Unsupported embedding provider: ${provider}`);
  const response = await safeFetch(url, { method: 'POST', headers, body: JSON.stringify(body), timeoutMs: 30_000, maxResponseBytes: 256_000 });
  const data: any = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Embedding provider returned HTTP ${response.status}: ${data?.error?.message ?? 'request failed'}`);
  const vector = provider === 'gemini' ? data?.embedding?.values : data?.data?.[0]?.embedding;
  if (!Array.isArray(vector) || !vector.length || vector.some((n: any) => typeof n !== 'number')) throw new Error('Embedding provider returned an invalid vector');
  return { vector, provider, model: selectedModel };
}

function cosine(a: number[], b: number[]): number {
  if (!Array.isArray(b) || a.length !== b.length || !a.length) return -1;
  let dot = 0; let aa = 0; let bb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; }
  return aa && bb ? dot / (Math.sqrt(aa) * Math.sqrt(bb)) : -1;
}

class FileVectorAdapter implements VectorAdapter {
  readonly mode = 'file-development-fallback';
  constructor(private store: Store) {}
  async upsertChunk(chunk: VectorChunkRecord) {
    await this.store.upsert('vectorChunks', { ...chunk, updatedAt: iso(), createdAt: chunk.createdAt ?? iso() });
  }
  async search(vector: number[], limit: number, metadata: Record<string, any> = {}): Promise<VectorSearchResult[]> {
    const rows = (await this.store.list<any>('vectorChunks')).filter((r) => r.workspaceId === 'ws-demo' && r.embedding && Object.entries(metadata).every(([k, v]) => r.metadata?.[k] === v));
    return rows.map((r) => ({ id: r.id, documentId: r.documentId, score: cosine(vector, r.embedding), contentText: r.contentText, metadata: r.metadata ?? {}, mode: this.mode }))
      .sort((a, b) => b.score - a.score).slice(0, limit);
  }
  async deleteDocument(documentId: string) {
    for (const row of await this.store.list<any>('vectorChunks')) if (row.documentId === documentId) await this.store.remove('vectorChunks', row.id);
  }
}

class PgVectorAdapter implements VectorAdapter {
  mode = 'postgresql-json-fallback';
  private pool: any;
  private vectorColumn = false;
  async init(): Promise<this> {
    const { default: pg } = await import('pg');
    this.pool = new pg.Pool({ connectionString: config.databaseUrl, max: 5, ssl: /supabase|sslmode=require/.test(config.databaseUrl) ? { rejectUnauthorized: false } : undefined });
    const result = await this.pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name='vector_chunks' AND column_name='embedding_vector'`);
    this.vectorColumn = result.rows.length > 0;
    this.mode = this.vectorColumn ? 'postgresql-pgvector' : 'postgresql-json-fallback';
    return this;
  }
  async upsertChunk(chunk: VectorChunkRecord) {
    const payload = { ...chunk, updatedAt: iso(), createdAt: chunk.createdAt ?? iso() };
    if (this.vectorColumn && chunk.embedding.length === 1536) {
      await this.pool.query(`INSERT INTO vector_chunks (id, workspace_id, document_id, chunk_index, content_text, metadata, embedding, embedding_vector, payload, updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8::vector,$9,now()) ON CONFLICT (id) DO UPDATE SET content_text=EXCLUDED.content_text, metadata=EXCLUDED.metadata,
        embedding=EXCLUDED.embedding, embedding_vector=EXCLUDED.embedding_vector, payload=EXCLUDED.payload, updated_at=now()`,
        [chunk.id, chunk.workspaceId, chunk.documentId, chunk.chunkIndex, chunk.contentText, JSON.stringify(chunk.metadata), JSON.stringify(chunk.embedding), JSON.stringify(chunk.embedding), JSON.stringify(payload)]);
    } else {
      await this.pool.query(`INSERT INTO vector_chunks (id, workspace_id, document_id, chunk_index, content_text, metadata, embedding, payload, updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now()) ON CONFLICT (id) DO UPDATE SET content_text=EXCLUDED.content_text, metadata=EXCLUDED.metadata,
        embedding=EXCLUDED.embedding, payload=EXCLUDED.payload, updated_at=now()`,
        [chunk.id, chunk.workspaceId, chunk.documentId, chunk.chunkIndex, chunk.contentText, JSON.stringify(chunk.metadata), JSON.stringify(chunk.embedding), JSON.stringify(payload)]);
    }
  }
  async search(vector: number[], limit: number, metadata: Record<string, any> = {}): Promise<VectorSearchResult[]> {
    if (this.vectorColumn && vector.length === 1536) {
      const params: any[] = [JSON.stringify(vector)];
      let where = '';
      if (Object.keys(metadata).length) { params.push(JSON.stringify(metadata)); where = `AND metadata @> $${params.length}::jsonb`; }
      params.push(limit);
      const result = await this.pool.query(`SELECT payload, 1 - (embedding_vector <=> $1::vector) AS score FROM vector_chunks
        WHERE workspace_id='ws-demo' AND embedding_vector IS NOT NULL ${where} ORDER BY embedding_vector <=> $1::vector LIMIT $${params.length}`, params);
      if (result.rows.length) return result.rows.map((r: any) => ({ id: r.payload.id, documentId: r.payload.documentId, score: Number(r.score), contentText: r.payload.contentText, metadata: r.payload.metadata ?? {}, mode: 'postgresql-pgvector' }));
    }
    const result = await this.pool.query(`SELECT payload, embedding FROM vector_chunks WHERE workspace_id='ws-demo' AND embedding IS NOT NULL`);
    return result.rows.map((r: any) => ({ id: r.payload.id, documentId: r.payload.documentId, score: cosine(vector, r.embedding ?? r.payload.embedding), contentText: r.payload.contentText, metadata: r.payload.metadata ?? {}, mode: this.mode }))
      .filter((r: any) => Object.entries(metadata).every(([k, v]) => r.metadata[k] === v))
      .sort((a: any, b: any) => b.score - a.score).slice(0, limit);
  }
  async deleteDocument(documentId: string) { await this.pool.query('DELETE FROM vector_chunks WHERE document_id=$1', [documentId]); }
  async close() { await this.pool?.end(); }
}

export class VectorManager {
  private adapterPromise?: Promise<VectorAdapter>;
  constructor(private store: Store) {}
  private async adapter(): Promise<VectorAdapter> {
    if (!this.adapterPromise) this.adapterPromise = (async () => {
      if (config.databaseUrl) {
        try { return await new PgVectorAdapter().init(); }
        catch (error) {
          if (config.requirePostgres) throw error;
          console.warn('[vector] PostgreSQL vector adapter unavailable; using labelled development fallback', (error as Error).message);
        }
      }
      return new FileVectorAdapter(this.store);
    })();
    return this.adapterPromise;
  }
  async indexDocument(input: any): Promise<any> {
    const name = String(input.name ?? input.fileName ?? 'Untitled document');
    const text = await extractText(input);
    if (!text.trim()) throw new Error('Document contains no extractable text');
    if (text.length > 1_000_000) throw new Error('Document text exceeds the 1 MB processing limit');
    const provider = String(input.provider ?? process.env.EMBEDDING_PROVIDER ?? 'openai');
    const chunks = chunkText(text, Number(input.chunkSize ?? 1000), Number(input.chunkOverlap ?? 200), Number(input.chunkLimit ?? 100));
    if (!chunks.length) throw new Error('No chunks were produced');
    const document = { id: uid('vector-doc'), workspaceId: 'ws-demo', name, sourceType: input.mimeType ?? input.type ?? 'text', contentText: text, metadata: input.metadata ?? {}, status: 'processing', createdAt: iso(), updatedAt: iso() };
    await this.store.upsert('vectorDocuments', document);
    try {
      const embedded: VectorChunkRecord[] = [];
      for (const chunk of chunks) {
        const result = await embedWithProvider(chunk, provider, input.model);
        embedded.push({ id: uid('vector-chunk'), documentId: document.id, workspaceId: 'ws-demo', chunkIndex: embedded.length, contentText: chunk, metadata: { ...(input.metadata ?? {}), documentId: document.id, chunkIndex: embedded.length }, embedding: result.vector });
      }
      const adapter = await this.adapter();
      for (const chunk of embedded) await adapter.upsertChunk(chunk);
      Object.assign(document, { status: 'ready', chunkCount: chunks.length, embeddingProvider: provider, storageMode: adapter.mode, updatedAt: iso() });
      await this.store.upsert('vectorDocuments', document);
      return { document: { ...document, contentText: undefined }, chunkCount: chunks.length, storageMode: adapter.mode, mode: 'live' };
    } catch (error) {
      Object.assign(document, { status: 'failed', error: redactSecrets((error as Error).message), updatedAt: iso() });
      await this.store.upsert('vectorDocuments', document);
      throw error;
    }
  }
  async search(query: string, metadata: Record<string, any> = {}, limit = 5, provider?: string): Promise<any> {
    if (!String(query ?? '').trim()) throw new Error('Search query is required');
    const embedded = await embedWithProvider(String(query), provider ?? process.env.EMBEDDING_PROVIDER ?? 'openai');
    const adapter = await this.adapter();
    const results = await adapter.search(embedded.vector, Math.min(50, Math.max(1, limit)), metadata);
    return { query, results, mode: 'live', storageMode: adapter.mode, embeddingProvider: embedded.provider };
  }
  async listDocuments() { return (await this.store.list<any>('vectorDocuments')).map((d) => ({ ...d, contentText: undefined })); }
  async getDocument(id: string) { const doc = await this.store.get<any>('vectorDocuments', id); return doc ? { ...doc, contentText: undefined } : null; }
  async deleteDocument(id: string) { const adapter = await this.adapter(); await adapter.deleteDocument(id); return this.store.remove('vectorDocuments', id); }
  async knowledgeForAgent(agentId: string, query: string): Promise<any> {
    const agent = await this.store.get<any>('agents', agentId);
    if (!agent) throw new Error('Agent not found');
    const ids = new Set((agent.knowledgeSources ?? []).map((k: any) => k.id ?? k.documentId).filter(Boolean));
    const firstId = ids.values().next().value;
    const result = await this.search(query, firstId ? { documentId: firstId } : {}, 20);
    if (ids.size > 1) result.results = result.results.filter((r: any) => ids.has(r.documentId));
    result.results = result.results.slice(0, 8);
    return { ...result, context: result.results.map((r: any) => r.contentText).join('\n\n'), sources: result.results.map((r: any) => r.documentId) };
  }
  async close() { await this.adapterPromise?.then((adapter) => adapter.close?.()); }
}
