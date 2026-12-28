import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FileStore } from '../src/store.ts';
import { seedDb } from '../src/seed.ts';
import { DbQueue } from '../src/queue.ts';

async function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowpro-queue-'));
  const store = await new FileStore(path.join(dir, 'store.json'), () => seedDb() as any).init();
  const queue = new DbQueue(store);
  return { dir, store, queue };
}
async function waitFor(predicate: () => Promise<boolean>, timeout = 3000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await predicate()) return; await new Promise((r) => setTimeout(r, 25)); }
  throw new Error('Timed out waiting for queue state');
}

test('enqueue is idempotent and unknown jobs reach dead-letter storage', async () => {
  const { dir, store, queue } = await fixture();
  try {
    const first = await queue.enqueue({ id: 'job-fixed', type: 'unsupported-test-job', maxAttempts: 1 });
    const duplicate = await queue.enqueue({ id: 'job-fixed', type: 'unsupported-test-job', maxAttempts: 99 });
    assert.equal(duplicate.id, first.id);
    assert.equal(duplicate.maxAttempts, 1);
    await queue.pump();
    await waitFor(async () => Boolean(await store.get('deadLetterJobs', 'job-fixed')));
    const dead = await store.get<any>('deadLetterJobs', 'job-fixed');
    assert.equal(dead.status, 'dead');
    assert.match(dead.error, /Unsupported queue job type/);
  } finally { await queue.stop(); await store.close?.(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a missing execution fails its job and records a dead letter', async () => {
  const { dir, store, queue } = await fixture();
  try {
    await queue.enqueue({ id: 'job-missing-exec', type: 'execute-workflow', executionId: 'does-not-exist', maxAttempts: 1 });
    await queue.pump();
    await waitFor(async () => Boolean(await store.get('deadLetterJobs', 'job-missing-exec')));
    assert.match((await store.get<any>('deadLetterJobs', 'job-missing-exec'))!.error, /not found/);
  } finally { await queue.stop(); await store.close?.(); fs.rmSync(dir, { recursive: true, force: true }); }
});
