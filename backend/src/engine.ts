import { NODE_BY_TYPE, TRIGGER_TYPES } from './nodes.js';
import { runAi } from './ai.js';
import { assertSafeOutboundUrl, interpolate, evalCondition } from './security.js';
import { config } from './config.js';
import { callConnector } from './connectors.js';
import { callCustomApi } from './customapi.js';
import { embedText, cosineSimilarity } from './vector.js';

export interface FlowNode { id: string; type: string; position?: { x: number; y: number }; data?: Record<string, any>; config?: Record<string, any>; }
export interface FlowEdge { id: string; source: string; target: string; sourceHandle?: string; targetHandle?: string; label?: string; condition?: string; }
export interface WorkflowDefinition { nodes: FlowNode[]; edges: FlowEdge[]; }

export function validateWorkflow(def: WorkflowDefinition): string[] {
  const errors: string[] = [];
  if (!def || !Array.isArray(def.nodes) || !Array.isArray(def.edges)) return ['Workflow definition must include nodes[] and edges[].'];
  if (def.nodes.length === 0) errors.push('Workflow has no nodes.');
  const ids = new Set<string>();
  for (const n of def.nodes) {
    if (!n.id) errors.push('A node is missing an id.');
    if (ids.has(n.id)) errors.push(`Duplicate node id: ${n.id}`);
    ids.add(n.id);
    if (!NODE_BY_TYPE.has(n.type)) errors.push(`Unknown node type "${n.type}" on node ${n.id}.`);
  }
  const triggers = def.nodes.filter(n => TRIGGER_TYPES.has(n.type));
  if (def.nodes.length > 0 && triggers.length === 0) errors.push('Workflow must contain at least one trigger node.');
  for (const e of def.edges) {
    if (!ids.has(e.source)) errors.push(`Edge ${e.id} references missing source ${e.source}.`);
    if (!ids.has(e.target)) errors.push(`Edge ${e.id} references missing target ${e.target}.`);
  }
  // cycle detection (DFS)
  const adj = new Map<string, string[]>();
  def.edges.forEach(e => adj.set(e.source, [...(adj.get(e.source) ?? []), e.target]));
  const state = new Map<string, number>();
  const visit = (id: string): boolean => {
    if (state.get(id) === 1) return true;
    if (state.get(id) === 2) return false;
    state.set(id, 1);
    for (const nb of adj.get(id) ?? []) if (visit(nb)) return true;
    state.set(id, 2); return false;
  };
  for (const n of def.nodes) if (visit(n.id)) { errors.push('Workflow contains a cycle.'); break; }
  return errors;
}

export interface ExecLog { time: string; node: string; nodeId: string; type: string; message: string; status: 'success' | 'running' | 'waiting' | 'failed'; durationMs: number; input?: unknown; output?: unknown; }
export interface EngineResult { status: 'success' | 'failed' | 'waiting' | 'cancelled'; logs: ExecLog[]; outputData: Record<string, any>; stepsCompleted: number; totalSteps: number; errorMessage?: string; waitingOn?: string; nodeOutputs: Record<string, any>; }
export interface EngineContext {
  input: Record<string, any>;
  isCancelled?: () => boolean;
  onLog?: (l: ExecLog) => void;
  credentials?: Record<string, string>;
  demoMode?: boolean;
  /** Resolve an MCP tool call (serverId, toolName, args) -> result. Injected by the app layer. */
  mcpCallTool?: (serverId: string, toolName: string, args: Record<string, unknown>) => Promise<unknown>;
  /** Resolve a saved custom API definition by id. */
  getCustomApi?: (id: string) => Promise<any | null>;
  /** Vector chunks for vector-search (injected by app layer). */
  vectorChunks?: () => Promise<any[]>;
  /** OAuth access token resolver for connectors. */
  oauthToken?: (provider: string) => Promise<string | null>;
}

