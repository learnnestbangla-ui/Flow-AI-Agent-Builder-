import { NODE_BY_TYPE, TRIGGER_TYPES } from './nodes.js';
import { runAi } from './ai.js';
import { interpolate, evalCondition, safeFetch } from './security.js';
import { embedWithProvider as embedTextWithProvider } from './vector.js';
import { config } from './config.js';

export interface FlowNode { id: string; type: string; position?: { x: number; y: number }; data?: Record<string, any>; config?: Record<string, any>; }
export interface FlowEdge { id: string; source: string; target: string; sourceHandle?: string; targetHandle?: string; label?: string; }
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
export interface EngineResumeState { outputs: Record<string, any>; resolved: string[]; logs: ExecLog[]; }
export interface EngineResult { status: 'success' | 'failed' | 'waiting' | 'cancelled'; logs: ExecLog[]; outputData: Record<string, any>; stepsCompleted: number; totalSteps: number; errorMessage?: string; waitingOn?: string; resumeAt?: string; nodeOutputs: Record<string, any>; resumeState?: EngineResumeState; }
export interface EngineContext { input: Record<string, any>; isCancelled?: () => boolean; onLog?: (l: ExecLog) => void; credentials?: Record<string, string>; demoMode?: boolean; signal?: AbortSignal; resume?: EngineResumeState; vectorManager?: any; toolRunner?: (request: any) => Promise<any>; }

