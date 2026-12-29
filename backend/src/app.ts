import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import { z } from 'zod';
import crypto from 'node:crypto';
import type { Store } from './store.js';
import { seedDb, DEMO_WORKSPACE_ID } from './seed.js';
import { NODE_DEFINITIONS, NODE_CATEGORIES, NODE_BY_TYPE } from './nodes.js';
import { validateWorkflow, runWorkflow, type WorkflowDefinition } from './engine.js';
import { runAi, AI_PROVIDERS } from './ai.js';
import { DbQueue, nextCronRun, presetToCron } from './queue.js';
import { encryptSecret, decryptSecret, hashApiKey, maskSecret, signHmac, timingSafeEqualStr, assertSafeOutboundUrl } from './security.js';
import { config } from './config.js';
import { McpManager, validateMcpServerConfig, publicMcpServer, encryptMcpAuth, decryptMcpAuth, sanitizeMcpAuth, validateToolArgs, type McpServerRecord, type McpToolRecord } from './mcp.js';
import { OAuthManager, OAUTH_PROVIDERS, publicOAuthConnection, defaultRedirectUri, type OAuthConnection, type OAuthProviderId } from './oauth.js';
import { CONNECTOR_SEED, CONNECTOR_BY_ID, callConnector, testConnector, resolveConnectorCredential, connectorCatalog } from './connectors.js';
import { validateCustomApi, publicCustomApi, callCustomApi, encryptCustomApiAuth, type CustomApiDef } from './customapi.js';
import { extractText, chunkText, embedText, cosineSimilarity, validateEmbedding, isSupportedUpload, detectVectorBackend, contentHash, type VectorDocument, type VectorChunk } from './vector.js';
import { SUPPORTED_TRIGGER_EVENTS, validateTrigger, pollTrigger, dedupeKeyFor, type TriggerDef } from './triggers.js';
import { createApproval, validateApprovalToken, publicApproval, isExpired, type ApprovalRecord } from './approvals.js';
import { orchestrateAgent, type AgentToolDef } from './agentOrchestrator.js';

const uid = (p: string) => `${p}-${crypto.randomUUID().slice(0, 8)}`;
const iso = () => new Date().toISOString();
const publicKey = (k: any) => { const { keyHash, ...rest } = k ?? {}; return rest; };
const publicCred = (c: any) => c ? { id: c.id, name: c.name, kind: c.kind, masked: c.masked, status: c.status, createdAt: c.createdAt, integrationId: c.integrationId } : c;

const workflowSchema = z.object({
  name: z.string().min(1).max(120), description: z.string().max(2000).optional(),
  definition: z.object({ nodes: z.array(z.any()).max(500), edges: z.array(z.any()).max(1000) }).optional(),
  active: z.boolean().optional(), tags: z.array(z.string()).optional(), folder: z.string().optional(),
  iconKey: z.string().optional(), color: z.string().optional(), bg: z.string().optional(),
}).passthrough();
const agentSchema = z.object({ name: z.string().min(1).max(120), description: z.string().optional(), model: z.string().optional(), systemPrompt: z.string().optional() }).passthrough();

function paginate<T>(arr: T[], q: any) {
  const page = Math.max(1, Number(q.page ?? 1)), limit = Math.min(200, Math.max(1, Number(q.limit ?? 50)));
  const sorted = [...arr];
  if (q.sort === 'name') sorted.sort((a: any, b: any) => String(a.name ?? '').localeCompare(String(b.name ?? '')));
  else if (q.sort === 'newest') sorted.sort((a: any, b: any) => String(b.updatedAt ?? b.createdAt ?? '').localeCompare(String(a.updatedAt ?? a.createdAt ?? '')));
  return { data: sorted.slice((page - 1) * limit, page * limit), pagination: { page, limit, total: arr.length, pages: Math.max(1, Math.ceil(arr.length / limit)) } };
}