const nowTime = () => new Date().toTimeString().slice(0, 8);
async function httpNode(node: FlowNode, input: any, ctx: EngineContext): Promise<any> {
  const cfg = node.config ?? {};
  const urlRaw = interpolate(String(cfg.url ?? cfg.endpoint ?? ''), (input ?? {}) as Record<string, unknown>);
  if (!urlRaw) throw new Error('HTTP node: endpoint URL is required.');
  const url = await assertSafeOutboundUrl(urlRaw);
  const method = String(cfg.method ?? 'GET').toUpperCase();
  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), Math.min(Number(cfg.timeoutMs ?? 15000), 60000));
  try {
    let body: string | undefined;
    if (!['GET', 'HEAD'].includes(method)) body = cfg.body ? interpolate(JSON.stringify(cfg.body), (input ?? {}) as Record<string, unknown>) : JSON.stringify(input ?? {});
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (Array.isArray(cfg.headers)) for (const h of cfg.headers) if (h?.key) headers[h.key] = interpolate(String(h.value ?? ''), (input ?? {}) as Record<string, unknown>);
    const res = await fetch(url, { method, headers, body, signal: ctrl.signal, redirect: 'error' });
    const text = await res.text();
    let data: unknown; try { data = JSON.parse(text); } catch { data = text; }
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${url.hostname}`);
    return { status: res.status, data, headers: Object.fromEntries(res.headers.entries()) };
  } finally { clearTimeout(timeout); }
}

async function integrationAction(node: FlowNode, input: any, ctx: EngineContext): Promise<any> {
  const cfg = node.config ?? {};
  const label = node.data?.label ?? node.type;
  const render = (s: unknown) => interpolate(String(s ?? ''), (input ?? {}) as Record<string, unknown>);
  // Real sends when credentials exist; otherwise demo-mode labelled no-op, or config-required error outside demo mode.
  const demo = ctx.demoMode ?? config.demoMode;
  const needs: Record<string, { env?: string; cred?: string; fn: () => Promise<any> }> = {
    'n-telegram-msg': { env: 'TELEGRAM_BOT_TOKEN', cred: 'int-telegram', fn: async () => {
      const chatId = render(cfg.chatId ?? '@flowpro_alerts'); const text = render(cfg.message ?? 'FlowPro notification');
      const r = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: chatId, text }) });
      if (!r.ok) throw new Error(`Telegram HTTP ${r.status}`); return r.json(); } },
    'n-slack': { env: 'SLACK_BOT_TOKEN', cred: 'int-slack', fn: async () => {
      const r = await fetch('https://slack.com/api/chat.postMessage', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.SLACK_BOT_TOKEN}` }, body: JSON.stringify({ channel: render(cfg.channel ?? '#ops-alerts'), text: render(cfg.text ?? cfg.message ?? 'FlowPro notification') }) });
      const d: any = await r.json(); if (!d.ok) throw new Error(`Slack: ${d.error}`); return d; } },
    'n-discord': { env: 'DISCORD_WEBHOOK_URL', cred: 'int-discord', fn: async () => {
      const r = await fetch(process.env.DISCORD_WEBHOOK_URL!, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: render(cfg.channel ?? cfg.message ?? 'FlowPro notification') }) });
      if (!r.ok && r.status !== 204) throw new Error(`Discord HTTP ${r.status}`); return { ok: true }; } },
  };
  const spec = needs[node.type];
  if (spec && process.env[spec.env!]) return { mode: 'live', result: await spec.fn() };
  if (!demo) throw new Error(`${label}: integration not configured (missing ${spec?.env ?? 'credentials'}). Configure it in Integrations or enable Demo Mode.`);
  return { mode: 'demo', simulated: true, note: `${label} executed in Demo Mode (no live credential configured — nothing was sent externally).`, preview: { to: cfg.to ?? cfg.channel ?? cfg.chatId ?? null, subject: cfg.subject ?? null, message: render(cfg.message ?? cfg.text ?? cfg.body ?? '') } };
}