const nowTime = () => new Date().toTimeString().slice(0, 8);
async function httpNode(node: FlowNode, input: any, ctx: EngineContext): Promise<any> {
  const cfg = node.config ?? {};
  const urlRaw = interpolate(String(cfg.url ?? cfg.endpoint ?? ''), (input ?? {}) as Record<string, unknown>);
  if (!urlRaw) throw new Error('HTTP node: endpoint URL is required.');
  const method = String(cfg.method ?? 'GET').toUpperCase();
  let body: string | undefined;
  if (!['GET', 'HEAD'].includes(method)) body = cfg.body ? interpolate(JSON.stringify(cfg.body), (input ?? {}) as Record<string, unknown>) : JSON.stringify(input ?? {});
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (Array.isArray(cfg.headers)) for (const h of cfg.headers) if (h?.key) headers[h.key] = interpolate(String(h.value ?? ''), (input ?? {}) as Record<string, unknown>);
  if (cfg.authType === 'bearer' && ctx.credentials?.token) headers.authorization = `Bearer ${ctx.credentials.token}`;
  const res = await safeFetch(urlRaw, { method, headers, body, signal: ctx.signal, timeoutMs: Math.min(Number(cfg.timeoutMs ?? 15000), 60000), maxResponseBytes: config.maxResponseBytes });
  const text = await res.text();
  let data: unknown; try { data = JSON.parse(text); } catch { data = text; }
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(urlRaw).hostname}`);
  return { status: res.status, data, headers: Object.fromEntries(res.headers.entries()) };
}

async function integrationAction(node: FlowNode, input: any, ctx: EngineContext): Promise<any> {
  const cfg = node.config ?? {};
  const label = node.data?.label ?? node.type;
  const render = (value: unknown) => interpolate(String(value ?? ''), (input ?? {}) as Record<string, unknown>);
  const demo = ctx.demoMode ?? config.demoMode;
  const credential = (name: string) => ctx.credentials?.[name] ?? process.env[name];
  const parse = async (response: Response) => { const text = await response.text(); try { return JSON.parse(text); } catch { return text; } };
  const telegram = credential('TELEGRAM_BOT_TOKEN');
  const slack = credential('SLACK_BOT_TOKEN');
  const discord = credential('DISCORD_WEBHOOK_URL');
  if (node.type === 'n-telegram-msg' && telegram) {
    const response = await safeFetch(`https://api.telegram.org/bot${telegram}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: render(cfg.chatId ?? '@flowpro_alerts'), text: render(cfg.message ?? 'FlowPro notification') }), signal: ctx.signal, timeoutMs: 20_000 });
    const data = await parse(response); if (!response.ok || data?.ok === false) throw new Error(`Telegram HTTP ${response.status}${data?.description ? `: ${data.description}` : ''}`); return { mode: 'live', result: data };
  }
  if (node.type === 'n-slack' && slack) {
    const response = await safeFetch('https://slack.com/api/chat.postMessage', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${slack}` }, body: JSON.stringify({ channel: render(cfg.channel ?? '#ops-alerts'), text: render(cfg.text ?? cfg.message ?? 'FlowPro notification') }), signal: ctx.signal, timeoutMs: 20_000 });
    const data = await parse(response); if (!response.ok || data?.ok === false) throw new Error(`Slack: ${data?.error ?? `HTTP ${response.status}`}`); return { mode: 'live', result: data };
  }
  if (node.type === 'n-discord' && discord) {
    const response = await safeFetch(discord, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: render(cfg.channel ?? cfg.message ?? 'FlowPro notification') }), signal: ctx.signal, timeoutMs: 20_000 });
    if (!response.ok && response.status !== 204) throw new Error(`Discord HTTP ${response.status}`); return { mode: 'live', result: { ok: true } };
  }
  if (!demo) throw new Error(`${label}: integration not configured (missing credentials). Configure it in Integrations.`);
  return { mode: 'demo', simulated: true, note: `${label} executed in Demo Mode (no live credential configured — nothing was sent externally).`, preview: { to: cfg.to ?? cfg.channel ?? cfg.chatId ?? null, subject: cfg.subject ?? null, message: render(cfg.message ?? cfg.text ?? cfg.body ?? '') } };
}

export async function executeNode(node: FlowNode, input: any, ctx: EngineContext): Promise<any> {
  const cfg = { ...(node.config ?? {}) };
  const def = NODE_BY_TYPE.get(node.type);
  if (!def) throw new Error(`Unknown node type ${node.type}`);
  if (def.executionCapability === 'metadata-only') throw new Error(`${node.data?.label ?? node.type} is metadata-only and cannot be executed.`);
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
    case 'ai-tools': {
      if (!ctx.toolRunner) return { ...(input ?? {}), toolResult: { tool: cfg.toolName ?? null, mode: 'unavailable', note: 'No tool runner is configured for this node. Configure an approved API or MCP tool in the AI Agent Builder.' } };
      const result = await ctx.toolRunner({ tool: cfg.toolName, input: input ?? {}, agentId: cfg.agentId });
      return { ...(input ?? {}), toolResult: result };
    }
    case 'embeddings': {
      const text = interpolate(String(cfg.text ?? '{{$json.text}}'), (input ?? {}) as Record<string, unknown>);
      const embedded = await embedTextWithProvider(text, String(cfg.provider ?? process.env.EMBEDDING_PROVIDER ?? 'openai'), cfg.model ? String(cfg.model) : undefined);
      return { ...(input ?? {}), vector: embedded.vector, dimensions: embedded.vector.length, mode: 'live', provider: embedded.provider, model: embedded.model };
    }
    case 'vector': {
      if (!ctx.vectorManager) throw new Error('Vector node requires a configured vector manager and embedding provider.');
      const query = interpolate(String(cfg.query ?? '{{$json.query}}'), (input ?? {}) as Record<string, unknown>);
      const result = await ctx.vectorManager.search(query, cfg.metadata ?? {}, Number(cfg.limit ?? 5), cfg.provider);
      return { ...(input ?? {}), matches: result.results, mode: 'live', storageMode: result.storageMode };
    }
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
    default: return input ?? {};
  }
}
function safeJson(s: unknown): Record<string, any> { try { const v = JSON.parse(String(s)); return typeof v === 'object' && v ? v : {}; } catch { return {}; } }
function parseWait(s: string): number { const m = s.match(/(\d+)\s*(second|minute|hour)?/i); if (!m) return 5; const n = Number(m[1]); const u = (m[2] ?? 'second').toLowerCase(); return u.startsWith('min') ? n * 60 : u.startsWith('hour') ? n * 3600 : n; }

/** Resumable topological execution with parallel ready branches, retries and wait-state persistence. */
export async function runWorkflow(def: WorkflowDefinition, ctx: EngineContext): Promise<EngineResult> {
  const errors = validateWorkflow(def);
  if (errors.length) return { status: 'failed', logs: [], outputData: {}, stepsCompleted: 0, totalSteps: def?.nodes?.length ?? 0, errorMessage: errors.join(' '), nodeOutputs: {} };
  const logs: ExecLog[] = ctx.resume?.logs ? structuredClone(ctx.resume.logs) : [];
  const outputs: Record<string, any> = { ...(ctx.resume?.outputs ?? {}) };
  const resolved = new Set<string>(ctx.resume?.resolved ?? []);
  const started = Date.now();
  const byId = new Map(def.nodes.map((n) => [n.id, n]));
  const incoming = new Map<string, FlowEdge[]>();
  const outgoing = new Map<string, FlowEdge[]>();
  def.edges.forEach((e) => { incoming.set(e.target, [...(incoming.get(e.target) ?? []), e]); outgoing.set(e.source, [...(outgoing.get(e.source) ?? []), e]); });
  const pushLog = (l: ExecLog) => { logs.push(l); ctx.onLog?.(l); };
  const routingHandlers = new Set(['if', 'switch', 'router']);
  const edgeActive = (edge: FlowEdge): boolean => {
    if (!resolved.has(edge.source)) return false;
    const source = byId.get(edge.source);
    if (!source || !routingHandlers.has(NODE_BY_TYPE.get(source.type)?.handler ?? '')) return true;
    const output = outputs[edge.source];
    const branch = output && typeof output === 'object' && 'branch' in output ? String(output.branch) : '';
    const handle = String(edge.sourceHandle ?? edge.label ?? '');
    if (!handle) return branch === 'true' || branch === 'fallback';
    if (handle === 'fallback') {
      const siblings = outgoing.get(edge.source) ?? [];
      const hasMatch = siblings.some((other) => {
        const otherHandle = String(other.sourceHandle ?? other.label ?? '');
        return otherHandle && otherHandle !== 'fallback' && otherHandle === branch;
      });
      return !hasMatch;
    }
    return branch === handle;
  };
  const activeIncoming = (id: string) => (incoming.get(id) ?? []).filter(edgeActive);
  const makeResumeState = (): EngineResumeState => ({ outputs: structuredClone(outputs), resolved: [...resolved], logs: structuredClone(logs) });
  const finish = (status: EngineResult['status'], errorMessage?: string, waitId?: string, resumeAt?: string): EngineResult => {
    const outputIds = [...resolved].filter((id) => outputs[id] !== undefined);
    const lastOut = outputIds.length ? outputs[outputIds[outputIds.length - 1]] : undefined;
    return { status, logs, outputData: lastOut && typeof lastOut === 'object' ? lastOut : { result: lastOut ?? null }, stepsCompleted: logs.filter((l) => l.status === 'success' || l.status === 'waiting').length,
      totalSteps: def.nodes.length, errorMessage, waitingOn: waitId, resumeAt, nodeOutputs: outputs, resumeState: status === 'waiting' ? makeResumeState() : undefined };
  };
  const executeOne = async (id: string): Promise<{ id: string; node: FlowNode; input: any; output?: any; error?: Error }> => {
    const node = byId.get(id)!;
    const ins = incoming.get(id) ?? [];
    const active = activeIncoming(id);
    const upstream = active.map((e) => outputs[e.source]);
    const input = ins.length === 0 ? (ctx.input ?? {}) : upstream.length === 1 ? upstream[0] : upstream.length ? Object.assign({}, ...upstream.map((value) => value && typeof value === 'object' ? value : { value }), { _branches: upstream }) : {};
    const maxRetries = Math.min(Math.max(0, Number(node.config?.retries ?? node.config?.retryCount ?? 0)), 5);
    const timeoutMs = Math.min(Math.max(1000, Number(node.config?.timeoutMs ?? 30_000)), Math.max(1000, config.maxExecutionMs));
    let lastError: Error | null = null;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (ctx.isCancelled?.()) return { id, node, input, error: new Error('Execution cancelled by user.') };
      const controller = new AbortController();
      const abort = () => controller.abort();
      if (ctx.signal?.aborted) controller.abort(); else ctx.signal?.addEventListener('abort', abort, { once: true });
      let timer: NodeJS.Timeout | undefined;
      try {
        const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error(`Node ${node.data?.label ?? id} exceeded its ${timeoutMs}ms timeout`)); }, timeoutMs); });
        const output = await Promise.race([executeNode(node, input, { ...ctx, signal: controller.signal }), timeout]);
        return { id, node, input, output };
      } catch (error) {
        lastError = error as Error;
        if (attempt < maxRetries && !ctx.isCancelled?.()) await new Promise((resolve) => setTimeout(resolve, Math.min(250 * 2 ** attempt, 2000)));
      } finally { if (timer) clearTimeout(timer); ctx.signal?.removeEventListener('abort', abort); }
    }
    return { id, node, input, error: lastError ?? new Error('Node execution failed') };
  };

  while (true) {
    if (ctx.isCancelled?.()) return finish('cancelled', 'Execution cancelled by user.');
    if (Date.now() - started > config.maxExecutionMs) return finish('failed', `Execution exceeded maximum duration (${config.maxExecutionMs}ms).`);
    // Propagate nodes whose incoming branches were all pruned. All source nodes must be resolved first.
    let changed = true;
    while (changed) {
      changed = false;
      for (const node of def.nodes) {
        if (resolved.has(node.id)) continue;
        const ins = incoming.get(node.id) ?? [];
        if (ins.length && ins.every((e) => resolved.has(e.source)) && activeIncoming(node.id).length === 0) { resolved.add(node.id); changed = true; }
      }
    }
    const ready = def.nodes.filter((node) => {
      if (resolved.has(node.id)) return false;
      const ins = incoming.get(node.id) ?? [];
      return ins.length === 0 || (ins.every((e) => resolved.has(e.source)) && activeIncoming(node.id).length > 0);
    });
    if (!ready.length) {
      if (resolved.size === def.nodes.length) return finish('success');
      return finish('failed', 'Workflow contains no executable path; check branch connections.');
    }
    const results = await Promise.all(ready.map((node) => executeOne(node.id)));
    let waitResult: { id: string; node: FlowNode; input: any; output?: any; error?: Error } | undefined;
    for (const result of results) {
      const label = result.node.data?.label ?? result.node.type;
      if (result.error) {
        pushLog({ time: nowTime(), node: label, nodeId: result.id, type: result.node.type, message: `${label} failed: ${result.error.message}`, status: 'failed', durationMs: 0, input: result.input });
        return finish('failed', result.error.message);
      }
      const output = result.output;
      outputs[result.id] = output;
      resolved.add(result.id);
      const isWait = NODE_BY_TYPE.get(result.node.type)?.handler === 'wait';
      pushLog({ time: nowTime(), node: label, nodeId: result.id, type: result.node.type,
        message: isWait ? `${label} waiting (${output?.waitedSeconds ?? 0}s) — execution paused` : `${label} completed`,
        status: isWait ? 'waiting' : 'success', durationMs: 0, input: result.input, output });
      if (isWait && !waitResult) waitResult = result;
    }
    if (waitResult) return finish('waiting', undefined, waitResult.id, waitResult.output?.resumeAt);
  }
}
