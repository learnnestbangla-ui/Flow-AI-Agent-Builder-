import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateWorkflow, runWorkflow } from '../src/engine.ts';

const manual = (id: string) => ({ id, type: 'n-manual-trig', data: { label: 'Manual' }, config: {} });
test('validateWorkflow catches cycles and missing trigger', () => {
  const errs = validateWorkflow({ nodes: [{ id: 'a', type: 'n-http', data: {}, config: {} }, { id: 'b', type: 'n-http', data: {}, config: {} }], edges: [{ id: 'e1', source: 'a', target: 'b' }, { id: 'e2', source: 'b', target: 'a' }] });
  assert.ok(errs.some(e => e.includes('trigger')));
  assert.ok(errs.some(e => e.includes('cycle')));
});
test('runWorkflow executes trigger -> transform -> if branch (true path only)', async () => {
  const def = { nodes: [manual('t1'), { id: 'tr1', type: 'n-transform-json', data: { label: 'Set priority' }, config: { mapping: { priority: 'high' } } }, { id: 'if1', type: 'n-if', data: { label: 'IF' }, config: { expr: '$json.priority == "high"' } }, { id: 'tg1', type: 'n-telegram-msg', data: { label: 'Telegram' }, config: { message: 'hi' } }, { id: 'sl1', type: 'n-slack', data: { label: 'Slack' }, config: {} }], edges: [{ id: 'e1', source: 't1', target: 'tr1' }, { id: 'e2', source: 'tr1', target: 'if1' }, { id: 'e3', source: 'if1', target: 'tg1', sourceHandle: 'true', label: 'true' }, { id: 'e4', source: 'if1', target: 'sl1', sourceHandle: 'false', label: 'false' }] };
  const r = await runWorkflow(def as any, { input: { priority: 'high' } });
  assert.equal(r.status, 'success');
  assert.ok(r.logs.some(l => l.nodeId === 'tg1'));
  assert.ok(!r.logs.some(l => l.nodeId === 'sl1'), 'false branch must be pruned');
});
test('wait node pauses execution as waiting', async () => {
  const r = await runWorkflow({ nodes: [manual('t'), { id: 'w', type: 'n-wait', data: { label: 'Wait' }, config: { duration: '5 seconds' } }], edges: [{ id: 'e', source: 't', target: 'w' }] } as any, { input: {} });
  assert.equal(r.status, 'waiting');
});
test('execution cancellation can be checked asynchronously between nodes', async () => {
  const r = await runWorkflow({ nodes: [manual('t')], edges: [] }, { input: {}, isCancelled: async () => true });
  assert.equal(r.status, 'cancelled');
});
test('loop limits iterations', async () => {
  const r = await runWorkflow({ nodes: [manual('t'), { id: 'l', type: 'n-loop', data: { label: 'Loop' }, config: { maxIterations: 2 } }], edges: [{ id: 'e', source: 't', target: 'l' }] } as any, { input: { items: [1, 2, 3, 4, 5] } });
  assert.equal(r.nodeOutputs['l'].count, 2);
});
