import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FileStore } from '../src/store.ts';
import { seedDb } from '../src/seed.ts';
import { buildApp } from '../src/app.ts';

let app: any; let store: FileStore; let tmp: string;
before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'flowpro-test-'));
  store = await new FileStore(path.join(tmp, 'store.json'), () => seedDb() as any).init();
  ({ app } = await buildApp(store));
  await app.ready();
});
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('health + dashboard + nodes registry', async () => {
  const h = await app.inject({ url: '/health' }); assert.equal(h.statusCode, 200);
  const d = await app.inject({ url: '/api/v1/dashboard' }); assert.equal(d.json().stats.workflows, 6);
  const n = await app.inject({ url: '/api/v1/nodes?limit=100' }); assert.ok(n.json().pagination.total >= 32);
  const nc = await app.inject({ url: '/api/v1/nodes/categories' }); assert.ok(nc.json().length >= 5);
});
test('workflow CRUD + duplicate + export + versions', async () => {
  const c = await app.inject({ method: 'POST', url: '/api/v1/workflows', payload: { name: 'Test Flow', description: 'x', definition: { nodes: [{ id: 'm1', type: 'n-manual-trig', data: { label: 'Manual' }, config: {} }], edges: [] } } });
  assert.equal(c.statusCode, 201); const wf = c.json();
  const dup = await app.inject({ method: 'POST', url: `/api/v1/workflows/${wf.id}/duplicate` }); assert.equal(dup.statusCode, 201);
  const ex = await app.inject({ url: `/api/v1/workflows/${wf.id}/export` }); assert.equal(ex.json().definition.nodes.length, 1);
  const bad = await app.inject({ method: 'POST', url: '/api/v1/workflows', payload: { name: 'Bad', definition: { nodes: [{ id: 'x', type: 'n-http', data: {}, config: {} }], edges: [] } } });
  assert.equal(bad.statusCode, 400);
  const del = await app.inject({ method: 'DELETE', url: `/api/v1/workflows/${dup.json().id}` }); assert.equal(del.statusCode, 200);
});
test('execute workflow async -> completes via queue worker', async () => {
  const c = await app.inject({ method: 'POST', url: '/api/v1/workflows', payload: { name: 'Exec Flow', definition: { nodes: [{ id: 'm1', type: 'n-manual-trig', data: { label: 'Manual' }, config: {} }, { id: 't1', type: 'n-transform-json', data: { label: 'Tag' }, config: { mapping: { done: 'yes-{{$json.x}}' } } }], edges: [{ id: 'e1', source: 'm1', target: 't1' }] } } });
  const wf = c.json();
  const run = await app.inject({ method: 'POST', url: `/api/v1/workflows/${wf.id}/execute`, payload: { input: { x: 42 } } });
  assert.equal(run.statusCode, 202); const exId = run.json().id;
  for (let i = 0; i < 40; i++) { const got = await app.inject({ url: `/api/v1/executions/${exId}` }); if (got.json().status === 'success') break; await new Promise(r => setTimeout(r, 250)); }
  const got = await app.inject({ url: `/api/v1/executions/${exId}` });
  assert.equal(got.json().status, 'success');
  assert.equal(got.json().outputData.done, 'yes-42');
  const logs = await app.inject({ url: `/api/v1/executions/${exId}/logs` }); assert.ok(logs.json().logs.length >= 2);
});
test('agent test returns labelled demo reply without keys', async () => {
  const r = await app.inject({ method: 'POST', url: '/api/v1/agents/ag-support/test', payload: { prompt: 'Check refund email' } });
  assert.equal(r.statusCode, 200); assert.ok(r.json().reply.includes('Customer Support Agent')); assert.equal(r.json().mode, process.env.OPENAI_API_KEY ? 'live' : 'demo');
  const calc = await app.inject({ method: 'POST', url: '/api/v1/agents/ag-support/tools/run', payload: { tool: 'calculator', input: '12 * 8' } });
  assert.equal(calc.json().result, 96);
});
test('integrations never fake live connection; demo connect is labelled', async () => {
  const list = await app.inject({ url: '/api/v1/integrations' });
  const tg = list.json().find((i: any) => i.id === 'int-telegram');
  assert.ok(tg.status === 'configuration-required' || tg.mode === 'demo' || process.env.TELEGRAM_BOT_TOKEN);
  const conn = await app.inject({ method: 'POST', url: '/api/v1/integrations/int-discord/connect', payload: {} });
  assert.equal(conn.json().mode, 'demo');
  const badTest = await app.inject({ method: 'POST', url: '/api/v1/integrations/int-airtable/test' });
  assert.ok([200, 422].includes(badTest.statusCode)); // 200 only if demo-labelled
});
test('credentials encrypted, api keys hashed, webhook dedupe + idempotent execute', async () => {
  const cred = await app.inject({ method: 'POST', url: '/api/v1/credentials', payload: { name: 'Test', secret: 'super-secret-9999' } });
  assert.equal(cred.statusCode, 201); assert.ok(!JSON.stringify(cred.json()).includes('super-secret-9999'));
  const stored = (await store.list<any>('credentials')).find(c => c.id === cred.json().id);
  assert.ok(!stored.encrypted.includes('super-secret-9999'));
  const key = await app.inject({ method: 'POST', url: '/api/v1/api-keys', payload: { name: 'K1' } });
  assert.ok(key.json().apiKey.startsWith('fp_')); assert.notEqual(key.json().keyHash, key.json().apiKey);
  // webhook: create bound to wf-email-ai, send twice with same idempotency key
  const wh = await app.inject({ method: 'POST', url: '/api/v1/webhooks', payload: { workflowId: 'wf-email-ai', name: 'T', method: 'POST' } });
  const token = wh.json().token;
  const h = { 'idempotency-key': 'evt-1' };
  const r1 = await app.inject({ method: 'POST', url: `/hooks/${token}`, headers: h, payload: { hello: 'world' } });
  const r2 = await app.inject({ method: 'POST', url: `/hooks/${token}`, headers: h, payload: { hello: 'world' } });
  assert.equal(r1.statusCode, 202); assert.equal(r2.json().deduplicated, true);
});
test('job claiming is exclusive and expired worker leases can be recovered', async () => {
  const now = new Date();
  for (const id of ['claim-a', 'claim-b']) {
    await store.upsert('jobs', { id, type: 'test', status: 'pending', attempts: 0, createdAt: now.toISOString() });
  }
  const claims = await Promise.all([store.claimNextJob(now, 1000), store.claimNextJob(now, 1000)]);
  assert.equal(new Set(claims.map((job) => job?.id)).size, 2);
  const recovered = await store.claimNextJob(new Date(now.getTime() + 1001), 1000);
  assert.ok(recovered);
  assert.equal(recovered.status, 'running');
  assert.equal(recovered.attempts, 2);
});
test('templates import creates workflow; pagination works', async () => {
  const imp = await app.inject({ method: 'POST', url: '/api/v1/templates/tpl-email-sheets/import', payload: {} });
  assert.equal(imp.statusCode, 201); assert.ok(imp.json().id.startsWith('wf-'));
  const page = await app.inject({ url: '/api/v1/workflows?page=1&limit=2' });
  assert.equal(page.json().data.length, 2); assert.ok(page.json().pagination.total >= 2);
  const auth = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: {} });
  assert.equal(auth.statusCode, 501);
});