export async function executeNode(node: FlowNode, input: any, ctx: EngineContext): Promise<any> {
  const cfg = { ...(node.config ?? {}) };
  const def = NODE_BY_TYPE.get(node.type);
  if (!def) throw new Error(`Unknown node type ${node.type}`);
  switch (def.handler) {
    case 'trigger-passthrough': return input && Object.keys(input).length ? input : { triggeredBy: node.data?.label ?? node.type, timestamp: new Date().toISOString(), ...(cfg.payload ? safeJson(cfg.payload) : {}) };
    case 'http': return httpNode(node, input, ctx);
    case 'integration-action': return integrationAction(node, input, ctx);
    case 'db-ops': {
      const q = String(cfg.query ?? '').trim();
      if (/;\s*\S/.test(q.replace(/;\s*$/, ''))) throw new Error('Multiple SQL statements are not allowed.');
      if (!process.env.DATABASE_URL) {
        if ((ctx.demoMode ?? config.demoMode)) return { mode: 'demo', simulated: true, rows: [], rowCount: 0, note: 'Database Operations ran in Demo Mode (no DATABASE_URL configured). No query was executed.' };
        throw new Error('Database Operations: DATABASE_URL is not configured.');
      }
      const { default: pg } = await import('pg');
      const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
      try { const r = await pool.query(q, Array.isArray(cfg.params) ? cfg.params : []); return { rows: r.rows, rowCount: r.rowCount }; } finally { await pool.end(); }
    }
    case 'if': { const ok = evalCondition(String(cfg.expr ?? cfg.condition ?? '$json.priority == "high"'), (input ?? {}) as Record<string, unknown>); return { ...(input ?? {}), branch: ok ? 'true' : 'false', condition: ok }; }
    case 'switch': { const field = String(cfg.field ?? 'category'); const v = (input ?? {})?.[field]; return { ...(input ?? {}), branch: v === undefined ? 'fallback' : String(v), matched: v ?? null }; }
    case 'filter': { const items = Array.isArray(input?.items) ? input.items : Array.isArray(input) ? input : [input]; const rule = String(cfg.rule ?? ''); const matched = items.filter((it: any) => !rule || evalCondition(rule.startsWith('$json') ? rule : `$json.${rule}`, it ?? {})); return { items: matched, matchedCount: matched.length }; }
    case 'merge': { const arr = Array.isArray((input as any)?._branches) ? (input as any)._branches : [input]; return { merged: arr, count: arr.length, mode: cfg.mode ?? 'Append' }; }
    case 'loop': { const items = Array.isArray(input?.items) ? input.items : Array.isArray(input) ? input : [input]; const max = Math.min(Number(cfg.maxIterations ?? cfg.batchSize ?? 100), 1000); return { items: items.slice(0, max), count: Math.min(items.length, max), truncated: items.length > max }; }
    case 'wait': { const secs = parseWait(String(cfg.duration ?? '5 seconds')); return { ...(input ?? {}), waitedSeconds: secs, waiting: true, resumeAt: new Date(Date.now() + secs * 1000).toISOString() }; }
    case 'router': return { ...(input ?? {}), routed: cfg.strategy ?? 'First Match' };
    case 'ai': {
      const promptTpl = String(cfg.prompt ?? cfg.message ?? 'Summarize: {{$json.body}}');
      const prompt = interpolate(promptTpl, (input ?? {}) as Record<string, unknown>) || JSON.stringify(input ?? {});
      const res = await runAi({ prompt, system: cfg.systemPrompt, model: String(cfg.model ?? 'demo'), temperature: cfg.temperature ? Number(cfg.temperature) : undefined, maxTokens: cfg.maxTokens ? Number(cfg.maxTokens) : undefined }, node.data?.label ?? 'AI Node');
      let parsed: unknown = res.text; try { parsed = JSON.parse(res.text); } catch {}
      return { ...(typeof parsed === 'object' && parsed ? parsed as object : {}), text: res.text, response: res.text, summary: res.text, provider: res.provider, model: res.model, mode: res.mode, usage: res.usage };
    }
    case 'memory': return { ...(input ?? {}), history: (input as any)?.history ?? [], window: cfg.window ?? '12 messages' };
    case 'ai-tools': return { ...(input ?? {}), toolResult: { tool: cfg.toolName ?? 'web_search', mode: (ctx.demoMode ?? config.demoMode) ? 'demo' : 'unavailable', note: 'Tool registry hooks execute in the agent runner; node-level tool calls are simulated in Demo Mode.' } };
    case 'embeddings': { const text = interpolate(String(cfg.text ?? '{{$json.text}}'), (input ?? {}) as Record<string, unknown>); const vec = Array.from({ length: 8 }, (_, i) => Number(((text.charCodeAt(i % Math.max(text.length, 1)) || 0) / 255).toFixed(4))); return { ...(input ?? {}), vector: vec, dimensions: vec.length, mode: 'demo-hash', note: 'Deterministic demo embedding (configure a provider for real vectors).' }; }
    case 'vector': return { ...(input ?? {}), matches: [], mode: 'demo', note: 'Vector store query requires a configured Supabase/pgvector connection.' };
    case 'structured': { let parsed: unknown; try { parsed = JSON.parse(String((input as any)?.text ?? (input as any)?.response ?? input ?? '{}')); } catch { parsed = { raw: (input as any)?.text ?? input }; } return { json: parsed, ...(typeof parsed === 'object' && parsed ? parsed as object : {}) }; }
    case 'transform': {
      // SAFE transform: {{ $json.x }} templates + optional field mapping object. NEVER eval() user code.
      const mapping = cfg.mapping ?? cfg.fields;
      if (mapping && typeof mapping === 'object') {
        const out: Record<string, any> = { ...(input ?? {}) };
        for (const [k, v] of Object.entries(mapping)) out[k] = typeof v === 'string' ? interpolate(v, (input ?? {}) as Record<string, unknown>) : v;
        return out;
      }
      if (typeof mapping === 'string' && mapping.trim()) {
        // Treat code-looking strings as templates only when they contain {{ }}; otherwise refuse arbitrary code execution.
        if (/\{\{/.test(mapping)) return { ...(input ?? {}), value: interpolate(mapping, (input ?? {}) as Record<string, unknown>) };
        return { ...(input ?? {}), _note: 'Code Node: arbitrary JavaScript is disabled (no eval). Use {{ $json.field }} templates or a field mapping object instead.', expressionIgnored: mapping.slice(0, 120) };
      }
      return { ...(input ?? {}), transformedAt: new Date().toISOString() };
    }
    case 'date': return { ...(input ?? {}), formatted: new Date().toISOString(), timestamp: Date.now() };
    case 'custom-passthrough': return { ...(input ?? {}), result: input ?? {}, custom: cfg.label ?? node.data?.label ?? 'Custom Node' };
    case 'mcp-tool': {
      const serverId = String(cfg.serverId ?? '');
      const toolName = String(cfg.toolName ?? '');
      if (!serverId || !toolName) throw new Error('MCP Tool node: serverId and toolName are required.');
      if (!ctx.mcpCallTool) throw new Error('MCP Tool node: no MCP client is available in this execution context.');
      let args: Record<string, unknown> = {};
      if (cfg.arguments) {
        const rendered = interpolate(String(cfg.arguments), (input ?? {}) as Record<string, unknown>);
        try { args = JSON.parse(rendered || '{}'); } catch { throw new Error('MCP Tool node: arguments must be valid JSON.'); }
      }
      const result = await ctx.mcpCallTool(serverId, toolName, args);
      return { ...(input ?? {}), result, tool: toolName, serverId };
    }
    case 'connector': {
      const connectorId = String(cfg.connectorId ?? '');
      const actionId = String(cfg.actionId ?? '');
      if (!connectorId || !actionId) throw new Error('Connector node: connectorId and actionId are required.');
      let connInput: Record<string, unknown> = {};
      if (cfg.input) {
        const rendered = interpolate(String(cfg.input), (input ?? {}) as Record<string, unknown>);
        try { connInput = JSON.parse(rendered || '{}'); } catch { throw new Error('Connector node: input must be valid JSON.'); }
      }
      // Resolve credential: stored credential, env, or OAuth token.
      let credential: string | null = ctx.credentials?.[connectorId] ?? null;
      if (!credential && ctx.oauthToken) credential = await ctx.oauthToken(connectorId);
      const res = await callConnector(connectorId, actionId, connInput, { credential, demoMode: ctx.demoMode ?? config.demoMode });
      if (res.status === 'configuration-required') throw new Error(res.error);
      if (res.status === 'unavailable') throw new Error(res.error);
      if (res.status === 'error') throw new Error(res.error);
      return { ...(input ?? {}), result: res.result, connector: connectorId, action: actionId, mode: res.mode };
    }
    case 'custom-api': {
      const customApiId = String(cfg.customApiId ?? '');
      if (!customApiId) throw new Error('Custom API node: customApiId is required.');
      if (!ctx.getCustomApi) throw new Error('Custom API node: no custom API registry in this context.');
      const def = await ctx.getCustomApi(customApiId);
      if (!def) throw new Error(`Custom API not found: ${customApiId}`);
      let apiInput: Record<string, unknown> = {};
      if (cfg.input) {
        const rendered = interpolate(String(cfg.input), (input ?? {}) as Record<string, unknown>);
        try { apiInput = JSON.parse(rendered || '{}'); } catch { throw new Error('Custom API node: input must be valid JSON.'); }
      }
      const res = await callCustomApi(def, apiInput);
      if (res.status === 'error') throw new Error(res.error);
      return { ...(input ?? {}), result: res.data, mapped: res.mapped, statusCode: res.statusCode };
    }
    case 'vector-search': {
      const query = interpolate(String(cfg.query ?? '{{$json.query}}'), (input ?? {}) as Record<string, unknown>) || String((input as any)?.query ?? '');
      const topK = Math.min(Math.max(Number(cfg.topK ?? 5), 1), 50);
      if (!ctx.vectorChunks) return { ...(input ?? {}), matches: [], mode: 'unavailable', note: 'Vector search requires the knowledge service (not available in this context).' };
      const chunks = await ctx.vectorChunks();
      const { vector } = await embedText(query);
      const scored = chunks
        .filter(c => !cfg.agentId || c.agentId === cfg.agentId)
        .map(c => ({ chunk: c, score: cosineSimilarity(vector, c.embedding ?? []) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, topK);
      return { ...(input ?? {}), matches: scored.map(s => ({ text: s.chunk.text, score: Math.round(s.score * 1000) / 1000, documentId: s.chunk.documentId })), query, count: scored.length };
    }
    default: return input ?? {};
  }
}
function safeJson(s: unknown): Record<string, any> { try { const v = JSON.parse(String(s)); return typeof v === 'object' && v ? v : {}; } catch { return {}; } }
function parseWait(s: string): number { const m = s.match(/(\d+)\s*(second|minute|hour)?/i); if (!m) return 5; const n = Number(m[1]); const u = (m[2] ?? 'second').toLowerCase(); return u.startsWith('min') ? n * 60 : u.startsWith('hour') ? n * 3600 : n; }

/** Topological execution with branch pruning, retries, cancellation, wait-pause. */
export async function runWorkflow(def: WorkflowDefinition, ctx: EngineContext): Promise<EngineResult> {
  const logs: ExecLog[] = [];
  const outputs: Record<string, any> = {};
  const errors = validateWorkflow(def);
  if (errors.length) return { status: 'failed', logs, outputData: {}, stepsCompleted: 0, totalSteps: def.nodes?.length ?? 0, errorMessage: errors.join(' '), nodeOutputs: outputs };
  const started = Date.now();
  const byId = new Map(def.nodes.map(n => [n.id, n]));
  const incoming = new Map<string, FlowEdge[]>();
  const outgoing = new Map<string, FlowEdge[]>();
  def.edges.forEach(e => { incoming.set(e.target, [...(incoming.get(e.target) ?? []), e]); outgoing.set(e.source, [...(outgoing.get(e.source) ?? []), e]); });
  const indegree = new Map(def.nodes.map(n => [n.id, (incoming.get(n.id) ?? []).length]));
  const queue = def.nodes.filter(n => (indegree.get(n.id) ?? 0) === 0).map(n => n.id);
  const branchOf = new Map<string, string>(); // nodeId -> branch label it emitted
  let waitingOn: string | undefined;
  const pushLog = (l: ExecLog) => { logs.push(l); ctx.onLog?.(l); };

  while (queue.length) {
    if (ctx.isCancelled?.()) { return finish('cancelled', 'Execution cancelled by user.'); }
    if (Date.now() - started > config.maxExecutionMs) { return finish('failed', `Execution exceeded maximum duration (${config.maxExecutionMs}ms).`); }
    const id = queue.shift()!;
    const node = byId.get(id)!;
    const ins = incoming.get(id) ?? [];
    // Branch pruning: skip if all incoming edges come from a different branch than emitted.
    if (ins.length) {
      const activeIns = ins.filter(e => {
        const srcOut = outputs[e.source];
        if (srcOut && typeof srcOut === 'object' && 'branch' in srcOut) {
          // Branch handles may arrive as sourceHandle, edge label, or `condition`.
          const want = e.sourceHandle ?? (e as any).label ?? (e as any).condition;
          if (want === undefined || want === null) return true;
          const w = String(want).toLowerCase();
          // Editors often emit generic connection handles (e.g. "bottom-source").
          // Those do not identify a branch, so they must not prune the edge.
          const isBranchToken = ['true', 'false', 'yes', 'no', 'other', 'fallback', 'a', 'b', 'default'].includes(w)
            || w === String((srcOut as any).branch).toLowerCase();
          if (!isBranchToken) return true;
          return w === String((srcOut as any).branch).toLowerCase();
        }
        return true;
      });
      if (activeIns.length === 0) { // skipped node: propagate indegree
        continue;
      }
    }
    // Gather input: merge upstream outputs (last wins, plus _branches for Merge nodes)
    const upEdges = (incoming.get(id) ?? []).filter(e => outputs[e.source] !== undefined);
    let input: any = upEdges.length === 1 ? outputs[upEdges[0].source] : upEdges.length ? Object.assign({}, ...upEdges.map(e => outputs[e.source] ?? {}), { _branches: upEdges.map(e => outputs[e.source]) }) : (ctx.input ?? {});
    const t0 = Date.now();
    const maxRetries = Math.min(Math.max(0, Number((node.config as any)?.retries ?? (node.config as any)?.retryCount ?? 0)), 5);
    let lastErr: Error | null = null; let out: any;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try { out = await executeNode(node, input, ctx); lastErr = null; break; }
      catch (err) { lastErr = err as Error; if (attempt < maxRetries) await new Promise(r => setTimeout(r, Math.min(250 * 2 ** attempt, 2000))); }
    }
    const ms = Date.now() - t0;
    const label = node.data?.label ?? node.type;
    if (lastErr) {
      pushLog({ time: nowTime(), node: label, nodeId: id, type: node.type, message: `${label} failed: ${lastErr.message}`, status: 'failed', durationMs: ms, input });
      return finish('failed', lastErr.message);
    }
    const isWait = NODE_BY_TYPE.get(node.type)?.handler === 'wait';
    outputs[id] = out;
    pushLog({ time: nowTime(), node: label, nodeId: id, type: node.type, message: isWait ? `${label} waiting (${out.waitedSeconds}s) — execution paused` : `${label} completed`, status: isWait ? 'waiting' : 'success', durationMs: ms, input, output: out });
    if (isWait) { waitingOn = id; return finish('waiting', undefined, id); }
    for (const e of outgoing.get(id) ?? []) {
      const d = (indegree.get(e.target) ?? 0) - 1; indegree.set(e.target, d);
      if (d <= 0 && !queue.includes(e.target)) queue.push(e.target);
    }
    void branchOf;
  }
  return finish('success');
  function finish(status: EngineResult['status'], errorMessage?: string, waitId?: string): EngineResult {
    const lastOut = Object.values(outputs).pop() as any;
    return { status, logs, outputData: (lastOut && typeof lastOut === 'object' ? lastOut : { result: lastOut ?? null }), stepsCompleted: logs.filter(l => l.status === 'success' || l.status === 'waiting').length, totalSteps: def.nodes.length, errorMessage, waitingOn: waitId, nodeOutputs: outputs };
  }
}