export async function buildApp(store: Store) {
  const app = await Fastify({ logger: false, bodyLimit: 1_048_576 });
  await app.register(cors, { origin: true, credentials: false });
  const sseClients = new Set<any>();
  const broadcast = (event: string, data: any) => { const line = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`; for (const res of sseClients) { try { res.write(line); } catch { sseClients.delete(res); } } };
  const queue = new DbQueue(store);
  queue.onExecutionUpdate = (ex) => broadcast('execution', { id: ex.id, status: ex.status, workflowId: ex.workflowId });
  const audit = async (action: string, meta: any = {}) => { try { await store.upsert('auditLogs', { id: uid('audit'), workspaceId: DEMO_WORKSPACE_ID, action, meta, at: iso() }); } catch {} };
  const ok = (reply: any, data: any, code = 200) => reply.code(code).send(data);

  // ---- global hooks: rate limit (simple token bucket), error format
  const buckets = new Map<string, { n: number; reset: number }>();
  app.addHook('onRequest', async (req, reply) => {
    const now = Date.now(); const key = req.ip;
    const b = buckets.get(key) ?? { n: 0, reset: now + 60_000 };
    if (now > b.reset) { b.n = 0; b.reset = now + 60_000; }
    if (++b.n > 600) return reply.code(429).send({ error: { code: 'RATE_LIMITED', message: 'Too many requests. Please slow down.' } });
    buckets.set(key, b);
    reply.header('x-content-type-options', 'nosniff'); reply.header('x-frame-options', 'DENY'); reply.header('referrer-policy', 'no-referrer');
  });
  app.setErrorHandler((err: any, req, reply) => {
    const status = err.statusCode ?? (err instanceof z.ZodError ? 400 : 500);
    if (status >= 500) console.error('[api]', err);
    reply.code(status).send({ error: { code: err.code ?? (status === 400 ? 'VALIDATION_ERROR' : 'INTERNAL_ERROR'), message: status >= 500 ? 'Internal server error. Please try again.' : err.message, details: err instanceof z.ZodError ? err.issues : undefined } });
  });
  app.setNotFoundHandler((req, reply) => reply.code(404).send({ error: { code: 'NOT_FOUND', message: `Route ${req.method} ${req.url} not found` } }));
  const parse = <T>(schema: z.ZodType<T>, body: any): T => schema.parse(body ?? {});

  // ---- health / docs
  app.get('/health', async () => ({ status: 'ok', service: 'flowpro-backend', store: store.kind, demoMode: config.demoMode, time: iso() }));
  app.get('/api/v1/health', async () => ({ status: 'ok', store: store.kind, demoMode: config.demoMode }));
  app.get('/api/openapi.json', async () => openapiSpec());
  app.get('/api/docs', async (req, reply) => reply.type('text/html').send(`<!doctype html><title>FlowPro API Docs</title><h1>FlowPro API</h1><p>OpenAPI JSON: <a href="/api/openapi.json">/api/openapi.json</a></p><pre>${JSON.stringify(Object.keys(openapiSpec().paths), null, 2)}</pre>`));
  app.get('/api/v1/events', async (req, reply) => { // SSE
    reply.raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'access-control-allow-origin': '*' });
    reply.raw.write(`event: ready\ndata: ${JSON.stringify({ ok: true, time: iso() })}\n\n`);
    sseClients.add(reply.raw);
    const hb = setInterval(() => { try { reply.raw.write(': ping\n\n'); } catch {} }, 25000);
    req.raw.on('close', () => { clearInterval(hb); sseClients.delete(reply.raw); });
    return reply;
  });

  // ---- auth (disabled by design this phase)
  app.all('/api/v1/auth/*', async (req, reply) => ok(reply, { error: { code: 'AUTH_DISABLED', message: 'Authentication is disabled in Demo Mode. A single Demo Workspace is used; auth architecture is prepared but not activated.' } }, 501));

  // ---- workspaces / settings
  app.get('/api/v1/workspaces', async () => store.list('workspaces'));
  app.get('/api/v1/workspaces/:id', async (req: any, reply) => { const w = await store.get('workspaces', req.params.id); return w ?? reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Workspace not found' } }); });
  app.get('/api/v1/settings', async () => (await store.get('workspaces', DEMO_WORKSPACE_ID))?.settings ?? {});
  app.patch('/api/v1/settings', async (req: any) => { const ws = await store.get<any>('workspaces', DEMO_WORKSPACE_ID); ws.settings = { ...ws.settings, ...(req.body ?? {}) }; await store.upsert('workspaces', ws); await audit('settings.update', req.body); return ws.settings; });
  app.post('/api/v1/demo/reset', async (req: any, reply) => {
    if (!config.demoMode) return reply.code(403).send({ error: { code: 'DEMO_DISABLED', message: 'Demo reset is disabled when DEMO_MODE=false.' } });
    if (process.env.DEMO_RESET_TOKEN && req.headers['x-demo-reset-token'] !== process.env.DEMO_RESET_TOKEN) return reply.code(403).send({ error: { code: 'FORBIDDEN', message: 'Invalid demo reset token.' } });
    await store.reset(() => seedDb()); broadcast('system', { type: 'demo-reset' }); return { ok: true, message: 'Demo Workspace reset to seed data.' };
  });

  // ---- dashboard / analytics / admin
  app.get('/api/v1/dashboard', async () => {
    const [wfs, exs, agents] = await Promise.all([store.list<any>('workflows'), store.list<any>('executions'), store.list<any>('agents')]);
    return { stats: { workflows: wfs.length, activeWorkflows: wfs.filter(w => w.active).length, executions: wfs.reduce((a, w) => a + (w.executions ?? 0), 0), agents: agents.length, avgSuccessRate: wfs.length ? Math.round(wfs.reduce((a, w) => a + (w.successRate ?? 100), 0) / wfs.length * 10) / 10 : 100 }, recentWorkflows: wfs.slice(0, 6), recentExecutions: exs.slice(0, 6) };
  });
  app.get('/api/v1/analytics', async () => {
    const [wfs, exs] = await Promise.all([store.list<any>('workflows'), store.list<any>('executions')]);
    const byStatus: Record<string, number> = {}; exs.forEach(e => { byStatus[e.status] = (byStatus[e.status] ?? 0) + 1; });
    return { workflows: wfs.length, executionsByStatus: byStatus, totalExecutions: wfs.reduce((a, w) => a + (w.executions ?? 0), 0), perWorkflow: wfs.map(w => ({ id: w.id, name: w.name, executions: w.executions, successRate: w.successRate })), growth: [{ month: 'Jul', executions: 4200 }, { month: 'Aug', executions: 5100 }, { month: 'Sep', executions: 4950 }, { month: 'Oct', executions: 6800 }, { month: 'Nov', executions: 7600 }, { month: 'Dec', executions: 8540 }] };
  });
  app.get('/api/v1/admin', async () => ({ metrics: { store: store.kind, demoMode: config.demoMode, uptimeSec: Math.round(process.uptime()) }, health: { status: 'ok', db: store.kind }, counts: { workflows: (await store.list('workflows')).length, executions: (await store.list('executions')).length, agents: (await store.list('agents')).length } }));
  app.get('/api/v1/admin/audit-logs', async (req: any) => paginate(await store.list('auditLogs'), req.query));

  // ---- workflows
  app.get('/api/v1/workflows', async (req: any) => {
    let wfs = await store.list<any>('workflows');
    const q = (req.query.q ?? req.query.search ?? '').toString().toLowerCase();
    if (q) wfs = wfs.filter(w => (w.name + w.description + (w.tags ?? []).join(' ')).toLowerCase().includes(q));
    if (req.query.status === 'active') wfs = wfs.filter(w => w.active);
    if (req.query.status === 'inactive') wfs = wfs.filter(w => !w.active);
    if (req.query.archived === 'true') wfs = wfs.filter(w => w.archived);
    if (req.query.tag) wfs = wfs.filter(w => (w.tags ?? []).includes(req.query.tag));
    return paginate(wfs, req.query);
  });
  app.post('/api/v1/workflows', async (req: any, reply) => {
    const body = parse(workflowSchema, req.body);
    const definition: WorkflowDefinition = body.definition ?? { nodes: [{ id: 'manual-1', type: 'n-manual-trig', position: { x: 40, y: 40 }, data: { label: 'Manual Trigger', subtitle: 'One-click test run', iconKey: 'play', bg: '#F0E9FF', accent: '#8950F5', category: 'triggers' }, config: {} }], edges: [] };
    const errs = validateWorkflow(definition); if (errs.length) return reply.code(400).send({ error: { code: 'INVALID_WORKFLOW', message: errs.join(' '), details: errs } });
    const wf = { id: uid('wf'), workspaceId: DEMO_WORKSPACE_ID, name: body.name, description: body.description ?? '', iconKey: body.iconKey ?? 'sparkles', color: body.color ?? '#8950F5', bg: body.bg ?? '#F0E9FF', active: body.active ?? false, archived: false, lastRun: 'Never', executions: 0, successRate: 100, nodesCount: definition.nodes.length, tags: body.tags ?? ['Custom'], updatedAt: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }), folder: body.folder ?? 'General', definition, version: 1, createdAt: iso(), ...(body as any) };
    wf.definition = definition; wf.nodesCount = definition.nodes.length;
    await store.upsert('workflows', wf); await store.upsert('workflowVersions', { id: `${wf.id}-v1`, workflowId: wf.id, version: 1, definition, createdAt: iso(), note: 'Created' });
    await audit('workflow.create', { id: wf.id }); return ok(reply, wf, 201);
  });
  app.get('/api/v1/workflows/:id', async (req: any, reply) => { const w = await store.get('workflows', req.params.id); return w ?? reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Workflow not found' } }); });
  app.patch('/api/v1/workflows/:id', async (req: any, reply) => {
    const w = await store.get<any>('workflows', req.params.id); if (!w) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Workflow not found' } });
    const body = req.body ?? {};
    if (body.definition) { const errs = validateWorkflow(body.definition); if (errs.length) return reply.code(400).send({ error: { code: 'INVALID_WORKFLOW', message: errs.join(' '), details: errs } }); }
    Object.assign(w, body, { id: w.id, updatedAt: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) });
    if (body.definition) { w.nodesCount = body.definition.nodes.length; w.version = (w.version ?? 1) + 1; await store.upsert('workflowVersions', { id: `${w.id}-v${w.version}`, workflowId: w.id, version: w.version, definition: body.definition, createdAt: iso(), note: body.note ?? 'Saved from editor' }); }
    await store.upsert('workflows', w); await audit('workflow.update', { id: w.id }); return w;
  });
  app.delete('/api/v1/workflows/:id', async (req: any, reply) => { const gone = await store.remove('workflows', req.params.id); await audit('workflow.delete', { id: req.params.id }); return gone ? ok(reply, { ok: true }) : reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Workflow not found' } }); });
  app.post('/api/v1/workflows/:id/duplicate', async (req: any, reply) => {
    const w = await store.get<any>('workflows', req.params.id); if (!w) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Workflow not found' } });
    const copy = { ...structuredClone(w), id: uid('wf'), name: `${w.name} (Copy)`, active: false, executions: 0, lastRun: 'Never', version: 1, createdAt: iso() };
    await store.upsert('workflows', copy); return ok(reply, copy, 201);
  });
  app.get('/api/v1/workflows/:id/export', async (req: any, reply) => { const w = await store.get<any>('workflows', req.params.id); if (!w) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Workflow not found' } }); reply.header('content-disposition', `attachment; filename="${w.id}.json"`); return { name: w.name, description: w.description, definition: w.definition, exportedAt: iso(), format: 'flowpro-workflow@1' }; });
  app.post('/api/v1/workflows/import', async (req: any, reply) => {
    const body = req.body ?? {}; const def = body.definition ?? body;
    if (!def?.nodes) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: 'Import payload must contain a workflow definition with nodes[].' } });
    const wf = { id: uid('wf'), workspaceId: DEMO_WORKSPACE_ID, name: body.name ?? 'Imported Workflow', description: body.description ?? 'Imported via FlowPro import.', iconKey: 'sparkles', color: '#8950F5', bg: '#F0E9FF', active: false, archived: false, lastRun: 'Never', executions: 0, successRate: 100, nodesCount: def.nodes.length, tags: ['Imported'], updatedAt: 'Just now', folder: 'General', definition: def, version: 1, createdAt: iso() };
    const errs = validateWorkflow(def); if (errs.length) return reply.code(400).send({ error: { code: 'INVALID_WORKFLOW', message: errs.join(' '), details: errs } });
    await store.upsert('workflows', wf); return ok(reply, wf, 201);
  });
  app.get('/api/v1/workflows/:id/versions', async (req: any) => (await store.list<any>('workflowVersions')).filter(v => v.workflowId === req.params.id).sort((a, b) => b.version - a.version));
  app.post('/api/v1/workflows/:id/versions/:version/restore', async (req: any, reply) => {
    const vs = await store.list<any>('workflowVersions'); const v = vs.find(x => x.workflowId === req.params.id && String(x.version) === req.params.version);
    const w = await store.get<any>('workflows', req.params.id); if (!v || !w) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Version or workflow not found' } });
    w.definition = v.definition; w.nodesCount = v.definition.nodes.length; w.version = (w.version ?? 1) + 1; await store.upsert('workflows', w); return w;
  });
  app.post('/api/v1/workflows/:id/execute', async (req: any, reply) => {
    const w = await store.get<any>('workflows', req.params.id); if (!w) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Workflow not found' } });
    const input = req.body?.input ?? req.body ?? {};
    const ex = { id: uid('exec'), displayId: `#wf_${Date.now().toString().slice(-6)}`, workspaceId: DEMO_WORKSPACE_ID, workflowId: w.id, workflowName: w.name, status: 'pending', startedAt: new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }), startedAtIso: iso(), durationSec: 0, stepsCompleted: 0, totalSteps: w.definition?.nodes?.length ?? 0, errorsCount: 0, trigger: req.body?.trigger ?? 'Manual Trigger', logs: [], inputData: typeof input === 'object' ? input : { value: input }, outputData: {}, idempotencyKey: req.headers['idempotency-key'] ?? null };
    if (ex.idempotencyKey) { const dup = (await store.list<any>('executions')).find(x => x.idempotencyKey === ex.idempotencyKey && x.workflowId === w.id); if (dup) return ok(reply, dup, 200); }
    await store.upsert('executions', ex);
    await queue.enqueue({ id: uid('job'), type: 'execute-workflow', executionId: ex.id, status: 'pending', attempts: 0, maxAttempts: 3, createdAt: iso() });
    broadcast('execution', { id: ex.id, status: 'pending', workflowId: w.id });
    return ok(reply, ex, 202);
  });

  // ---- nodes
  app.get('/api/v1/nodes/categories', async () => NODE_CATEGORIES);
  app.get('/api/v1/nodes', async (req: any) => {
    let list = NODE_DEFINITIONS;
    const q = (req.query.q ?? '').toString().toLowerCase();
    if (q) list = list.filter(n => (n.name + n.description + n.subtitle).toLowerCase().includes(q));
    if (req.query.category) list = list.filter(n => n.category === req.query.category);
    return paginate(list, req.query);
  });
  app.get('/api/v1/nodes/:type', async (req: any, reply) => { const n = NODE_BY_TYPE.get(req.params.type); return n ?? reply.code(404).send({ error: { code: 'NOT_FOUND', message: `Node type ${req.params.type} not found` } }); });

  // ---- agents + tools
  const runTool = async (toolName: string, input: string) => {
    if (/calc/i.test(toolName)) { const m = input.match(/([\d.]+)\s*([+\-*/x×])\s*([\d.]+)/); if (!m) throw new Error('Calculator tool expects e.g. "12 * 8".'); const a = Number(m[1]), b = Number(m[3]); const r = m[2] === '+' ? a + b : m[2] === '-' ? a - b : ['*', 'x', '×'].includes(m[2]) ? a * b : a / b; return { tool: toolName, result: r, input }; }
    if (/http/i.test(toolName)) { const url = input.trim(); const u = await assertSafeOutboundUrl(url); const r = await fetch(u, { signal: AbortSignal.timeout(10000) }); const text = await r.text(); return { tool: toolName, status: r.status, body: text.slice(0, 2000) }; }
    return { tool: toolName, mode: config.demoMode ? 'demo' : 'unavailable', note: `${toolName} has no live adapter configured${config.demoMode ? ' — simulated in Demo Mode.' : '.'}`, input: input.slice(0, 200) };
  };
  app.get('/api/v1/agents', async (req: any) => paginate(await store.list('agents'), req.query));
  app.post('/api/v1/agents', async (req: any, reply) => {
    const body = parse(agentSchema, req.body);
    const ag = { id: uid('ag'), workspaceId: DEMO_WORKSPACE_ID, name: body.name, description: body.description ?? '', model: body.model ?? 'GPT-4o', systemPrompt: body.systemPrompt ?? `You are ${body.name}, a helpful FlowPro AI agent.`, temperature: 0.4, maxTokens: 2048, memoryType: 'buffer', memoryWindow: 10, outputFormat: 'text', personality: 'Helpful, clear, concise', tools: (body as any).tools ?? [{ id: 't-web', name: 'Web Search', iconKey: 'http', enabled: true }], knowledgeSources: [], variables: [{ key: 'workspace', value: 'Demo' }], connectedAgentIds: [], runs: 0, status: 'draft', updatedAt: 'Just now', createdAt: iso(), ...(body as any) };
    ag.id = ag.id; await store.upsert('agents', ag); await audit('agent.create', { id: ag.id }); return ok(reply, ag, 201);
  });
  app.get('/api/v1/agents/:id', async (req: any, reply) => { const a = await store.get('agents', req.params.id); return a ?? reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Agent not found' } }); });
  app.patch('/api/v1/agents/:id', async (req: any, reply) => { const a = await store.get<any>('agents', req.params.id); if (!a) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Agent not found' } }); Object.assign(a, req.body ?? {}, { id: a.id, updatedAt: 'Just now' }); await store.upsert('agents', a); return a; });
  app.delete('/api/v1/agents/:id', async (req: any, reply) => { const gone = await store.remove('agents', req.params.id); return gone ? ok(reply, { ok: true }) : reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Agent not found' } }); });
  app.post('/api/v1/agents/:id/test', async (req: any, reply) => {
    const a = await store.get<any>('agents', req.params.id); if (!a) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Agent not found' } });
    const prompt = String(req.body?.prompt ?? req.body?.message ?? 'Hello');
    // Route through the MCP orchestrator so approved-tool permissions are enforced.
    const { tools } = await agentToolDeps(a.id);
    const res = tools.length
      ? await orchestrateAgent({ agentId: a.id, agentName: a.name, model: a.model, systemPrompt: a.systemPrompt, prompt, temperature: a.temperature, maxTokens: a.maxTokens, maxToolCalls: req.body?.maxToolCalls ?? 8, deps: await agentDepsFor(a.id) })
      : await runAi({ prompt, system: a.systemPrompt, model: a.model, temperature: a.temperature, maxTokens: a.maxTokens, outputFormat: a.outputFormat }, a.name);
    a.runs = (a.runs ?? 0) + 1; await store.upsert('agents', a);
    const msg = { id: uid('msg'), agentId: a.id, workspaceId: DEMO_WORKSPACE_ID, role: 'assistant', content: res.text, provider: res.provider, model: res.model, mode: res.mode, usage: (res as any).usage, toolCalls: (res as any).toolCalls ?? [], at: iso() };
    await store.upsert('agentMessages', { id: uid('msg'), agentId: a.id, role: 'user', content: prompt, at: iso() });
    await store.upsert('agentMessages', msg);
    return { reply: res.text, text: res.text, provider: res.provider, model: res.model, mode: res.mode, usage: (res as any).usage, toolCalls: (res as any).toolCalls ?? [], approvedToolCount: tools.length, agentId: a.id };
  });
  app.post('/api/v1/agents/:id/execute', async (req: any, reply) => {
    const a = await store.get<any>('agents', req.params.id); if (!a) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Agent not found' } });
    const input = String(req.body?.input ?? req.body?.prompt ?? '');
    // Built-in demo tools only; MCP tools go through the permission-checked orchestrator.
    const toolResults = [];
    for (const t of (a.tools ?? []).filter((t: any) => t.enabled)) { try { toolResults.push(await runTool(t.name, input)); } catch (e: any) { toolResults.push({ tool: t.name, error: e.message }); } }
    const { tools } = await agentToolDeps(a.id);
    const res = tools.length
      ? await orchestrateAgent({ agentId: a.id, agentName: a.name, model: a.model, systemPrompt: a.systemPrompt, prompt: input, temperature: a.temperature, maxTokens: a.maxTokens, maxToolCalls: req.body?.maxToolCalls ?? 8, deps: await agentDepsFor(a.id) })
      : await runAi({ prompt: input, system: a.systemPrompt, model: a.model, temperature: a.temperature, maxTokens: a.maxTokens }, a.name);
    a.runs = (a.runs ?? 0) + 1; await store.upsert('agents', a);
    return { output: res.text, text: res.text, provider: res.provider, model: res.model, mode: res.mode, toolResults, mcpToolCalls: (res as any).toolCalls ?? [], agentId: a.id };
  });
  app.post('/api/v1/agents/:id/tools/run', async (req: any, reply) => { try { return await runTool(String(req.body?.tool ?? 'calculator'), String(req.body?.input ?? '')); } catch (e: any) { return reply.code(400).send({ error: { code: 'TOOL_ERROR', message: e.message } }); } });
  app.get('/api/v1/agents/:id/history', async (req: any) => (await store.list<any>('agentMessages')).filter(m => m.agentId === req.params.id));
  app.get('/api/v1/ai/providers', async () => AI_PROVIDERS);

  // ---- integrations & credentials
  const integrationLiveStatus = (i: any) => {
    if (i.id === 'int-http' || i.id === 'int-webhook') return { ...i, connected: true, status: 'connected', mode: 'live' };
    const env = i.credentialEnv; const hasEnv = env ? Boolean(process.env[env]) : false;
    if (i._demoConnected) return { ...stripInternal(i), connected: true, status: 'connected', mode: 'demo', accountLabel: i.accountLabel ?? 'Demo connection (no live credential)' };
    return { ...stripInternal(i), connected: hasEnv, status: hasEnv ? 'connected' : 'configuration-required', mode: hasEnv ? 'live' : 'configuration-required', accountLabel: hasEnv ? i.accountLabel ?? 'Configured via environment' : undefined };
  };
  const stripInternal = (i: any) => { const { _demoConnected, ...rest } = i ?? {}; return rest; };
  app.get('/api/v1/integrations', async () => (await store.list<any>('integrations')).map(integrationLiveStatus));
  app.get('/api/v1/integrations/connections', async () => (await store.list<any>('integrations')).map(i => ({ id: i.id, name: i.name, status: integrationLiveStatus(i).status, mode: integrationLiveStatus(i).mode })));
  app.get('/api/v1/integrations/:id', async (req: any, reply) => { const i = await store.get<any>('integrations', req.params.id); return i ? integrationLiveStatus(i) : reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Integration not found' } }); });
  app.post('/api/v1/integrations/:id/connect', async (req: any, reply) => {
    const i = await store.get<any>('integrations', req.params.id); if (!i) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Integration not found' } });
    const secret = req.body?.credential ?? req.body?.apiKey ?? req.body?.token;
    if (secret) {
      const cred = { id: uid('cred'), workspaceId: DEMO_WORKSPACE_ID, integrationId: i.id, name: i.name, kind: i.authType, encrypted: encryptSecret(String(secret)), masked: maskSecret(String(secret)), status: 'active', createdAt: iso() };
      await store.upsert('credentials', cred); await audit('integration.connect', { id: i.id });
      i._demoConnected = false; i.accountLabel = cred.masked; i.lastSynced = 'Just now'; await store.upsert('integrations', i);
      return { ...integrationLiveStatus(i), connected: true, status: 'connected', mode: 'live', note: 'Credential encrypted at rest (AES-256-GCM). Live API verification happens on first use / test.' };
    }
    if (i.id === 'int-http' || i.id === 'int-webhook') { i.connected = true; await store.upsert('integrations', i); return integrationLiveStatus(i); }
    if (config.demoMode) { i._demoConnected = true; i.accountLabel = 'Demo connection'; i.lastSynced = 'Just now'; await store.upsert('integrations', i); await audit('integration.connect.demo', { id: i.id }); return { ...integrationLiveStatus(i), note: 'Demo Mode connection only — no real credential was provided or verified.' }; }
    return reply.code(422).send({ error: { code: 'CONFIGURATION_REQUIRED', message: `${i.name} requires a credential. Connect with an API key/token or OAuth configuration.` } });
  });
  app.post('/api/v1/integrations/:id/disconnect', async (req: any, reply) => { const i = await store.get<any>('integrations', req.params.id); if (!i) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Integration not found' } }); i._demoConnected = false; i.accountLabel = undefined; i.lastSynced = undefined; await store.upsert('integrations', i); for (const c of (await store.list<any>('credentials')).filter(c => c.integrationId === i.id)) await store.remove('credentials', c.id); return integrationLiveStatus(i); });
  app.post('/api/v1/integrations/:id/test', async (req: any, reply) => {
    const i = await store.get<any>('integrations', req.params.id); if (!i) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Integration not found' } });
    const live = integrationLiveStatus(i);
    if (i.id === 'int-telegram' && process.env.TELEGRAM_BOT_TOKEN) { const r = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/getMe`); const d: any = await r.json().catch(() => ({})); return { ok: r.ok && d.ok, live: true, detail: d.result?.username ?? `HTTP ${r.status}` }; }
    if (i.id === 'int-slack' && process.env.SLACK_BOT_TOKEN) { const r = await fetch('https://slack.com/api/auth.test', { headers: { authorization: `Bearer ${process.env.SLACK_BOT_TOKEN}` } }); const d: any = await r.json().catch(() => ({})); return { ok: Boolean(d.ok), live: true, detail: d.error ?? d.team ?? 'authorized' }; }
    if (live.mode === 'demo') return { ok: true, live: false, mode: 'demo', detail: 'Demo Mode: no live credential configured — connection was NOT verified against the real service.' };
    if (live.connected) return { ok: true, live: false, mode: live.mode, detail: 'Credential present via environment; provider-specific live check runs on first use.' };
    return reply.code(422).send({ error: { code: 'CONFIGURATION_REQUIRED', message: `${i.name} is not configured. Provide a credential (${i.credentialEnv ?? 'see docs'}) or connect in Demo Mode.` } });
  });

  app.get('/api/v1/credentials', async () => (await store.list<any>('credentials')).map(publicCred));
  app.post('/api/v1/credentials', async (req: any, reply) => {
    const { name, kind, secret, integrationId } = req.body ?? {};
    if (!name || !secret) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: 'name and secret are required.' } });
    const cred = { id: uid('cred'), workspaceId: DEMO_WORKSPACE_ID, name, kind: kind ?? 'apikey', integrationId: integrationId ?? null, encrypted: encryptSecret(String(secret)), masked: maskSecret(String(secret)), status: 'active', createdAt: iso() };
    await store.upsert('credentials', cred); await audit('credential.create', { id: cred.id, name }); return ok(reply, publicCred(cred), 201);
  });
  app.delete('/api/v1/credentials/:id', async (req: any, reply) => { const gone = await store.remove('credentials', req.params.id); return gone ? ok(reply, { ok: true }) : reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Credential not found' } }); });

  // ---- API keys
  app.get('/api/v1/api-keys', async () => (await store.list<any>('apiKeys')).map(publicKey));
  app.post('/api/v1/api-keys', async (req: any, reply) => {
    const raw = `fp_${crypto.randomBytes(24).toString('hex')}`;
    const k = { id: uid('key'), workspaceId: DEMO_WORKSPACE_ID, name: req.body?.name ?? 'API Key', prefix: `${raw.slice(0, 8)}••••${raw.slice(-4)}`, scope: req.body?.scope ?? 'Workflows · Read/Write', status: 'active', createdAt: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }), lastUsed: 'Just now', keyHash: hashApiKey(raw) };
    await store.upsert('apiKeys', k); await audit('apikey.create', { id: k.id });
    return ok(reply, { ...publicKey(k), apiKey: raw, warning: 'Store this secret now — only its hash is kept by the server.' }, 201);
  });
  app.delete('/api/v1/api-keys/:id', async (req: any, reply) => { const gone = await store.remove('apiKeys', req.params.id); return gone ? ok(reply, { ok: true }) : reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'API key not found' } }); });

  // ---- webhooks (management + receiver)
  app.get('/api/v1/webhooks', async () => (await store.list<any>('webhooks')).map(w => ({ ...w, secretEncrypted: undefined, url: `${config.publicBaseUrl}/hooks/${w.token}` })));
  app.post('/api/v1/webhooks', async (req: any, reply) => {
    const token = crypto.randomBytes(12).toString('hex');
    const secret = req.body?.secret ? encryptSecret(String(req.body.secret)) : null;
    const wh = { id: uid('wh'), workspaceId: DEMO_WORKSPACE_ID, workflowId: req.body?.workflowId ?? null, name: req.body?.name ?? 'Webhook', token, path: `/hooks/${token}`, method: (req.body?.method ?? 'POST').toUpperCase(), active: true, secretEncrypted: secret, createdAt: iso() };
    await store.upsert('webhooks', wh); return ok(reply, { ...wh, secretEncrypted: undefined, url: `${config.publicBaseUrl}${wh.path}` }, 201);
  });
  app.get('/api/v1/webhooks/:id/events', async (req: any) => (await store.list<any>('webhookEvents')).filter(e => e.webhookId === req.params.id));
  app.patch('/api/v1/webhooks/:id', async (req: any, reply) => { const w = await store.get<any>('webhooks', req.params.id); if (!w) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Webhook not found' } }); if (typeof req.body?.active === 'boolean') w.active = req.body.active; if (req.body?.name) w.name = req.body.name; await store.upsert('webhooks', w); return { ...w, secretEncrypted: undefined }; });
  app.delete('/api/v1/webhooks/:id', async (req: any, reply) => { const gone = await store.remove('webhooks', req.params.id); return gone ? ok(reply, { ok: true }) : reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Webhook not found' } }); });

  const receiveWebhook = async (token: string, req: any, reply: any) => {
    const whs = await store.list<any>('webhooks'); const wh = whs.find(w => w.token === token);
    if (!wh || !wh.active) return reply.code(404).send({ error: { code: 'WEBHOOK_NOT_FOUND', message: 'Webhook not found or inactive.' } });
    if (!['POST', 'GET', 'PUT'].includes(req.method) || (wh.method && req.method !== wh.method && req.method !== 'GET')) { /* method mismatch tolerated for GET health checks */ }
    const rawBody = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
    if (wh.secretEncrypted) {
      const secret = decryptSecret(wh.secretEncrypted);
      const sig = String(req.headers['x-flowpro-signature'] ?? req.headers['x-hub-signature-256'] ?? '').replace(/^sha256=/, '');
      if (!sig || !timingSafeEqualStr(sig, signHmac(secret, rawBody))) return reply.code(401).send({ error: { code: 'BAD_SIGNATURE', message: 'Webhook signature verification failed.' } });
    }
    const dedupeKey = String(req.headers['idempotency-key'] ?? req.headers['x-event-id'] ?? '');
    if (dedupeKey) { const dup = (await store.list<any>('webhookEvents')).find(e => e.dedupeKey === dedupeKey && e.webhookId === wh.id); if (dup) return ok(reply, { ok: true, deduplicated: true, eventId: dup.id }); }
    const ev = { id: uid('evt'), webhookId: wh.id, workflowId: wh.workflowId, dedupeKey: dedupeKey || null, payload: req.body ?? {}, query: req.query, receivedAt: iso(), status: 'received' };
    await store.upsert('webhookEvents', ev);
    let executionId: string | null = null;
    if (wh.workflowId) {
      const wf = await store.get<any>('workflows', wh.workflowId);
      if (wf) {
        const ex = { id: uid('exec'), displayId: `#wf_${Date.now().toString().slice(-6)}`, workspaceId: DEMO_WORKSPACE_ID, workflowId: wf.id, workflowName: wf.name, status: 'pending', startedAt: new Date().toLocaleString(), startedAtIso: iso(), durationSec: 0, stepsCompleted: 0, totalSteps: wf.definition?.nodes?.length ?? 0, errorsCount: 0, trigger: 'Webhook', logs: [], inputData: { ...(typeof req.body === 'object' ? req.body : { body: req.body }), _query: req.query }, outputData: {} };
        await store.upsert('executions', ex); executionId = ex.id;
        await queue.enqueue({ id: uid('job'), type: 'execute-workflow', executionId: ex.id, status: 'pending', attempts: 0, maxAttempts: 3, createdAt: iso() });
      }
    }
    broadcast('webhook', { webhookId: wh.id, eventId: ev.id, executionId });
    return ok(reply, { ok: true, eventId: ev.id, executionId, accepted: true }, 202);
  };
  app.post('/hooks/:token', async (req: any, reply) => receiveWebhook(req.params.token, req, reply));
  app.get('/hooks/:token', async (req: any, reply) => receiveWebhook(req.params.token, req, reply));
  app.put('/hooks/:token', async (req: any, reply) => receiveWebhook(req.params.token, req, reply));
  app.post('/api/v1/webhooks/:id/events', async (req: any, reply) => { const wh = await store.get<any>('webhooks', req.params.id); if (!wh) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Webhook not found' } }); return receiveWebhook(wh.token, req, reply); });

  // ---- executions
  app.get('/api/v1/executions', async (req: any) => {
    let exs = await store.list<any>('executions');
    if (req.query.workflowId) exs = exs.filter(e => e.workflowId === req.query.workflowId);
    if (req.query.status) exs = exs.filter(e => e.status === req.query.status);
    return paginate(exs, req.query);
  });
  app.get('/api/v1/executions/:id', async (req: any, reply) => { const e = await store.get('executions', req.params.id); return e ?? reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Execution not found' } }); });
  app.get('/api/v1/executions/:id/logs', async (req: any, reply) => { const e = await store.get<any>('executions', req.params.id); return e ? { executionId: e.id, status: e.status, logs: e.logs ?? [], nodeOutputs: e.nodeOutputs ?? {} } : reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Execution not found' } }); });
  app.post('/api/v1/executions/:id/retry', async (req: any, reply) => {
    const old = await store.get<any>('executions', req.params.id); if (!old) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Execution not found' } });
    const wf = await store.get<any>('workflows', old.workflowId); if (!wf) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Workflow not found' } });
    const ex = { ...structuredClone(old), id: uid('exec'), displayId: `#wf_${Date.now().toString().slice(-6)}`, status: 'pending', startedAtIso: iso(), logs: [], outputData: {}, errorMessage: undefined, retryOf: old.id, _cancelRequested: false };
    delete ex._cancelRequested;
    await store.upsert('executions', ex);
    await queue.enqueue({ id: uid('job'), type: 'execute-workflow', executionId: ex.id, status: 'pending', attempts: 0, maxAttempts: 3, createdAt: iso() });
    return ok(reply, ex, 202);
  });
  app.post('/api/v1/executions/:id/cancel', async (req: any, reply) => {
    const ex = await store.get<any>('executions', req.params.id); if (!ex) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Execution not found' } });
    ex._cancelRequested = true;
    if (['pending', 'running', 'waiting'].includes(ex.status)) { ex.status = 'failed'; ex.errorMessage = 'Cancelled by user.'; }
    await store.upsert('executions', ex); broadcast('execution', { id: ex.id, status: ex.status });
    return ex;
  });
  app.post('/api/v1/executions/:id/resume', async (req: any, reply) => {
    const ex = await store.get<any>('executions', req.params.id); if (!ex) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Execution not found' } });
    if (ex.status !== 'waiting') return reply.code(409).send({ error: { code: 'NOT_WAITING', message: 'Execution is not waiting.' } });
    const wf = await store.get<any>('workflows', ex.workflowId);
    if (wf) { const res = await runWorkflow(wf.definition, { input: ex.inputData ?? {} }); Object.assign(ex, { status: res.status, logs: [...(ex.logs ?? []), ...res.logs], outputData: res.outputData, nodeOutputs: res.nodeOutputs, stepsCompleted: res.stepsCompleted, totalSteps: res.totalSteps, errorMessage: res.errorMessage }); await store.upsert('executions', ex); }
    return ex;
  });

  // ---- schedules
  app.get('/api/v1/schedules', async () => store.list('schedules'));
  app.post('/api/v1/schedules', async (req: any, reply) => {
    const cron = presetToCron(String(req.body?.cron ?? req.body?.interval ?? '0 * * * *'));
    const timezone = String(req.body?.timezone ?? 'Asia/Dhaka');
    const s = { id: uid('sched'), workspaceId: DEMO_WORKSPACE_ID, workflowId: req.body?.workflowId ?? null, cron, timezone, active: req.body?.active ?? true, nextRunAt: nextCronRun(cron, new Date(), timezone)?.toISOString() ?? null, lastRunAt: null, createdAt: iso() };
    await store.upsert('schedules', s); return ok(reply, { ...s, nextRunPreview: s.nextRunAt }, 201);
  });
  app.patch('/api/v1/schedules/:id', async (req: any, reply) => { const s = await store.get<any>('schedules', req.params.id); if (!s) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Schedule not found' } }); Object.assign(s, req.body); if (s.cron) s.nextRunAt = nextCronRun(presetToCron(s.cron), new Date(), s.timezone ?? 'Asia/Dhaka')?.toISOString() ?? null; await store.upsert('schedules', s); return s; });
  app.delete('/api/v1/schedules/:id', async (req: any, reply) => { const gone = await store.remove('schedules', req.params.id); return gone ? ok(reply, { ok: true }) : reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Schedule not found' } }); });

  // ---- templates
  app.get('/api/v1/templates/categories', async () => ['ai', 'business', 'productivity', 'marketing', 'sales', 'ecommerce', 'support', 'developer']);
  app.get('/api/v1/templates', async (req: any) => {
    let t = await store.list<any>('templates');
    const q = (req.query.q ?? '').toString().toLowerCase();
    if (q) t = t.filter(x => (x.name + x.description + x.category).toLowerCase().includes(q));
    if (req.query.category && req.query.category !== 'all') t = t.filter(x => req.query.category === 'favorites' ? x.favorite : req.query.category === 'mine' ? x.mine : req.query.category === 'recent' ? x.recent : x.category === req.query.category);
    return paginate(t, req.query);
  });
  app.get('/api/v1/templates/:id', async (req: any, reply) => { const t = await store.get('templates', req.params.id); return t ?? reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Template not found' } }); });
  app.post('/api/v1/templates/:id/favorite', async (req: any, reply) => { const t = await store.get<any>('templates', req.params.id); if (!t) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Template not found' } }); t.favorite = !t.favorite; await store.upsert('templates', t); return t; });
  app.post('/api/v1/templates/:id/import', async (req: any, reply) => {
    const t = await store.get<any>('templates', req.params.id); if (!t) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Template not found' } });
    const definition: WorkflowDefinition = t.definition ?? { nodes: [{ id: 'manual-1', type: 'n-manual-trig', data: { label: 'Manual Trigger', iconKey: 'play', bg: '#F0E9FF', accent: '#8950F5', category: 'triggers' }, config: {} }], edges: [] };
    const wf = { id: uid('wf'), workspaceId: DEMO_WORKSPACE_ID, name: req.body?.name ?? t.name, description: `Created from template "${t.name}". ${t.description}`, iconKey: t.iconKey, color: t.color, bg: t.bg, active: false, archived: false, lastRun: 'Never', executions: 0, successRate: 100, nodesCount: definition.nodes.length, tags: ['Template', t.category], updatedAt: 'Just now', folder: 'General', definition, version: 1, createdAt: iso(), fromTemplateId: t.id };
    t.uses = (t.uses ?? 0) + 1; await store.upsert('templates', t); await store.upsert('workflows', wf);
    return ok(reply, wf, 201);
  });
  app.post('/api/v1/templates', async (req: any, reply) => {
    const t = { id: uid('tpl'), workspaceId: DEMO_WORKSPACE_ID, name: req.body?.name ?? 'My Template', description: req.body?.description ?? '', category: req.body?.category ?? 'productivity', iconKey: 'sparkles', color: '#8950F5', bg: '#F0E9FF', uses: 0, rating: 5, steps: [], features: [], mine: true, definition: req.body?.definition ?? null, ...(req.body ?? {}) };
    t.id = t.id; await store.upsert('templates', t); return ok(reply, t, 201);
  });

  // ---- notifications
  app.get('/api/v1/notifications', async () => store.list('notifications'));
  app.post('/api/v1/notifications/read-all', async () => { const ns = await store.list<any>('notifications'); for (const n of ns) { n.read = true; await store.upsert('notifications', n); } return { ok: true }; });

  // ---- billing (demo only)
  app.get('/api/v1/billing/plans', async () => [
    { id: 'free', name: 'Free', priceMonthly: 0, features: ['10,000 preview runs', 'Demo Workspace'] },
    { id: 'starter', name: 'Starter', priceMonthly: 9.99, features: ['Priority workers', 'More executions'] },
    { id: 'pro', name: 'Pro', priceMonthly: 24.99, features: ['Advanced AI tools', 'Multiple workspaces (future)'] },
    { id: 'team', name: 'Team', priceMonthly: 49.99, features: ['Team seats (future)', 'SSO (future)'] },
  ]);
  app.post('/api/v1/billing/subscribe', async (req: any, reply) => {
    if (!config.demoMode) return reply.code(501).send({ error: { code: 'BILLING_DISABLED', message: 'Real billing is disabled. Demo plan preview only.' } });
    await audit('billing.demo-plan', { plan: req.body?.plan }); return { ok: true, mode: 'demo', plan: req.body?.plan ?? 'Free', message: 'Demo Workspace plan preview updated. No payment was processed.' };
  });

  // ================= MCP Server Management (Tasks 1 & 2) =================
  const oauthManager = new OAuthManager((provider) => {
    const p = OAUTH_PROVIDERS[provider as OAuthProviderId];
    return { clientId: process.env[p.clientIdEnv], clientSecret: process.env[p.clientSecretEnv] };
  });
  const mcpManager = new McpManager(async (connId) => {
    const c = await store.get<any>('oauthConnections', connId);
    return c ? oauthManager.decryptAccessToken(c) : null;
  });
  const getMcpServer = async (id: string) => store.get<any>('mcpServers', id);
  const persistDiscovered = async (server: any, discovered: { tools: McpToolRecord[]; resources: any[]; prompts: any[] }) => {
    const existing = await store.list<any>('mcpTools');
    for (const t of discovered.tools) {
      const prev = existing.find(x => x.id === t.id);
      await store.upsert('mcpTools', { ...t, enabled: prev?.enabled ?? true, requiresApproval: prev?.requiresApproval ?? false });
    }
    server.capabilities = { tools: discovered.tools.length > 0, resources: discovered.resources.length > 0, prompts: discovered.prompts.length > 0 };
    server.status = 'connected'; server.lastConnectedAt = iso(); server.lastError = undefined; server.updatedAt = iso();
    await store.upsert('mcpServers', server);
  };

  app.get('/api/v1/mcp/servers', async () => (await store.list<any>('mcpServers')).map(publicMcpServer));
  app.post('/api/v1/mcp/servers', async (req: any, reply) => {
    const body = req.body ?? {};
    const errs = validateMcpServerConfig(body);
    if (errs.length) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: errs.join(' '), details: errs } });
    const server: McpServerRecord = {
      id: uid('mcp'), workspaceId: DEMO_WORKSPACE_ID, name: body.name, description: body.description,
      transport: body.transport ?? 'streamable-http', url: body.url, command: body.command, args: body.args,
      auth: sanitizeMcpAuth(body.auth) as any, status: 'disconnected', createdAt: iso(), updatedAt: iso(),
    };
    if (body.auth && body.auth.type !== 'none') server.authEncrypted = encryptMcpAuth(body.auth);
    await store.upsert('mcpServers', server); await audit('mcp.server.create', { id: server.id });
    return ok(reply, publicMcpServer(server), 201);
  });
  app.get('/api/v1/mcp/servers/:id', async (req: any, reply) => { const s = await getMcpServer(req.params.id); return s ? publicMcpServer(s) : reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'MCP server not found' } }); });
  app.patch('/api/v1/mcp/servers/:id', async (req: any, reply) => {
    const s = await getMcpServer(req.params.id); if (!s) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'MCP server not found' } });
    const body = req.body ?? {};
    const errs = validateMcpServerConfig({ ...s, ...body });
    if (errs.length) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: errs.join(' '), details: errs } });
    Object.assign(s, body, { id: s.id, updatedAt: iso() });
    if (body.auth) { if (body.auth.type === 'none') delete s.authEncrypted; else s.authEncrypted = encryptMcpAuth(body.auth); s.auth = sanitizeMcpAuth(body.auth) as any; }
    await store.upsert('mcpServers', s); await audit('mcp.server.update', { id: s.id });
    return publicMcpServer(s);
  });
  app.delete('/api/v1/mcp/servers/:id', async (req: any, reply) => {
    await mcpManager.disconnect(req.params.id);
    const gone = await store.remove('mcpServers', req.params.id);
    for (const t of (await store.list<any>('mcpTools')).filter((t: any) => t.serverId === req.params.id)) await store.remove('mcpTools', t.id);
    return gone ? ok(reply, { ok: true }) : reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'MCP server not found' } });
  });
  app.post('/api/v1/mcp/servers/:id/connect', async (req: any, reply) => {
    const s = await getMcpServer(req.params.id); if (!s) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'MCP server not found' } });
    s.status = 'connecting'; await store.upsert('mcpServers', s);
    try {
      const discovered = await mcpManager.discover(s);
      await persistDiscovered(s, discovered);
      await audit('mcp.server.connect', { id: s.id, tools: discovered.tools.length });
      return { ...publicMcpServer(s), tools: discovered.tools.length, resources: discovered.resources.length, prompts: discovered.prompts.length };
    } catch (e: any) {
      s.status = 'error'; s.lastError = e.message; s.updatedAt = iso(); await store.upsert('mcpServers', s);
      return reply.code(502).send({ error: { code: 'MCP_CONNECT_FAILED', message: `Could not connect to ${s.name}: ${e.message}` } });
    }
  });
  app.post('/api/v1/mcp/servers/:id/disconnect', async (req: any, reply) => {
    const s = await getMcpServer(req.params.id); if (!s) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'MCP server not found' } });
    await mcpManager.disconnect(s.id); s.status = 'disconnected'; s.updatedAt = iso(); await store.upsert('mcpServers', s);
    return publicMcpServer(s);
  });
  app.post('/api/v1/mcp/servers/:id/reconnect', async (req: any, reply) => {
    const s = await getMcpServer(req.params.id); if (!s) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'MCP server not found' } });
    await mcpManager.disconnect(s.id);
    try { const discovered = await mcpManager.discover(s); await persistDiscovered(s, discovered); return { ...publicMcpServer(s), tools: discovered.tools.length }; }
    catch (e: any) { s.status = 'error'; s.lastError = e.message; await store.upsert('mcpServers', s); return reply.code(502).send({ error: { code: 'MCP_CONNECT_FAILED', message: e.message } }); }
  });
  app.post('/api/v1/mcp/servers/:id/test', async (req: any, reply) => {
    const s = await getMcpServer(req.params.id); if (!s) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'MCP server not found' } });
    try { const d = await mcpManager.discover(s); await persistDiscovered(s, d); return { ok: true, live: true, tools: d.tools.length, resources: d.resources.length, prompts: d.prompts.length }; }
    catch (e: any) { return { ok: false, live: false, error: e.message }; }
  });
  app.get('/api/v1/mcp/servers/:id/tools', async (req: any) => (await store.list<any>('mcpTools')).filter((t: any) => t.serverId === req.params.id));
  app.get('/api/v1/mcp/servers/:id/resources', async (req: any, reply) => {
    const s = await getMcpServer(req.params.id); if (!s) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'MCP server not found' } });
    try { const d = await mcpManager.discover(s); return d.resources; } catch (e: any) { return reply.code(502).send({ error: { code: 'MCP_ERROR', message: e.message } }); }
  });
  app.get('/api/v1/mcp/servers/:id/prompts', async (req: any, reply) => {
    const s = await getMcpServer(req.params.id); if (!s) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'MCP server not found' } });
    try { const d = await mcpManager.discover(s); return d.prompts; } catch (e: any) { return reply.code(502).send({ error: { code: 'MCP_ERROR', message: e.message } }); }
  });
  app.patch('/api/v1/mcp/tools/:toolId', async (req: any, reply) => {
    const t = await store.get<any>('mcpTools', req.params.toolId); if (!t) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'MCP tool not found' } });
    if (typeof req.body?.enabled === 'boolean') t.enabled = req.body.enabled;
    if (typeof req.body?.requiresApproval === 'boolean') t.requiresApproval = req.body.requiresApproval;
    await store.upsert('mcpTools', t); return t;
  });
  app.post('/api/v1/mcp/servers/:id/tools/:toolName/call', async (req: any, reply) => {
    const s = await getMcpServer(req.params.id); if (!s) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'MCP server not found' } });
    const tool = (await store.list<any>('mcpTools')).find((t: any) => t.serverId === s.id && t.name === req.params.toolName);
    if (!tool) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: `Tool ${req.params.toolName} not discovered on this server.` } });
    if (!tool.enabled) return reply.code(403).send({ error: { code: 'TOOL_DISABLED', message: `Tool ${tool.name} is disabled.` } });
    const args = req.body?.arguments ?? req.body ?? {};
    const argErrs = validateToolArgs(tool.inputSchema, args);
    if (argErrs.length) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: argErrs.join(' '), details: argErrs } });
    const started = Date.now();
    try {
      const result = await mcpManager.callTool(s, tool.name, args, tool.inputSchema);
      await store.upsert('mcpToolExecutions', { id: uid('mcp-exec'), workspaceId: DEMO_WORKSPACE_ID, serverId: s.id, toolName: tool.name, agentId: req.body?.agentId ?? null, status: 'success', durationMs: Date.now() - started, result: JSON.stringify(result).slice(0, 4000), at: iso() });
      return { ok: true, live: true, result };
    } catch (e: any) {
      await store.upsert('mcpToolExecutions', { id: uid('mcp-exec'), workspaceId: DEMO_WORKSPACE_ID, serverId: s.id, toolName: tool.name, agentId: req.body?.agentId ?? null, status: 'error', durationMs: Date.now() - started, error: e.message, at: iso() });
      return reply.code(502).send({ error: { code: 'MCP_TOOL_ERROR', message: e.message } });
    }
  });
  app.get('/api/v1/mcp/tool-executions', async (req: any) => {
    let list = await store.list<any>('mcpToolExecutions');
    if (req.query.serverId) list = list.filter(e => e.serverId === req.query.serverId);
    if (req.query.agentId) list = list.filter(e => e.agentId === req.query.agentId);
    return paginate(list, req.query);
  });

  // ================= OAuth (Task 5) =================
  app.get('/api/v1/oauth/providers', async () => Object.values(OAUTH_PROVIDERS).map(p => ({ id: p.id, name: p.name, pkce: p.pkce, requiresShop: p.requiresShop, scopes: p.scopes, defaultScopes: p.defaultScopes, configured: Boolean(process.env[p.clientIdEnv] && process.env[p.clientSecretEnv]) })));
  app.post('/api/v1/oauth/authorize', async (req: any, reply) => {
    const provider = req.body?.provider as OAuthProviderId;
    if (!OAUTH_PROVIDERS[provider]) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: `Unknown provider: ${provider}` } });
    const redirectUri = req.body?.redirectUri ?? defaultRedirectUri();
    try {
      const { url, state } = oauthManager.buildAuthorizationUrl(provider, { redirectUri, scopeKeys: req.body?.scopes, shop: req.body?.shop });
      await store.upsert('oauthStates', state);
      return { url, state: state.state, provider, redirectUri, expiresAt: state.expiresAt };
    } catch (e: any) { return reply.code(422).send({ error: { code: 'CONFIGURATION_REQUIRED', message: e.message } }); }
  });
  // OAuth callback: secure exception to global auth, but validates state + exact redirect.
  app.get('/api/v1/oauth/callback', async (req: any, reply) => {
    const states = await store.list<any>('oauthStates');
    const rec = states.find((s: any) => s.state === req.query.state);
    if (!rec) return reply.code(400).send({ error: { code: 'INVALID_STATE', message: 'Unknown or missing OAuth state.' } });
    const redirectUri = rec.redirectUri;
    try {
      oauthManager.validateCallback(rec, req.query, redirectUri);
      rec.consumedAt = iso(); await store.upsert('oauthStates', rec);
      const tokens = await oauthManager.exchangeCode(rec, req.query.code);
      const conn: OAuthConnection = {
        id: uid('oauth'), workspaceId: DEMO_WORKSPACE_ID, provider: rec.provider, status: 'connected',
        scopes: rec.scopes, shop: rec.shop, createdAt: iso(), updatedAt: iso(),
      };
      oauthManager.encryptTokens(conn, tokens.accessToken, tokens.refreshToken, tokens.expiresIn);
      const test = await oauthManager.testConnection(rec.provider, tokens.accessToken, rec.shop).catch(() => ({ ok: true, detail: 'connected' }));
      conn.accountLabel = test.detail;
      await store.upsert('oauthConnections', conn);
      await audit('oauth.connect', { provider: rec.provider, id: conn.id });
      return { ok: true, connection: publicOAuthConnection(conn), message: `${(OAUTH_PROVIDERS as any)[rec.provider]?.name ?? 'Provider'} connected. Tokens are encrypted and never exposed to the browser.` };
    } catch (e: any) {
      return reply.code(400).send({ error: { code: 'OAUTH_CALLBACK_ERROR', message: e.message } });
    }
  });
  app.get('/api/v1/oauth/connections', async () => (await store.list<any>('oauthConnections')).map(publicOAuthConnection));
  app.get('/api/v1/oauth/connections/:id', async (req: any, reply) => { const c = await store.get<any>('oauthConnections', req.params.id); return c ? publicOAuthConnection(c) : reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'OAuth connection not found' } }); });
  app.post('/api/v1/oauth/connections/:id/refresh', async (req: any, reply) => {
    const c = await store.get<any>('oauthConnections', req.params.id); if (!c) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'OAuth connection not found' } });
    const rt = oauthManager.decryptRefreshToken(c);
    if (!rt) return reply.code(422).send({ error: { code: 'NO_REFRESH_TOKEN', message: 'This connection has no refresh token. Reauthorization is required.' } });
    try {
      const t = await oauthManager.refreshAccessToken(c.provider, rt, c.shop);
      oauthManager.encryptTokens(c, t.accessToken, t.refreshToken ?? rt, t.expiresIn);
      c.status = 'connected'; await store.upsert('oauthConnections', c);
      return publicOAuthConnection(c);
    } catch (e: any) { c.status = 'expired'; await store.upsert('oauthConnections', c); return reply.code(502).send({ error: { code: 'OAUTH_REFRESH_FAILED', message: e.message } }); }
  });
  app.post('/api/v1/oauth/connections/:id/revoke', async (req: any, reply) => {
    const c = await store.get<any>('oauthConnections', req.params.id); if (!c) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'OAuth connection not found' } });
    const at = oauthManager.decryptAccessToken(c);
    try { if (at) await oauthManager.revoke(c.provider, at, c.shop); } catch {}
    c.status = 'revoked'; c.accessTokenEncrypted = undefined; c.refreshTokenEncrypted = undefined; c.updatedAt = iso();
    await store.upsert('oauthConnections', c); await audit('oauth.revoke', { id: c.id });
    return publicOAuthConnection(c);
  });
  app.post('/api/v1/oauth/connections/:id/test', async (req: any, reply) => {
    const c = await store.get<any>('oauthConnections', req.params.id); if (!c) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'OAuth connection not found' } });
    const at = oauthManager.decryptAccessToken(c);
    if (!at) return { ok: false, error: 'No access token.' };
    return oauthManager.testConnection(c.provider, at, c.shop);
  });
  app.delete('/api/v1/oauth/connections/:id', async (req: any, reply) => { const gone = await store.remove('oauthConnections', req.params.id); return gone ? ok(reply, { ok: true }) : reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'OAuth connection not found' } }); });

  // ================= Connectors (Task 6) =================
  app.get('/api/v1/connectors', async () => connectorCatalog());
  app.get('/api/v1/connectors/:id', async (req: any, reply) => { const c = CONNECTOR_BY_ID.get(req.params.id); return c ?? reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Connector not found' } }); });
  const connectorCredential = async (def: any): Promise<string | null> => {
    // OAuth token first, then env, then stored credential.
    if (def.oauthProvider) {
      const conns = await store.list<any>('oauthConnections');
      const c = conns.find(x => x.provider === def.oauthProvider && x.status === 'connected');
      if (c) {
        let tok = oauthManager.decryptAccessToken(c);
        if (tok && c.expiresAt && Date.parse(c.expiresAt) < Date.now()) {
          const rt = oauthManager.decryptRefreshToken(c);
          if (rt) { try { const t = await oauthManager.refreshAccessToken(c.provider, rt, c.shop); oauthManager.encryptTokens(c, t.accessToken, t.refreshToken ?? rt, t.expiresIn); await store.upsert('oauthConnections', c); tok = t.accessToken; } catch {} }
        }
        if (tok) return tok;
      }
    }
    const creds = await store.list<any>('credentials');
    const stored = creds.find(x => x.integrationId === def.id || x.name === def.name);
    return resolveConnectorCredential(def, { oauthToken: null, storedCredential: stored ? decryptSecret(stored.encrypted) : null });
  };
  app.post('/api/v1/connectors/:id/actions/:actionId/call', async (req: any, reply) => {
    const def = CONNECTOR_BY_ID.get(req.params.id);
    if (!def) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Connector not found' } });
    const credential = await connectorCredential(def);
    const res = await callConnector(def.id, req.params.actionId, req.body?.input ?? req.body ?? {}, { credential, demoMode: config.demoMode });
    if (res.status === 'configuration-required') return reply.code(422).send({ error: { code: 'CONFIGURATION_REQUIRED', message: res.error } });
    if (res.status === 'unavailable') return reply.code(501).send({ error: { code: 'UNAVAILABLE', message: res.error } });
    if (res.status === 'error') return reply.code(502).send({ error: { code: 'CONNECTOR_ERROR', message: res.error, retryable: res.retryable, rateLimited: res.rateLimited } });
    return res;
  });
  app.post('/api/v1/connectors/:id/test', async (req: any, reply) => {
    const def = CONNECTOR_BY_ID.get(req.params.id);
    if (!def) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Connector not found' } });
    const credential = await connectorCredential(def);
    const res = await testConnector(def.id, credential);
    if (res.status === 'configuration-required') return reply.code(422).send({ error: { code: 'CONFIGURATION_REQUIRED', message: res.error } });
    return res;
  });

  // ================= Custom API Builder (Task 8) =================
  app.get('/api/v1/custom-apis', async () => (await store.list<any>('customApis')).map(publicCustomApi));
  app.post('/api/v1/custom-apis', async (req: any, reply) => {
    const body = req.body ?? {};
    const errs = validateCustomApi(body);
    if (errs.length) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: errs.join(' '), details: errs } });
    let def: CustomApiDef = {
      id: uid('capi'), workspaceId: DEMO_WORKSPACE_ID, name: body.name, description: body.description,
      baseUrl: body.baseUrl, endpoint: body.endpoint ?? '', method: (body.method ?? 'GET').toUpperCase(),
      headers: body.headers ?? {}, queryParams: body.queryParams ?? {}, bodyType: body.bodyType ?? 'json', body: body.body,
      authType: body.authType ?? 'none', authKeyName: body.authKeyName, timeoutMs: body.timeoutMs ?? 15000,
      retryCount: body.retryCount ?? 0, responseMapping: body.responseMapping, createdAt: iso(), updatedAt: iso(),
    };
    if (body.authSecret) def = encryptCustomApiAuth(def, String(body.authSecret));
    await store.upsert('customApis', def); await audit('customapi.create', { id: def.id });
    return ok(reply, publicCustomApi(def), 201);
  });
  app.get('/api/v1/custom-apis/:id', async (req: any, reply) => { const d = await store.get<any>('customApis', req.params.id); return d ? publicCustomApi(d) : reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Custom API not found' } }); });
  app.patch('/api/v1/custom-apis/:id', async (req: any, reply) => {
    const d = await store.get<any>('customApis', req.params.id); if (!d) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Custom API not found' } });
    const body = req.body ?? {};
    const errs = validateCustomApi({ ...d, ...body });
    if (errs.length) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: errs.join(' '), details: errs } });
    Object.assign(d, body, { id: d.id, updatedAt: iso() });
    if (body.authSecret) { const withAuth = encryptCustomApiAuth(d, String(body.authSecret)); d.authEncrypted = withAuth.authEncrypted; }
    delete d.authSecret;
    await store.upsert('customApis', d); return publicCustomApi(d);
  });
  app.delete('/api/v1/custom-apis/:id', async (req: any, reply) => { const gone = await store.remove('customApis', req.params.id); return gone ? ok(reply, { ok: true }) : reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Custom API not found' } }); });
  app.post('/api/v1/custom-apis/:id/test', async (req: any, reply) => {
    const d = await store.get<any>('customApis', req.params.id); if (!d) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Custom API not found' } });
    const res = await callCustomApi(d, req.body?.input ?? {});
    if (res.status === 'error') return reply.code(502).send({ error: { code: 'CUSTOM_API_ERROR', message: res.error, retryable: res.retryable } });
    return res;
  });
  app.post('/api/v1/custom-apis/:id/call', async (req: any, reply) => {
    const d = await store.get<any>('customApis', req.params.id); if (!d) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Custom API not found' } });
    const res = await callCustomApi(d, req.body?.input ?? req.body ?? {});
    if (res.status === 'error') return reply.code(502).send({ error: { code: 'CUSTOM_API_ERROR', message: res.error, retryable: res.retryable } });
    return res;
  });

  // ================= Vector Knowledge (Task 9) =================
  app.get('/api/v1/knowledge/backend', async () => detectVectorBackend());
  app.get('/api/v1/knowledge/documents', async (req: any) => {
    let docs = await store.list<any>('vectorDocuments');
    if (req.query.agentId) docs = docs.filter(d => d.agentId === req.query.agentId);
    return paginate(docs, req.query);
  });
  app.post('/api/v1/knowledge/documents', async (req: any, reply) => {
    // Accepts JSON { name, mimeType, content (base64 or text), agentId, metadata }
    const body = req.body ?? {};
    const name = String(body.name ?? 'document');
    const mimeType = String(body.mimeType ?? 'text/plain');
    if (!isSupportedUpload(mimeType, name)) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: `Unsupported file type: ${mimeType}. Supported: PDF, TXT, Markdown, CSV, JSON.` } });
    let buffer: Buffer;
    if (body.contentBase64) buffer = Buffer.from(String(body.contentBase64), 'base64');
    else if (typeof body.content === 'string') buffer = Buffer.from(body.content, 'utf8');
    else return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: 'Provide content (text) or contentBase64.' } });
    if (buffer.length > 5_000_000) return reply.code(413).send({ error: { code: 'TOO_LARGE', message: 'Document exceeds 5MB limit.' } });
    let text: string;
    try { text = extractText(buffer, mimeType, name); } catch (e: any) { return reply.code(422).send({ error: { code: 'EXTRACTION_FAILED', message: e.message } }); }
    const hash = contentHash(text);
    const existing = await store.list<any>('vectorDocuments');
    const dup = existing.find(d => d.contentHash === hash && d.status === 'indexed');
    if (dup) return reply.code(409).send({ error: { code: 'DUPLICATE', message: `This document is already indexed as "${dup.name}".`, documentId: dup.id } });
    const doc: VectorDocument = { id: uid('doc'), workspaceId: DEMO_WORKSPACE_ID, name, mimeType, status: 'indexing', chunkCount: 0, contentHash: hash, metadata: body.metadata ?? {}, createdAt: iso(), updatedAt: iso() };
    if (body.agentId) (doc as any).agentId = body.agentId;
    await store.upsert('vectorDocuments', doc);
    try {
      const chunks = chunkText(text);
      let dim: number | null = null;
      for (let i = 0; i < chunks.length; i++) {
        const { vector } = await embedText(chunks[i]);
        const vErrs = validateEmbedding(vector);
        if (vErrs.length) throw new Error(vErrs.join(' '));
        dim = vector.length;
        const chunk: VectorChunk = { id: uid('chunk'), documentId: doc.id, workspaceId: DEMO_WORKSPACE_ID, agentId: body.agentId, index: i, text: chunks[i], embedding: vector, metadata: body.metadata ?? {}, createdAt: iso() };
        await store.upsert('vectorChunks', chunk);
      }
      doc.status = 'indexed'; doc.chunkCount = chunks.length; (doc as any).embeddingDim = dim; doc.updatedAt = iso();
      await store.upsert('vectorDocuments', doc);
      await audit('knowledge.index', { id: doc.id, chunks: chunks.length });
      return ok(reply, doc, 201);
    } catch (e: any) {
      doc.status = 'failed'; doc.error = e.message; doc.updatedAt = iso(); await store.upsert('vectorDocuments', doc);
      // Chunk cleanup on failure
      for (const c of (await store.list<any>('vectorChunks')).filter((c: any) => c.documentId === doc.id)) await store.remove('vectorChunks', c.id);
      return reply.code(500).send({ error: { code: 'INDEXING_FAILED', message: e.message, documentId: doc.id } });
    }
  });
  app.post('/api/v1/knowledge/documents/:id/reindex', async (req: any, reply) => {
    const doc = await store.get<any>('vectorDocuments', req.params.id);
    if (!doc) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Document not found' } });
    // Recovery: re-embed existing chunks.
    const chunks = (await store.list<any>('vectorChunks')).filter((c: any) => c.documentId === doc.id);
    if (!chunks.length) return reply.code(422).send({ error: { code: 'NO_CHUNKS', message: 'No chunks to re-index. Re-upload the document.' } });
    for (const c of chunks) { const { vector } = await embedText(c.text); c.embedding = vector; await store.upsert('vectorChunks', c); }
    doc.status = 'indexed'; doc.error = undefined; doc.updatedAt = iso(); await store.upsert('vectorDocuments', doc);
    return doc;
  });
  app.delete('/api/v1/knowledge/documents/:id', async (req: any, reply) => {
    for (const c of (await store.list<any>('vectorChunks')).filter((c: any) => c.documentId === req.params.id)) await store.remove('vectorChunks', c.id);
    const gone = await store.remove('vectorDocuments', req.params.id);
    return gone ? ok(reply, { ok: true }) : reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Document not found' } });
  });
  app.post('/api/v1/knowledge/search', async (req: any, reply) => {
    const query = String(req.body?.query ?? '');
    if (!query.trim()) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: 'A query is required.' } });
    const topK = Math.min(Math.max(Number(req.body?.topK ?? 5), 1), 50);
    const agentId = req.body?.agentId;
    const metadataFilter = req.body?.metadataFilter;
    const { vector } = await embedText(query);
    let chunks = await store.list<any>('vectorChunks');
    if (agentId) chunks = chunks.filter(c => c.agentId === agentId);
    if (metadataFilter && typeof metadataFilter === 'object') chunks = chunks.filter(c => Object.entries(metadataFilter).every(([k, v]) => (c.metadata ?? {})[k] === v));
    const hits = chunks.map(c => ({ chunk: c, score: cosineSimilarity(vector, c.embedding ?? []) })).sort((a, b) => b.score - a.score).slice(0, topK);
    const backend = await detectVectorBackend();
    return { query, backend: backend.backend, backendDetail: backend.detail, hits: hits.map(h => ({ text: h.chunk.text, score: Math.round(h.score * 1000) / 1000, documentId: h.chunk.documentId, metadata: h.chunk.metadata })) };
  });

  // ================= Triggers (Task 7) =================
  app.get('/api/v1/triggers/events', async () => SUPPORTED_TRIGGER_EVENTS);
  app.get('/api/v1/triggers', async () => store.list('triggers'));
  app.post('/api/v1/triggers', async (req: any, reply) => {
    const body = req.body ?? {};
    const errs = validateTrigger(body);
    if (errs.length) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: errs.join(' '), details: errs } });
    const supported = SUPPORTED_TRIGGER_EVENTS.find(e => e.event === body.event)!;
    const trig: TriggerDef = {
      id: uid('trig'), workspaceId: DEMO_WORKSPACE_ID, name: body.name, kind: supported.kind, event: body.event,
      workflowId: body.workflowId, connectorId: supported.connectorId || body.connectorId, config: body.config ?? {},
      pollingIntervalMs: body.pollingIntervalMs ?? 60_000, status: 'inactive', cursor: '', createdAt: iso(), updatedAt: iso(),
    };
    await store.upsert('triggers', trig); await audit('trigger.create', { id: trig.id });
    return ok(reply, trig, 201);
  });
  app.get('/api/v1/triggers/:id', async (req: any, reply) => { const t = await store.get('triggers', req.params.id); return t ?? reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Trigger not found' } }); });
  app.post('/api/v1/triggers/:id/activate', async (req: any, reply) => {
    const t = await store.get<any>('triggers', req.params.id); if (!t) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Trigger not found' } });
    t.status = 'active'; t.subscriptionId = t.kind === 'webhook' ? `sub-${crypto.randomUUID().slice(0, 8)}` : t.subscriptionId; t.updatedAt = iso();
    await store.upsert('triggers', t); await audit('trigger.activate', { id: t.id });
    return t;
  });
  app.post('/api/v1/triggers/:id/deactivate', async (req: any, reply) => {
    const t = await store.get<any>('triggers', req.params.id); if (!t) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Trigger not found' } });
    t.status = 'inactive'; t.updatedAt = iso(); await store.upsert('triggers', t);
    return t;
  });
  app.delete('/api/v1/triggers/:id', async (req: any, reply) => { const gone = await store.remove('triggers', req.params.id); return gone ? ok(reply, { ok: true }) : reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Trigger not found' } }); });
  app.get('/api/v1/triggers/:id/events', async (req: any) => (await store.list<any>('triggerEvents')).filter(e => e.triggerId === req.params.id));
  app.post('/api/v1/triggers/:id/poll', async (req: any, reply) => {
    const t = await store.get<any>('triggers', req.params.id); if (!t) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Trigger not found' } });
    if (t.status !== 'active') return reply.code(409).send({ error: { code: 'NOT_ACTIVE', message: 'Trigger is not active.' } });
    const def = CONNECTOR_BY_ID.get(t.connectorId ?? '');
    const credential = def ? await connectorCredential(def) : null;
    const seen = new Set((await store.list<any>('triggerEvents')).filter(e => e.triggerId === t.id).map(e => e.dedupeKey));
    const { events, cursor, error } = await pollTrigger(t, credential, seen);
    for (const ev of events) {
      await store.upsert('triggerEvents', ev);
      if (t.workflowId) {
        const wf = await store.get<any>('workflows', t.workflowId);
        if (wf) {
          const ex = { id: uid('exec'), displayId: `#wf_${Date.now().toString().slice(-6)}`, workspaceId: DEMO_WORKSPACE_ID, workflowId: wf.id, workflowName: wf.name, status: 'pending', startedAt: new Date().toLocaleString(), startedAtIso: iso(), durationSec: 0, stepsCompleted: 0, totalSteps: wf.definition?.nodes?.length ?? 0, errorsCount: 0, trigger: t.name, logs: [], inputData: ev.payload, outputData: {} };
          await store.upsert('executions', ex); ev.executionId = ex.id; ev.status = 'processed';
          await queue.enqueue({ id: uid('job'), type: 'execute-workflow', executionId: ex.id, status: 'pending', attempts: 0, maxAttempts: 3, createdAt: iso() });
        }
      }
      await store.upsert('triggerEvents', ev);
    }
    t.cursor = cursor; t.lastPolledAt = iso(); if (events.length) t.lastEventAt = iso();
    if (error) { t.lastError = error; t.status = 'error'; }
    t.updatedAt = iso(); await store.upsert('triggers', t);
    return { ok: true, newEvents: events.length, error };
  });
  // Polling loop for active polling triggers
  const triggerTick = setInterval(async () => {
    try {
      const triggers = await store.list<any>('triggers');
      for (const t of triggers.filter(x => x.status === 'active' && x.kind === 'polling')) {
        const last = t.lastPolledAt ? Date.parse(t.lastPolledAt) : 0;
        if (Date.now() - last < (t.pollingIntervalMs ?? 60_000)) continue;
        const def = CONNECTOR_BY_ID.get(t.connectorId ?? '');
        const credential = def ? await connectorCredential(def) : null;
        const seen = new Set((await store.list<any>('triggerEvents')).filter(e => e.triggerId === t.id).map(e => e.dedupeKey));
        const { events, cursor, error } = await pollTrigger(t, credential, seen);
        for (const ev of events) await store.upsert('triggerEvents', ev);
        t.cursor = cursor; t.lastPolledAt = iso(); if (events.length) t.lastEventAt = iso();
        if (error) { t.lastError = error; }
        t.updatedAt = iso(); await store.upsert('triggers', t);
      }
    } catch {}
  }, 10_000);
  triggerTick.unref?.();

  // ================= Approvals (Task 4) =================
  app.get('/api/v1/approvals', async (req: any) => {
    let list = await store.list<any>('approvals');
    if (req.query.agentId) list = list.filter(a => a.agentId === req.query.agentId);
    if (req.query.status) list = list.filter(a => a.status === req.query.status);
    return paginate(list.map(publicApproval), req.query);
  });
  app.post('/api/v1/approvals', async (req: any, reply) => {
    const body = req.body ?? {};
    if (!body.agentId || !body.toolId || !body.toolName) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: 'agentId, toolId, and toolName are required.' } });
    const approval = createApproval({ workspaceId: DEMO_WORKSPACE_ID, agentId: body.agentId, toolId: body.toolId, toolName: body.toolName, args: body.args ?? {}, requestedBy: body.requestedBy });
    await store.upsert('approvals', approval);
    await audit('approval.request', { id: approval.id, agentId: approval.agentId, tool: approval.toolName });
    // Raw token returned ONCE here; only its hash is persisted.
    return ok(reply, { ...publicApproval(approval), token: approval.token, warning: 'Store this token now — only its hash is kept by the server.' }, 201);
  });
  app.post('/api/v1/approvals/:id/approve', async (req: any, reply) => {
    const a = await store.get<any>('approvals', req.params.id); if (!a) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Approval not found' } });
    if (a.status !== 'pending') return reply.code(409).send({ error: { code: 'INVALID_STATE', message: `Approval is ${a.status}.` } });
    if (isExpired(a)) { a.status = 'expired'; await store.upsert('approvals', a); return reply.code(410).send({ error: { code: 'EXPIRED', message: 'Approval token expired.' } }); }
    a.status = 'approved'; a.decidedAt = iso(); a.decidedBy = req.body?.decidedBy ?? 'demo-workspace-owner';
    await store.upsert('approvals', a); await audit('approval.approve', { id: a.id });
    return publicApproval(a);
  });
  app.post('/api/v1/approvals/:id/reject', async (req: any, reply) => {
    const a = await store.get<any>('approvals', req.params.id); if (!a) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Approval not found' } });
    if (a.status !== 'pending') return reply.code(409).send({ error: { code: 'INVALID_STATE', message: `Approval is ${a.status}.` } });
    a.status = 'rejected'; a.decidedAt = iso(); a.decidedBy = req.body?.decidedBy ?? 'demo-workspace-owner';
    await store.upsert('approvals', a); await audit('approval.reject', { id: a.id });
    return publicApproval(a);
  });
  // Serialize check-and-set per approval so two racing requests cannot both
  // observe status 'approved' and consume the same token twice.
  const consuming = new Set<string>();
  app.post('/api/v1/approvals/:id/consume', async (req: any, reply) => {
    const id = req.params.id;
    if (consuming.has(id)) return reply.code(409).send({ error: { code: 'APPROVAL_IN_FLIGHT', message: 'Another consumption of this approval is in progress.' } });
    consuming.add(id);
    try {
      const a = await store.get<any>('approvals', id);
      const err = validateApprovalToken(a, String(req.body?.token ?? ''), { agentId: req.body?.agentId ?? a?.agentId ?? '', toolId: req.body?.toolId ?? a?.toolId ?? '' });
      if (err) return reply.code(403).send({ error: { code: 'APPROVAL_INVALID', message: err } });
      // Atomic one-time consumption: mark consumed before returning.
      a.status = 'consumed'; a.consumedAt = iso(); await store.upsert('approvals', a);
      await audit('approval.consume', { id: a.id, agentId: a.agentId, tool: a.toolName });
      return { ok: true, approval: publicApproval(a) };
    } finally { consuming.delete(id); }
  });

  // ================= Agent tool permissions + orchestration (Task 3) =================
  app.get('/api/v1/agents/:id/tool-permissions', async (req: any) => (await store.list<any>('agentToolPermissions')).filter(p => p.agentId === req.params.id));
  app.post('/api/v1/agents/:id/tool-permissions', async (req: any, reply) => {
    const body = req.body ?? {};
    if (!body.toolId) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: 'toolId is required.' } });
    const perm = { id: uid('perm'), workspaceId: DEMO_WORKSPACE_ID, agentId: req.params.id, toolId: body.toolId, enabled: body.enabled ?? true, requiresApproval: body.requiresApproval ?? false, createdAt: iso(), updatedAt: iso() };
    await store.upsert('agentToolPermissions', perm);
    return ok(reply, perm, 201);
  });
  app.delete('/api/v1/agents/:id/tool-permissions/:permId', async (req: any, reply) => { const gone = await store.remove('agentToolPermissions', req.params.permId); return gone ? ok(reply, { ok: true }) : reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Permission not found' } }); });
  app.get('/api/v1/agents/:id/approved-tools', async (req: any) => {
    const perms = (await store.list<any>('agentToolPermissions')).filter(p => p.agentId === req.params.id && p.enabled);
    const mcpTools = await store.list<any>('mcpTools');
    return perms.map(p => {
      const t = mcpTools.find(x => x.id === p.toolId);
      return { toolId: p.toolId, requiresApproval: p.requiresApproval, tool: t ? { name: t.name, description: t.description, inputSchema: t.inputSchema } : null };
    });
  });

  /** Build the approved-tool list + executor for an agent (permission-enforced). */
  const agentToolDeps = async (agentId: string) => {
    const perms = (await store.list<any>('agentToolPermissions')).filter(p => p.agentId === agentId && p.enabled);
    const mcpTools = await store.list<any>('mcpTools');
    const tools: AgentToolDef[] = [];
    for (const p of perms) {
      const t = mcpTools.find(x => x.id === p.toolId);
      if (t && t.enabled) tools.push({ id: `mcp:${t.serverId}:${t.name}`, name: t.name, description: t.description, inputSchema: t.inputSchema, requiresApproval: p.requiresApproval });
    }
    const executeTool = async (toolId: string, args: Record<string, unknown>) => {
      const m = toolId.match(/^mcp:([^:]+):(.+)$/);
      if (!m) throw new Error(`Unknown tool: ${toolId}`);
      const server = await getMcpServer(m[1]);
      if (!server) throw new Error(`MCP server not found: ${m[1]}`);
      const tool = mcpTools.find(x => x.serverId === m[1] && x.name === m[2]);
      if (!tool) throw new Error(`Tool not discovered: ${m[2]}`);
      const argErrs = validateToolArgs(tool.inputSchema, args);
      if (argErrs.length) throw new Error(`Argument validation failed: ${argErrs.join(' ')}`);
      const started = Date.now();
      const result = await mcpManager.callTool(server, tool.name, args, tool.inputSchema);
      await store.upsert('mcpToolExecutions', { id: uid('mcp-exec'), workspaceId: DEMO_WORKSPACE_ID, serverId: server.id, toolName: tool.name, agentId, status: 'success', durationMs: Date.now() - started, result: JSON.stringify(result).slice(0, 4000), at: iso() });
      return result;
    };
    const requestApproval = async (tool: AgentToolDef, args: Record<string, unknown>) => {
      const approval = createApproval({ workspaceId: DEMO_WORKSPACE_ID, agentId, toolId: tool.id, toolName: tool.name, args });
      await store.upsert('approvals', approval);
      await audit('approval.request', { id: approval.id, agentId, tool: tool.name, auto: true });
      // In Demo Mode there is no human approver channel; the approval stays
      // pending and the tool is NOT executed (honest, no silent bypass).
      return false;
    };
    const recordHistory = async (entry: Record<string, unknown>) => {
      await store.upsert('mcpToolExecutions', { id: uid('mcp-exec'), workspaceId: DEMO_WORKSPACE_ID, serverId: 'agent', toolName: String(entry.tool ?? ''), agentId, status: String(entry.status ?? 'unknown'), error: entry.error, at: iso() });
    };
    return { tools, executeTool, requestApproval, recordHistory };
  };
  const agentDepsFor = async (agentId: string) => {
    const d = await agentToolDeps(agentId);
    return { getApprovedTools: async () => d.tools, executeTool: d.executeTool, requestApproval: d.requestApproval, recordHistory: d.recordHistory };
  };

  // Agent test/execute now route through the orchestrator (no silent MCP bypass).
  app.post('/api/v1/agents/:id/orchestrate', async (req: any, reply) => {
    const a = await store.get<any>('agents', req.params.id); if (!a) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Agent not found' } });
    const prompt = String(req.body?.prompt ?? req.body?.input ?? 'Hello');
    const { tools, executeTool, requestApproval, recordHistory } = await agentToolDeps(a.id);
    const res = await orchestrateAgent({
      agentId: a.id, agentName: a.name, model: a.model, systemPrompt: a.systemPrompt, prompt,
      temperature: a.temperature, maxTokens: a.maxTokens, maxToolCalls: req.body?.maxToolCalls ?? 8,
      deps: { getApprovedTools: async () => tools, executeTool, requestApproval, recordHistory },
    });
    a.runs = (a.runs ?? 0) + 1; await store.upsert('agents', a);
    await store.upsert('agentMessages', { id: uid('msg'), agentId: a.id, role: 'user', content: prompt, at: iso() });
    await store.upsert('agentMessages', { id: uid('msg'), agentId: a.id, role: 'assistant', content: res.text, provider: res.provider, model: res.model, mode: res.mode, toolCalls: res.toolCalls, at: iso() });
    return { reply: res.text, text: res.text, provider: res.provider, model: res.model, mode: res.mode, toolCalls: res.toolCalls, stoppedReason: res.stoppedReason, agentId: a.id };
  });

  // Engine context provider for workflow nodes (MCP / custom API / vector / OAuth).
  queue.contextProvider = async () => ({
    mcpCallTool: async (serverId: string, toolName: string, args: Record<string, unknown>) => {
      const server = await getMcpServer(serverId);
      if (!server) throw new Error(`MCP server not found: ${serverId}`);
      const tool = (await store.list<any>('mcpTools')).find((t: any) => t.serverId === serverId && t.name === toolName);
      if (!tool) throw new Error(`MCP tool not discovered: ${toolName}`);
      if (!tool.enabled) throw new Error(`MCP tool is disabled: ${toolName}`);
      const argErrs = validateToolArgs(tool.inputSchema, args);
      if (argErrs.length) throw new Error(`Argument validation failed: ${argErrs.join(' ')}`);
      return mcpManager.callTool(server, toolName, args, tool.inputSchema);
    },
    getCustomApi: async (id: string) => store.get<any>('customApis', id),
    vectorChunks: async () => store.list<any>('vectorChunks'),
    oauthToken: async (provider: string) => {
      const conns = await store.list<any>('oauthConnections');
      const c = conns.find(x => x.provider === provider && x.status === 'connected');
      return c ? oauthManager.decryptAccessToken(c) : null;
    },
    credentials: Object.fromEntries((await store.list<any>('credentials')).map(c => [c.integrationId ?? c.name, decryptSecret(c.encrypted)])),
  });

  // scheduler tick (due schedules -> enqueue executions) — timezone-aware
  const tick = setInterval(async () => {
    try {
      const schedules = await store.list<any>('schedules');
      for (const s of schedules.filter(x => x.active && x.workflowId)) {
        if (s.nextRunAt && Date.parse(s.nextRunAt) <= Date.now()) {
          const wf = await store.get<any>('workflows', s.workflowId);
          if (wf) {
            const ex = { id: uid('exec'), displayId: `#wf_${Date.now().toString().slice(-6)}`, workspaceId: DEMO_WORKSPACE_ID, workflowId: wf.id, workflowName: wf.name, status: 'pending', startedAt: new Date().toLocaleString(), startedAtIso: iso(), durationSec: 0, stepsCompleted: 0, totalSteps: wf.definition?.nodes?.length ?? 0, errorsCount: 0, trigger: 'Schedule', logs: [], inputData: {}, outputData: {} };
            await store.upsert('executions', ex); await queue.enqueue({ id: uid('job'), type: 'execute-workflow', executionId: ex.id, status: 'pending', attempts: 0, maxAttempts: 3, createdAt: iso() });
          }
          s.lastRunAt = iso(); s.nextRunAt = nextCronRun(s.cron, new Date(), s.timezone ?? 'Asia/Dhaka')?.toISOString() ?? null; await store.upsert('schedules', s);
        }
      }
    } catch {}
  }, 5000);
  tick.unref?.();
  app.addHook('onClose', async () => { clearInterval(tick); queue.stop(); });

  queue.start();
  return { app, queue, broadcast, sseClients };
}

function openapiSpec() {
  const p = (path: string, method: string, summary: string) => ({ [path]: { [method]: { summary, responses: { '200': { description: 'OK' }, '400': { description: 'Validation error' }, '404': { description: 'Not found' } } } } });
  return {
    openapi: '3.0.3', info: { title: 'FlowPro API', version: '1.0.0', description: 'Visual automation & AI agent platform backend. Demo Mode: no auth.' },
    paths: Object.assign({},
      p('/api/v1/workflows', 'get', 'List workflows'), p('/api/v1/workflows', 'post', 'Create workflow'),
      p('/api/v1/workflows/{id}', 'get', 'Get workflow'), p('/api/v1/workflows/{id}', 'patch', 'Update workflow'), p('/api/v1/workflows/{id}', 'delete', 'Delete workflow'),
      p('/api/v1/workflows/{id}/execute', 'post', 'Execute workflow (async 202)'), p('/api/v1/workflows/{id}/duplicate', 'post', 'Duplicate workflow'),
      p('/api/v1/workflows/{id}/export', 'get', 'Export workflow JSON'), p('/api/v1/workflows/import', 'post', 'Import workflow'),
      p('/api/v1/workflows/{id}/versions', 'get', 'Version history'),
      p('/api/v1/nodes', 'get', 'Node registry'), p('/api/v1/nodes/{type}', 'get', 'Node definition'),
      p('/api/v1/agents', 'get', 'List agents'), p('/api/v1/agents', 'post', 'Create agent'), p('/api/v1/agents/{id}/test', 'post', 'Test agent'), p('/api/v1/agents/{id}/execute', 'post', 'Execute agent'),
      p('/api/v1/integrations', 'get', 'Integration catalog with live status'), p('/api/v1/integrations/{id}/connect', 'post', 'Connect (credential encrypted)'),
      p('/api/v1/executions', 'get', 'Executions'), p('/api/v1/executions/{id}/logs', 'get', 'Execution logs'), p('/api/v1/executions/{id}/retry', 'post', 'Retry'), p('/api/v1/executions/{id}/cancel', 'post', 'Cancel'),
      p('/api/v1/templates', 'get', 'Templates'), p('/api/v1/templates/{id}/import', 'post', 'Import template as workflow'),
      p('/api/v1/webhooks', 'get', 'Webhooks'), p('/hooks/{token}', 'post', 'Webhook receiver'),
      p('/api/v1/credentials', 'post', 'Store encrypted credential'), p('/api/v1/api-keys', 'post', 'Create API key (returned once)'),
      p('/api/v1/dashboard', 'get', 'Dashboard stats'), p('/api/v1/analytics', 'get', 'Analytics'), p('/api/v1/admin', 'get', 'Admin metrics'),
      p('/api/v1/events', 'get', 'SSE realtime stream'), p('/health', 'get', 'Health'),
    ),
  };
}
