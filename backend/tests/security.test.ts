import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encryptSecret, decryptSecret, maskSecret, interpolate, evalCondition, assertSafeOutboundUrl, isBlockedAddress } from '../src/security.ts';
import { validateRuntimeConfig } from '../src/config.ts';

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
  await assert.rejects(() => assertSafeOutboundUrl('http://user:pass@example.com/'));
});
test('SSRF address filter blocks private, mapped, link-local, and reserved ranges', () => {
  for (const address of ['10.0.0.1', '100.64.0.1', '127.0.0.1', '169.254.1.1', '172.20.1.1', '192.168.1.1', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1', 'fc00::1', 'fe80::1', '2001:db8::1']) {
    assert.equal(isBlockedAddress(address), true, `${address} should be blocked`);
  }
  assert.equal(isBlockedAddress('8.8.8.8'), false);
  assert.equal(isBlockedAddress('2606:4700:4700::1111'), false);
});
test('production configuration fails closed without required storage and secrets', () => {
  assert.throws(() => validateRuntimeConfig({ NODE_ENV: 'production' } as NodeJS.ProcessEnv), /DATABASE_URL/);
  assert.throws(() => validateRuntimeConfig({
    NODE_ENV: 'production', DATABASE_URL: 'postgres://db', CREDENTIAL_ENCRYPTION_KEY: 'a'.repeat(64),
  } as NodeJS.ProcessEnv), /CORS_ORIGINS/);
  assert.doesNotThrow(() => validateRuntimeConfig({
    NODE_ENV: 'production', DATABASE_URL: 'postgres://db', CREDENTIAL_ENCRYPTION_KEY: 'a'.repeat(64),
    CORS_ORIGINS: 'https://flowpro.example.com',
  } as NodeJS.ProcessEnv));
});
