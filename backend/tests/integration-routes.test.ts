import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FileStore } from '../src/store.ts';
import { seedDb } from '../src/seed.ts';
import { buildApp } from '../src/app.ts';
import { signHmac } from '../src/security.ts';

let app: any; let store: FileStore; let dir: string;
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowpro-routes-'));
  store = await new FileStore(path.join(dir, 'store.json'), () => seedDb() as any).init();
  ({ app } = await buildApp(store)); await app.ready();
});
after(async () => { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('integration route smoke checks expose real configuration states', async () => {
  for (const url of ['/api/v1/mcp/servers', '/api/v1/oauth/providers', '/api/v1/oauth/connections', '/api/v1/connectors', '/api/v1/custom-apis', '/api/v1/knowledge/documents', '/api/v1/webhooks']) {
    const response = await app.inject({ url }); assert.equal(response.statusCode, 200, url); assert.ok(Array.isArray(response.json()), url);
  }
  const stdio = await app.inject({ method: 'POST', url: '/api/v1/mcp/servers', payload: { name: 'Unsafe stdio', transport: 'stdio', command: 'node', args: ['-e', 'process.exit(0)'] } });
  assert.equal(stdio.statusCode, 400);
  const privateUrl = await app.inject({ method: 'POST', url: '/api/v1/mcp/servers', payload: { name: 'Private HTTP', transport: 'streamable-http', url: 'http://127.0.0.1:9/mcp' } });
  assert.equal(privateUrl.statusCode, 400);
  const noEmbedding = await app.inject({ method: 'POST', url: '/api/v1/knowledge/documents', payload: { name: 'No provider', text: 'real text' } });
  assert.equal(noEmbedding.statusCode, 400);
  assert.match(noEmbedding.json().error.message, /EMBEDDING_CONFIGURATION_REQUIRED/);
});

test('signed incoming webhooks reject bad signatures and accept a valid replay-safe event', async () => {
  const created = await app.inject({ method: 'POST', url: '/api/v1/webhooks', payload: { name: 'Signed test', method: 'POST', secret: 'route-test-secret' } });
  assert.equal(created.statusCode, 201);
  const token = created.json().token;
  const body = { hello: 'world' };
  const bad = await app.inject({ method: 'POST', url: `/hooks/${token}`, headers: { 'x-flowpro-signature': 'bad' }, payload: body });
  assert.equal(bad.statusCode, 401);
  const signature = signHmac('route-test-secret', JSON.stringify(body));
  const good = await app.inject({ method: 'POST', url: `/hooks/${token}`, headers: { 'x-flowpro-signature': signature, 'idempotency-key': 'signed-event-1' }, payload: body });
  assert.equal(good.statusCode, 202);
  const duplicate = await app.inject({ method: 'POST', url: `/hooks/${token}`, headers: { 'x-flowpro-signature': signature, 'idempotency-key': 'signed-event-1' }, payload: body });
  assert.equal(duplicate.json().deduplicated, true);
});

test('optional API-key authentication is enforced without changing login registration', async () => {
  const created = await app.inject({ method: 'POST', url: '/api/v1/api-keys', payload: { name: 'Route auth test', scope: 'read' } });
  const raw = created.json().apiKey;
  process.env.API_AUTH_REQUIRED = 'true';
  try {
    const denied = await app.inject({ url: '/api/v1/workflows' }); assert.equal(denied.statusCode, 401);
    const allowed = await app.inject({ url: '/api/v1/workflows', headers: { authorization: `Bearer ${raw}` } }); assert.equal(allowed.statusCode, 200);
    const login = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: {} }); assert.equal(login.statusCode, 501);
  } finally { delete process.env.API_AUTH_REQUIRED; }
});

test('server-owned IDs and workspace fields cannot be overridden by request bodies', async () => {
  const definition = { nodes: [{ id: 'm1', type: 'n-manual-trig', data: { label: 'Manual' }, config: {} }], edges: [] };
  const workflow = await app.inject({ method: 'POST', url: '/api/v1/workflows', payload: { name: 'Owned fields', definition, id: 'attacker-id', workspaceId: 'attacker-workspace', archived: true } });
  assert.equal(workflow.statusCode, 201);
  assert.notEqual(workflow.json().id, 'attacker-id');
  assert.equal(workflow.json().workspaceId, 'ws-demo');
  assert.equal(workflow.json().archived, false);
  const patched = await app.inject({ method: 'PATCH', url: `/api/v1/workflows/${workflow.json().id}`, payload: { id: 'attacker-id', workspaceId: 'attacker-workspace', name: 'Still owned' } });
  assert.equal(patched.json().id, workflow.json().id);
  assert.equal(patched.json().workspaceId, 'ws-demo');
  assert.equal(patched.json().name, 'Still owned');

  const agent = await app.inject({ method: 'POST', url: '/api/v1/agents', payload: { name: 'Owned agent', id: 'attacker-agent', workspaceId: 'attacker-workspace', runs: 999 } });
  assert.equal(agent.statusCode, 201);
  assert.notEqual(agent.json().id, 'attacker-agent');
  assert.equal(agent.json().workspaceId, 'ws-demo');
  assert.equal(agent.json().runs, 0);

  const template = await app.inject({ method: 'POST', url: '/api/v1/templates', payload: { name: 'Owned template', definition, id: 'attacker-template', workspaceId: 'attacker-workspace', uses: 999 } });
  assert.equal(template.statusCode, 201);
  assert.notEqual(template.json().id, 'attacker-template');
  assert.equal(template.json().workspaceId, 'ws-demo');
  assert.equal(template.json().uses, 0);

  const schedule = await app.inject({ method: 'POST', url: '/api/v1/schedules', payload: { cron: '0 * * * *', timezone: 'UTC' } });
  assert.equal(schedule.statusCode, 201);
  const schedulePatch = await app.inject({ method: 'PATCH', url: `/api/v1/schedules/${schedule.json().id}`, payload: { id: 'attacker-schedule', workspaceId: 'attacker-workspace', active: false } });
  assert.equal(schedulePatch.statusCode, 200);
  assert.equal(schedulePatch.json().id, schedule.json().id);
  assert.equal(schedulePatch.json().workspaceId, 'ws-demo');
});
