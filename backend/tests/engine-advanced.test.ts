import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

// This test file intentionally uses a loopback HTTP server. Other test files do
// not inherit this process-local setting when run by Node's test runner.
process.env.ALLOW_PRIVATE_HTTP = 'true';
const { runWorkflow } = await import('../src/engine.ts');

let server: http.Server;
let base = '';
let parallelActive = 0;
let parallelMax = 0;
let retryCalls = 0;

before(async () => {
  server = http.createServer(async (req, res) => {
    if (req.url?.startsWith('/parallel-')) {
      parallelActive++; parallelMax = Math.max(parallelMax, parallelActive);
      await new Promise((resolve) => setTimeout(resolve, 120));
      parallelActive--;
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ url: req.url })); return;
    }
    if (req.url === '/retry') {
      retryCalls++;
      res.writeHead(retryCalls === 1 ? 500 : 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ attempt: retryCalls })); return;
    }
    res.writeHead(404); res.end('not found');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => { await new Promise<void>((resolve) => server.close(() => resolve())); });

const manual = { id: 'trigger', type: 'n-manual-trig', data: { label: 'Manual' }, config: {} };
const httpNode = (id: string, url: string, retries = 0) => ({ id, type: 'n-http', data: { label: id }, config: { method: 'GET', url, retries, timeoutMs: 1000 } });

test('ready branches execute in parallel', async () => {
  parallelMax = 0;
  const result = await runWorkflow({ nodes: [manual, httpNode('a', `${base}/parallel-a`), httpNode('b', `${base}/parallel-b`)], edges: [
    { id: 'ea', source: 'trigger', target: 'a' }, { id: 'eb', source: 'trigger', target: 'b' },
  ] } as any, { input: {} });
  assert.equal(result.status, 'success');
  assert.equal(parallelMax, 2, 'both HTTP nodes should be in flight together');
});

test('HTTP node retries a transient failure and persists the successful output', async () => {
  retryCalls = 0;
  const result = await runWorkflow({ nodes: [manual, httpNode('request', `${base}/retry`, 1)], edges: [{ id: 'e', source: 'trigger', target: 'request' }] } as any, { input: {} });
  assert.equal(result.status, 'success');
  assert.equal(retryCalls, 2);
  assert.equal(result.nodeOutputs.request.data.attempt, 2);
});

test('wait state can resume without executing the wait node twice', async () => {
  const definition = { nodes: [manual, { id: 'wait', type: 'n-wait', data: { label: 'Wait' }, config: { duration: '1 second' } }, { id: 'after', type: 'n-transform-json', data: { label: 'After' }, config: { mapping: { done: 'yes-{{$json.x}}' } } }], edges: [{ id: 'e1', source: 'trigger', target: 'wait' }, { id: 'e2', source: 'wait', target: 'after' }] } as any;
  const waiting = await runWorkflow(definition, { input: { x: 42 } });
  assert.equal(waiting.status, 'waiting');
  assert.ok(waiting.resumeState);
  const resumed = await runWorkflow(definition, { input: { x: 42 }, resume: waiting.resumeState });
  assert.equal(resumed.status, 'success');
  assert.equal(resumed.outputData.done, 'yes-42');
  assert.equal(resumed.logs.filter((log) => log.nodeId === 'wait').length, 1);
});

test('metadata-only nodes fail explicitly instead of passing through', async () => {
  const result = await runWorkflow({ nodes: [manual, { id: 'custom', type: 'n-custom', data: { label: 'Custom' }, config: {} }], edges: [{ id: 'e', source: 'trigger', target: 'custom' }] } as any, { input: {} });
  assert.equal(result.status, 'failed');
  assert.match(result.errorMessage ?? '', /metadata-only/);
});
