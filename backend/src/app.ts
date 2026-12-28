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
import { encryptSecret, decryptSecret, hashApiKey, maskSecret, signHmac, timingSafeEqualStr, assertSafeOutboundUrl, redactSecrets } from './security.js';
import { config } from './config.js';
import { McpManager } from './mcp.js';
import { OAuthManager } from './oauth.js';
import { ConnectorRegistry, CustomApiManager } from './connectors.js';
import { VectorManager } from './vector.js';
import { Scheduler, validateTimezone } from './scheduler.js';
import { registerIntegrationRoutes } from './integrationRoutes.js';
import { WebhookManager } from './webhooks.js';
import { analyticsSnapshot, dashboardSnapshot, adminSnapshot } from './analytics.js';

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
  const app = await Fastify({ logger: false, bodyLimit: config.maxRequestBytes });
  await app.register(cors, { origin: config.corsOrigins.length ? config.corsOrigins : (config.requirePostgres ? false : true), credentials: false });
  const sseClients = new Set<any>();
  const broadcast = (event: string, data: any) => { const line = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`; for (const res of sseClients) { try { res.write(line); } catch { sseClients.delete(res); } } };
  const mcp = new McpManager(store);
  const oauth = new OAuthManager(store);
  const connectors = new ConnectorRegistry(store, oauth);
  await connectors.init();
  const customApis = new CustomApiManager(store);
  const vectors = new VectorManager(store);
  const queue = new DbQueue(store, vectors, mcp);
  const webhooks = new WebhookManager(store, queue, broadcast);
  queue.onExecutionUpdate = (ex) => broadcast('execution', { id: ex.id, status: ex.status, workflowId: ex.workflowId });
  const audit = async (action: string, meta: any = {}) => { try { await store.upsert('auditLogs', { id: uid('audit'), workspaceId: DEMO_WORKSPACE_ID, action, meta, at: iso() }); } catch {} };
  const ok = (reply: any, data: any, code = 200) => reply.code(code).send(data);
  const withWorkflowMetrics = async (workflows: any[]) => {
    const executions = await store.list<any>('executions');
    return workflows.map((workflow) => {
      const own = executions.filter((execution) => execution.workflowId === workflow.id).sort((a, b) => String(b.startedAtIso ?? b.createdAt ?? '').localeCompare(String(a.startedAtIso ?? a.createdAt ?? '')));
      const completed = own.filter((execution) => ['success', 'failed', 'cancelled'].includes(execution.status));
      return { ...workflow, executions: own.length, successRate: completed.length ? Math.round(own.filter((execution) => execution.status === 'success').length / completed.length * 1000) / 10 : null,
        lastRun: own[0] ? own[0].startedAt ?? 'Just now' : 'Never' };
    });
  };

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
  app.addHook('onRequest', async (req, reply) => {
    const path = req.url.split('?')[0];
    const publicPath = path === '/health' || path === '/api/v1/health' || path === '/api/docs' || path === '/api/openapi.json' || path.startsWith('/hooks/') || path.startsWith('/api/v1/auth/');
    if (process.env.API_AUTH_REQUIRED === 'true' && path.startsWith('/api/v1/') && !publicPath) {
      const raw = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '') || String(req.headers['x-api-key'] ?? '');
      const keys = await store.list<any>('apiKeys');
      const key = raw ? keys.find((k) => k.status === 'active' && timingSafeEqualStr(hashApiKey(raw), k.keyHash ?? '')) : null;
      if (!key) return reply.code(401).send({ error: { code: 'UNAUTHORIZED', message: 'A valid FlowPro API key is required.' } });
      key.lastUsed = iso(); await store.upsert('apiKeys', key);
    }
    if ((config.requirePostgres || !config.demoMode) && path.startsWith('/api/v1/admin')) {
      const expected = process.env.ADMIN_API_TOKEN ?? '';
      const provided = String(req.headers['x-admin-token'] ?? '');
      if (!expected || !provided || !timingSafeEqualStr(expected, provided)) return reply.code(401).send({ error: { code: 'ADMIN_UNAUTHORIZED', message: 'Administrator authentication is required.' } });
    }
  });
  app.setErrorHandler((err: any, req, reply) => {
    const status = err.statusCode ?? (err instanceof z.ZodError ? 400 : 500);
    if (status >= 500) console.error('[api]', redactSecrets(err.message));
    reply.code(status).send({ error: { code: err.code ?? (status === 400 ? 'VALIDATION_ERROR' : 'INTERNAL_ERROR'), message: status >= 500 ? 'Internal server error. Please try again.' : redactSecrets(err.message), details: err instanceof z.ZodError ? err.issues : undefined } });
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
  app.get('/api/v1/dashboard', async () => dashboardSnapshot(store));
  app.get('/api/v1/analytics', async () => analyticsSnapshot(store));
  app.get('/api/v1/admin', async () => adminSnapshot(store));
  app.get('/api/v1/admin/audit-logs', async (req: any) => paginate(await store.list('auditLogs'), req.query));

  // ---- workflows
  app.get('/api/v1/workflows', async (req: any) => {
    let wfs = await withWorkflowMetrics(await store.list<any>('workflows'));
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
    const wf = { id: uid('wf'), workspaceId: DEMO_WORKSPACE_ID, name: body.name, description: body.description ?? '', iconKey: body.iconKey ?? 'sparkles', color: body.color ?? '#8950F5', bg: body.bg ?? '#F0E9FF', active: body.active ?? false, archived: false, lastRun: 'Never', executions: 0, successRate: null, nodesCount: definition.nodes.length, tags: body.tags ?? ['Custom'], updatedAt: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }), folder: body.folder ?? 'General', definition, version: 1, createdAt: iso() };
    await store.upsert('workflows', wf); await store.upsert('workflowVersions', { id: `${wf.id}-v1`, workflowId: wf.id, version: 1, definition, createdAt: iso(), note: 'Created' });
    await audit('workflow.create', { id: wf.id }); return ok(reply, wf, 201);
  });
  app.get('/api/v1/workflows/:id', async (req: any, reply) => { const w = await store.get('workflows', req.params.id); if (!w) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Workflow not found' } }); return (await withWorkflowMetrics([w]))[0]; });
  app.patch('/api/v1/workflows/:id', async (req: any, reply) => {
    const w = await store.get<any>('workflows', req.params.id); if (!w) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Workflow not found' } });
    const body = req.body ?? {};
    if (body.definition) { const errs = validateWorkflow(body.definition); if (errs.length) return reply.code(400).send({ error: { code: 'INVALID_WORKFLOW', message: errs.join(' '), details: errs } }); }
    const mutableFields = ['name', 'description', 'definition', 'active', 'tags', 'folder', 'iconKey', 'color', 'bg'] as const;
    for (const field of mutableFields) if (Object.prototype.hasOwnProperty.call(body, field)) (w as any)[field] = body[field];
    w.updatedAt = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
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
    const wf = { id: uid('wf'), workspaceId: DEMO_WORKSPACE_ID, name: body.name ?? 'Imported Workflow', description: body.description ?? 'Imported via FlowPro import.', iconKey: 'sparkles', color: '#8950F5', bg: '#F0E9FF', active: false, archived: false, lastRun: 'Never', executions: 0, successRate: null, nodesCount: def.nodes.length, tags: ['Imported'], updatedAt: 'Just now', folder: 'General', definition: def, version: 1, createdAt: iso() };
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
    if (/http/i.test(toolName)) {
      const url = input.trim();
      const response = await (await import('./security.js')).safeFetch(url, { timeoutMs: 10_000, maxResponseBytes: 2048 });
      const text = await response.text();
      return { tool: toolName, mode: 'live', status: response.status, body: text.slice(0, 2000) };
    }
    return { tool: toolName, mode: 'unavailable', note: `${toolName} has no live adapter configured. No result was simulated.`, input: input.slice(0, 200) };
  };
  app.get('/api/v1/agents', async (req: any) => paginate(await store.list('agents'), req.query));
  app.post('/api/v1/agents', async (req: any, reply) => {
    const body = parse(agentSchema, req.body);
    const ag = { id: uid('ag'), workspaceId: DEMO_WORKSPACE_ID, name: body.name, description: body.description ?? '', model: body.model ?? 'GPT-4o', systemPrompt: body.systemPrompt ?? `You are ${body.name}, a helpful FlowPro AI agent.`, temperature: 0.4, maxTokens: 2048, memoryType: 'buffer', memoryWindow: 10, outputFormat: 'text', personality: 'Helpful, clear, concise', tools: Array.isArray((body as any).tools) ? (body as any).tools : [{ id: 't-web', name: 'Web Search', iconKey: 'http', enabled: true }], knowledgeSources: [], variables: [{ key: 'workspace', value: 'Demo' }], connectedAgentIds: [], runs: 0, status: 'draft', updatedAt: 'Just now', createdAt: iso() };
    await store.upsert('agents', ag); await audit('agent.create', { id: ag.id }); return ok(reply, ag, 201);
  });
  app.get('/api/v1/agents/:id', async (req: any, reply) => { const a = await store.get('agents', req.params.id); return a ?? reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Agent not found' } }); });
  app.patch('/api/v1/agents/:id', async (req: any, reply) => {
    const a = await store.get<any>('agents', req.params.id); if (!a) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Agent not found' } });
    const body = req.body ?? {};
    const mutableFields = ['name', 'description', 'model', 'systemPrompt', 'temperature', 'maxTokens', 'memoryType', 'memoryWindow', 'outputFormat', 'personality', 'tools', 'knowledgeSources', 'variables', 'connectedAgentIds', 'status'] as const;
    for (const field of mutableFields) if (Object.prototype.hasOwnProperty.call(body, field)) a[field] = body[field];
    a.updatedAt = 'Just now'; await store.upsert('agents', a); return a;
  });
  app.delete('/api/v1/agents/:id', async (req: any, reply) => { const gone = await store.remove('agents', req.params.id); return gone ? ok(reply, { ok: true }) : reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Agent not found' } }); });
  app.post('/api/v1/agents/:id/test', async (req: any, reply) => {
    const a = await store.get<any>('agents', req.params.id); if (!a) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Agent not found' } });
    const prompt = String(req.body?.prompt ?? req.body?.message ?? 'Hello');
    const res = await runAi({ prompt, system: a.systemPrompt, model: a.model, temperature: a.temperature, maxTokens: a.maxTokens, outputFormat: a.outputFormat }, a.name);
    a.runs = (a.runs ?? 0) + 1; await store.upsert('agents', a);
    const msg = { id: uid('msg'), agentId: a.id, workspaceId: DEMO_WORKSPACE_ID, role: 'assistant', content: res.text, provider: res.provider, model: res.model, mode: res.mode, usage: res.usage, at: iso() };
    await store.upsert('agentMessages', { id: uid('msg'), agentId: a.id, role: 'user', content: prompt, at: iso() });
    await store.upsert('agentMessages', msg);
    return { reply: res.text, text: res.text, provider: res.provider, model: res.model, mode: res.mode, usage: res.usage, agentId: a.id };
  });
  app.post('/api/v1/agents/:id/execute', async (req: any, reply) => {
    const a = await store.get<any>('agents', req.params.id); if (!a) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Agent not found' } });
    const input = String(req.body?.input ?? req.body?.prompt ?? '');
    const toolResults = [];
    for (const t of (a.tools ?? []).filter((t: any) => t.enabled)) { try { toolResults.push(await runTool(t.name, input)); } catch (e: any) { toolResults.push({ tool: t.name, error: e.message }); } }
    const res = await runAi({ prompt: input, system: a.systemPrompt, model: a.model, temperature: a.temperature, maxTokens: a.maxTokens }, a.name);
    a.runs = (a.runs ?? 0) + 1; await store.upsert('agents', a);
    return { output: res.text, text: res.text, provider: res.provider, model: res.model, mode: res.mode, toolResults, agentId: a.id };
  });
  app.post('/api/v1/agents/:id/tools/run', async (req: any, reply) => { try { return await runTool(String(req.body?.tool ?? 'calculator'), String(req.body?.input ?? '')); } catch (e: any) { return reply.code(400).send({ error: { code: 'TOOL_ERROR', message: e.message } }); } });
  app.get('/api/v1/agents/:id/history', async (req: any) => (await store.list<any>('agentMessages')).filter(m => m.agentId === req.params.id));
  app.get('/api/v1/ai/providers', async () => AI_PROVIDERS);

  // ---- integrations & credentials
  const integrationLiveStatus = (i: any) => {
    if (i.id === 'int-http' || i.id === 'int-webhook') return { ...stripInternal(i), connected: true, status: 'connected', mode: 'live' };
    const env = i.credentialEnv; const hasEnv = env ? Boolean(process.env[env]) : false;
    if (i._demoConnected) return { ...stripInternal(i), connected: true, status: 'demo-connected', mode: 'demo', accountLabel: i.accountLabel ?? 'Demo connection (no live credential)' };
    if (i._credentialStored) return { ...stripInternal(i), connected: false, status: 'credential-stored', mode: 'unverified', accountLabel: i.accountLabel ?? 'Credential stored — test required' };
    if (hasEnv) return { ...stripInternal(i), connected: false, status: 'configured-unverified', mode: 'live', accountLabel: i.accountLabel ?? 'Configured via environment — test required' };
    return { ...stripInternal(i), connected: false, status: 'configuration-required', mode: 'configuration-required', accountLabel: undefined };
  };
  const stripInternal = (i: any) => { const { _demoConnected, _credentialStored, ...rest } = i ?? {}; return rest; };
  app.get('/api/v1/integrations', async () => (await store.list<any>('integrations')).map(integrationLiveStatus));
  app.get('/api/v1/integrations/connections', async () => (await store.list<any>('integrations')).map(i => ({ id: i.id, name: i.name, status: integrationLiveStatus(i).status, mode: integrationLiveStatus(i).mode })));
  app.get('/api/v1/integrations/:id', async (req: any, reply) => { const i = await store.get<any>('integrations', req.params.id); return i ? integrationLiveStatus(i) : reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Integration not found' } }); });
  app.post('/api/v1/integrations/:id/connect', async (req: any, reply) => {
    const i = await store.get<any>('integrations', req.params.id); if (!i) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Integration not found' } });
    const secret = req.body?.credential ?? req.body?.apiKey ?? req.body?.token;
    if (secret) {
      const cred = { id: uid('cred'), workspaceId: DEMO_WORKSPACE_ID, integrationId: i.id, name: i.name, kind: i.authType, encrypted: encryptSecret(String(secret)), masked: maskSecret(String(secret)), status: 'active', createdAt: iso() };
      await store.upsert('credentials', cred); await audit('integration.connect', { id: i.id });
      i._demoConnected = false; i._credentialStored = true; i.connected = false; i.status = 'credential-stored'; i.accountLabel = cred.masked; i.lastSynced = undefined; await store.upsert('integrations', i);
      return { ...integrationLiveStatus(i), note: 'Credential encrypted at rest (AES-256-GCM). The connection is not verified until Test Connection succeeds.' };
    }
    if (i.id === 'int-http' || i.id === 'int-webhook') { i.connected = true; await store.upsert('integrations', i); return integrationLiveStatus(i); }
    if (config.demoMode) { i._demoConnected = true; i.accountLabel = 'Demo connection'; i.lastSynced = 'Just now'; await store.upsert('integrations', i); await audit('integration.connect.demo', { id: i.id }); return { ...integrationLiveStatus(i), note: 'Demo Mode connection only — no real credential was provided or verified.' }; }
    return reply.code(422).send({ error: { code: 'CONFIGURATION_REQUIRED', message: `${i.name} requires a credential. Connect with an API key/token or OAuth configuration.` } });
  });
  app.post('/api/v1/integrations/:id/disconnect', async (req: any, reply) => { const i = await store.get<any>('integrations', req.params.id); if (!i) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Integration not found' } }); i._demoConnected = false; i.accountLabel = undefined; i.lastSynced = undefined; await store.upsert('integrations', i); for (const c of (await store.list<any>('credentials')).filter(c => c.integrationId === i.id)) await store.remove('credentials', c.id); return integrationLiveStatus(i); });
  app.post('/api/v1/integrations/:id/test', async (req: any, reply) => {
    const i = await store.get<any>('integrations', req.params.id); if (!i) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Integration not found' } });
    const live = integrationLiveStatus(i);
    if (i.id === 'int-telegram' && process.env.TELEGRAM_BOT_TOKEN) {
      const token = process.env.TELEGRAM_BOT_TOKEN;
      const response = await (await import('./security.js')).safeFetch(`https://api.telegram.org/bot${token}/getMe`, { timeoutMs: 15_000, maxResponseBytes: 65_536 });
      const data: any = await response.json().catch(() => ({}));
      return { ok: response.ok && data.ok === true, live: true, detail: data.ok ? data.result?.username ?? 'Telegram authorized' : data.description ?? `HTTP ${response.status}` };
    }
    if (i.id === 'int-slack' && process.env.SLACK_BOT_TOKEN) {
      const response = await (await import('./security.js')).safeFetch('https://slack.com/api/auth.test', { headers: { authorization: `Bearer ${process.env.SLACK_BOT_TOKEN}` }, timeoutMs: 15_000, maxResponseBytes: 65_536 });
      const data: any = await response.json().catch(() => ({}));
      return { ok: response.ok && data.ok === true, live: true, detail: data.error ?? data.team ?? 'Slack authorized' };
    }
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
  app.post('/api/v1/credentials/:id/rotate', async (req: any, reply) => {
    const cred = await store.get<any>('credentials', req.params.id);
    if (!cred) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Credential not found' } });
    if (!req.body?.secret) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: 'A replacement secret is required.' } });
    cred.encrypted = encryptSecret(String(req.body.secret)); cred.masked = maskSecret(String(req.body.secret)); cred.rotatedAt = iso(); cred.updatedAt = iso();
    await store.upsert('credentials', cred); await audit('credential.rotate', { id: cred.id }); return publicCred(cred);
  });

  // ---- API keys
  app.get('/api/v1/api-keys', async () => (await store.list<any>('apiKeys')).map(publicKey));
  app.post('/api/v1/api-keys', async (req: any, reply) => {
    const raw = `fp_${crypto.randomBytes(24).toString('hex')}`;
    const k = { id: uid('key'), workspaceId: DEMO_WORKSPACE_ID, name: req.body?.name ?? 'API Key', prefix: `${raw.slice(0, 8)}••••${raw.slice(-4)}`, scope: req.body?.scope ?? 'Workflows · Read/Write', status: 'active', createdAt: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }), lastUsed: 'Just now', keyHash: hashApiKey(raw) };
    await store.upsert('apiKeys', k); await audit('apikey.create', { id: k.id });
    return ok(reply, { ...publicKey(k), apiKey: raw, warning: 'Store this secret now — only its hash is kept by the server.' }, 201);
  });
  app.delete('/api/v1/api-keys/:id', async (req: any, reply) => { const gone = await store.remove('apiKeys', req.params.id); return gone ? ok(reply, { ok: true }) : reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'API key not found' } }); });

  // ---- webhooks (management, signed receiver and outgoing delivery)
  app.get('/api/v1/webhooks', async () => webhooks.list());
  app.post('/api/v1/webhooks', async (req: any, reply) => ok(reply, await webhooks.create(req.body ?? {}), 201));
  app.get('/api/v1/webhooks/:id', async (req: any, reply) => { const webhook = await webhooks.get(req.params.id); return webhook ?? reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Webhook not found' } }); });
  app.patch('/api/v1/webhooks/:id', async (req: any) => webhooks.update(req.params.id, req.body ?? {}));
  app.delete('/api/v1/webhooks/:id', async (req: any, reply) => { const gone = await webhooks.remove(req.params.id); return gone ? ok(reply, { ok: true }) : reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Webhook not found' } }); });
  app.get('/api/v1/webhooks/:id/events', async (req: any) => webhooks.events(req.params.id));
  app.post('/api/v1/webhooks/:id/dispatch', async (req: any) => webhooks.dispatch(req.params.id, req.body?.payload ?? req.body ?? {}));
  app.post('/api/v1/webhooks/:id/test', async (req: any) => webhooks.dispatch(req.params.id, req.body?.payload ?? { test: true }));
  app.post('/hooks/:token', async (req: any, reply) => webhooks.receive(req.params.token, req, reply));
  app.get('/hooks/:token', async (req: any, reply) => webhooks.receive(req.params.token, req, reply));
  app.put('/hooks/:token', async (req: any, reply) => webhooks.receive(req.params.token, req, reply));
  app.patch('/hooks/:token', async (req: any, reply) => webhooks.receive(req.params.token, req, reply));
  app.delete('/hooks/:token', async (req: any, reply) => webhooks.receive(req.params.token, req, reply));
  app.post('/api/v1/webhooks/:id/events', async (req: any, reply) => { const webhook = await store.get<any>('webhooks', req.params.id); if (!webhook) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Webhook not found' } }); return webhooks.receive(webhook.token, req, reply); });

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
    const ex = { ...structuredClone(old), id: uid('exec'), displayId: `#wf_${Date.now().toString().slice(-6)}`, status: 'pending', startedAtIso: iso(), logs: [], outputData: {}, nodeOutputs: {}, resumeState: undefined, waitingOn: undefined, resumeAt: undefined, completedAt: undefined, errorMessage: undefined, retryOf: old.id, _counterRecorded: false };
    delete ex._cancelRequested;
    await store.upsert('executions', ex);
    await queue.enqueue({ id: uid('job'), type: 'execute-workflow', executionId: ex.id, status: 'pending', attempts: 0, maxAttempts: 3, createdAt: iso() });
    return ok(reply, ex, 202);
  });
  app.post('/api/v1/executions/:id/cancel', async (req: any, reply) => {
    const ex = await store.get<any>('executions', req.params.id); if (!ex) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Execution not found' } });
    await queue.cancel(ex.id);
    if (['pending', 'running', 'waiting'].includes(ex.status)) { ex.status = 'cancelled'; ex.errorMessage = 'Cancelled by user.'; ex.completedAt = iso(); }
    await store.upsert('executions', ex); broadcast('execution', { id: ex.id, status: ex.status });
    return ex;
  });
  app.post('/api/v1/executions/:id/resume', async (req: any, reply) => {
    const ex = await store.get<any>('executions', req.params.id); if (!ex) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Execution not found' } });
    if (ex.status !== 'waiting') return reply.code(409).send({ error: { code: 'NOT_WAITING', message: 'Execution is not waiting.' } });
    const job = await queue.resumeExecution(ex.id); return ok(reply, { ...ex, resumeJobId: job.id, status: 'waiting' }, 202);
  });

  // ---- schedules
  app.get('/api/v1/schedules', async () => store.list('schedules'));
  app.post('/api/v1/schedules', async (req: any, reply) => {
    const cron = presetToCron(String(req.body?.cron ?? req.body?.interval ?? '0 * * * *'));
    const timezone = validateTimezone(String(req.body?.timezone ?? 'Asia/Dhaka'));
    const nextRun = nextCronRun(cron, new Date(), timezone);
    if (!nextRun) return reply.code(400).send({ error: { code: 'INVALID_CRON', message: 'Invalid cron expression.' } });
    const s = { id: uid('sched'), workspaceId: DEMO_WORKSPACE_ID, workflowId: req.body?.workflowId ?? null, cron, timezone, active: req.body?.active ?? true, nextRunAt: nextRun.toISOString(), lastRunAt: null, createdAt: iso() };
    await store.upsert('schedules', s); return ok(reply, { ...s, nextRunPreview: s.nextRunAt }, 201);
  });
  app.patch('/api/v1/schedules/:id', async (req: any, reply) => {
    const s = await store.get<any>('schedules', req.params.id); if (!s) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Schedule not found' } });
    const body = req.body ?? {};
    for (const field of ['cron', 'timezone', 'active', 'workflowId'] as const) if (Object.prototype.hasOwnProperty.call(body, field)) s[field] = body[field];
    s.timezone = validateTimezone(String(s.timezone ?? 'UTC')); const next = nextCronRun(presetToCron(s.cron), new Date(), s.timezone); if (!next) return reply.code(400).send({ error: { code: 'INVALID_CRON', message: 'Invalid cron expression or timezone.' } }); s.nextRunAt = next.toISOString(); await store.upsert('schedules', s); return s;
  });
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
    const wf = { id: uid('wf'), workspaceId: DEMO_WORKSPACE_ID, name: req.body?.name ?? t.name, description: `Created from template "${t.name}". ${t.description}`, iconKey: t.iconKey, color: t.color, bg: t.bg, active: false, archived: false, lastRun: 'Never', executions: 0, successRate: null, nodesCount: definition.nodes.length, tags: ['Template', t.category], updatedAt: 'Just now', folder: 'General', definition, version: 1, createdAt: iso(), fromTemplateId: t.id };
    t.uses = (t.uses ?? 0) + 1; await store.upsert('templates', t); await store.upsert('workflows', wf);
    return ok(reply, wf, 201);
  });
  app.post('/api/v1/templates', async (req: any, reply) => {
    const body = req.body ?? {};
    if (body.definition && (!Array.isArray(body.definition.nodes) || !Array.isArray(body.definition.edges))) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: 'Template definition must contain nodes[] and edges[].' } });
    const t = { id: uid('tpl'), workspaceId: DEMO_WORKSPACE_ID, name: String(body.name ?? 'My Template').slice(0, 120), description: String(body.description ?? '').slice(0, 2000), category: String(body.category ?? 'productivity').slice(0, 60), iconKey: 'sparkles', color: '#8950F5', bg: '#F0E9FF', uses: 0, rating: 5, steps: [], features: [], mine: true, definition: body.definition ?? null };
    await store.upsert('templates', t); await audit('template.create', { id: t.id }); return ok(reply, t, 201);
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

  await registerIntegrationRoutes(app, { store, mcp, oauth, connectors, customApis, vectors, queue, audit });
  const scheduler = new Scheduler(store, (job) => queue.enqueue(job));
  app.addHook('onClose', async () => { scheduler.stop(); await queue.stop(); await mcp.close(); await vectors.close(); await store.close?.(); });

  queue.start();
  scheduler.start();
  return { app, queue, scheduler, mcp, oauth, connectors, customApis, vectors, broadcast, sseClients };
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
