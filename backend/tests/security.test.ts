import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encryptSecret, decryptSecret, maskSecret, interpolate, evalCondition, assertSafeOutboundUrl } from '../src/security.ts';

test('credential encryption round-trips and never contains plaintext', () => {
  const enc = encryptSecret('sk-secret-value-1234');
  assert.notEqual(enc, 'sk-secret-value-1234');
  assert.equal(decryptSecret(enc), 'sk-secret-value-1234');
  assert.ok(maskSecret('sk-secret-value-1234').includes('••••'));
});
test('template interpolation is path-only (no eval)', () => {
  assert.equal(interpolate('Hi {{$json.name}}', { name: 'Islam' }), 'Hi Islam');
  assert.equal(interpolate('{{ $json.a.b }}', { a: { b: 7 } }), '7');
});
test('safe condition subset', () => {
  assert.equal(evalCondition('$json.priority == "high"', { priority: 'high' }), true);
  assert.equal(evalCondition('$json.priority == "high"', { priority: 'low' }), false);
  assert.equal(evalCondition('$json.score > 80', { score: 90 }), true);
});
test('SSRF guard blocks private/metadata in non-dev', async () => {
  await assert.rejects(() => assertSafeOutboundUrl('http://169.254.169.254/latest/meta-data'));
  await assert.rejects(() => assertSafeOutboundUrl('http://localhost:3000/x'));
  await assert.rejects(() => assertSafeOutboundUrl('file:///etc/passwd'));
});
