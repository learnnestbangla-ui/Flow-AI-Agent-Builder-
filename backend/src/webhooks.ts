import crypto from 'node:crypto';
import type { Store } from './store.js';
import type { DbQueue } from './queue.js';
import { config } from './config.js';
import { decryptSecret, encryptSecret, redactSecrets, safeFetch, signHmac, timingSafeEqualStr } from './security.js';

const uid = (p: string) => `${p}-${crypto.randomUUID()}`;
const iso = () => new Date().toISOString();
const errorMessage = (error: unknown) => redactSecrets({ message: error instanceof Error ? error.message : String(error) }).message as string;

export class WebhookManager {
  constructor(private store: Store, private queue: DbQueue, private broadcast: (event: string, data: any) => void) {}
  private public(webhook: any) {
    const { secretEncrypted, ...rest } = webhook ?? {};
    return { ...rest, url: webhook.direction === 'outgoing' ? webhook.url : `${config.publicBaseUrl}/hooks/${webhook.token}`, signatureConfigured: Boolean(secretEncrypted) };
  }
  async list() { return (await this.store.list<any>('webhooks')).map((w) => this.public(w)); }
  async get(id: string) { const webhook = await this.store.get<any>('webhooks', id); return webhook ? this.public(webhook) : null; }
  async create(input: any) {
    const direction = input.direction === 'outgoing' ? 'outgoing' : 'incoming';
    const method = String(input.method ?? 'POST').toUpperCase();
    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) throw new Error('Unsupported webhook method');
    if (direction === 'outgoing') {
      if (!input.url) throw new Error('Outgoing webhook URL is required');
      const parsed = new URL(String(input.url));
      if (parsed.username || parsed.password) throw new Error('Webhook URLs cannot contain embedded credentials');
      await (await import('./security.js')).assertSafeOutboundUrl(String(input.url));
    }
    const secret = input.secret ? encryptSecret(String(input.secret)) : null;
    const webhook = { id: uid('wh'), workspaceId: 'ws-demo', workflowId: input.workflowId ?? null, name: String(input.name ?? 'Webhook'), token: crypto.randomBytes(18).toString('hex'),
      direction, url: direction === 'outgoing' ? String(input.url) : null, method, active: input.active !== false, secretEncrypted: secret, events: Array.isArray(input.events) ? input.events : [], createdAt: iso(), updatedAt: iso() };
    await this.store.upsert('webhooks', webhook); return this.public(webhook);
  }
  async update(id: string, input: any) {
    const webhook = await this.store.get<any>('webhooks', id); if (!webhook) throw new Error('Webhook not found');
    if (typeof input.active === 'boolean') webhook.active = input.active;
    if (input.name) webhook.name = String(input.name);
    if (input.url !== undefined && webhook.direction === 'outgoing') { await (await import('./security.js')).assertSafeOutboundUrl(String(input.url)); webhook.url = String(input.url); }
    if (input.secret !== undefined) webhook.secretEncrypted = input.secret ? encryptSecret(String(input.secret)) : null;
    if (Array.isArray(input.events)) webhook.events = input.events;
    webhook.updatedAt = iso(); await this.store.upsert('webhooks', webhook); return this.public(webhook);
  }
  async remove(id: string) { return this.store.remove('webhooks', id); }
  async events(id: string) { return (await this.store.list<any>('webhookEvents')).filter((e) => e.webhookId === id).sort((a, b) => String(b.receivedAt ?? b.createdAt).localeCompare(String(a.receivedAt ?? a.createdAt))); }

  async receive(token: string, req: any, reply: any) {
    const webhook = (await this.store.list<any>('webhooks')).find((w) => w.token === token);
    if (!webhook || !webhook.active) return reply.code(404).send({ error: { code: 'WEBHOOK_NOT_FOUND', message: 'Webhook not found or inactive.' } });
    if (req.method === 'GET') return reply.send({ ok: true, active: true, webhookId: webhook.id, direction: webhook.direction });
    if (webhook.direction !== 'incoming') return reply.code(405).send({ error: { code: 'METHOD_NOT_ALLOWED', message: 'This webhook is outgoing-only.' } });
    if (webhook.method && req.method !== webhook.method) return reply.code(405).send({ error: { code: 'METHOD_NOT_ALLOWED', message: `Expected ${webhook.method}.` } });
    const rawBody = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
    if (webhook.secretEncrypted) {
      const secret = decryptSecret(webhook.secretEncrypted);
      const signature = String(req.headers['x-flowpro-signature'] ?? req.headers['x-hub-signature-256'] ?? '').replace(/^sha256=/, '');
      const timestamp = String(req.headers['x-flowpro-timestamp'] ?? '');
      if (timestamp && Math.abs(Date.now() - Number(timestamp) * 1000) > 300_000) return reply.code(401).send({ error: { code: 'REPLAY_DETECTED', message: 'Webhook timestamp is outside the replay window.' } });
      const valid = timingSafeEqualStr(signature, signHmac(secret, rawBody)) || (timestamp && timingSafeEqualStr(signature, signHmac(secret, `${timestamp}.${rawBody}`)));
      if (!signature || !valid) return reply.code(401).send({ error: { code: 'BAD_SIGNATURE', message: 'Webhook signature verification failed.' } });
    }
    const dedupeKey = String(req.headers['idempotency-key'] ?? req.headers['x-event-id'] ?? '');
    const eventId = dedupeKey ? `evt-${webhook.id}-${crypto.createHash('sha256').update(dedupeKey).digest('hex').slice(0, 24)}` : uid('evt');
    const existing = await this.store.get('webhookEvents', eventId);
    if (existing) return reply.send({ ok: true, deduplicated: true, eventId: existing.id });
    const event = { id: eventId, workspaceId: 'ws-demo', webhookId: webhook.id, workflowId: webhook.workflowId, direction: 'incoming', dedupeKey: dedupeKey || null,
      payload: req.body ?? {}, query: req.query, receivedAt: iso(), status: 'received' };
    const inserted = this.store.insertIfAbsent ? await this.store.insertIfAbsent('webhookEvents', event) : true;
    if (!inserted) return reply.send({ ok: true, deduplicated: true, eventId });
    let executionId: string | null = null;
    if (webhook.workflowId) {
      const workflow = await this.store.get<any>('workflows', webhook.workflowId);
      if (workflow) {
        executionId = `exec-${event.id}`;
        const execution = { id: executionId, displayId: `#wh_${event.id.slice(-6)}`, workspaceId: 'ws-demo', workflowId: workflow.id, workflowName: workflow.name,
          status: 'pending', startedAt: new Date().toLocaleString(), startedAtIso: iso(), durationSec: 0, stepsCompleted: 0, totalSteps: workflow.definition?.nodes?.length ?? 0,
          errorsCount: 0, trigger: 'Webhook', logs: [], inputData: { ...(typeof req.body === 'object' ? req.body : { body: req.body }), _query: req.query, _webhookEventId: event.id }, outputData: {} };
        await this.store.upsert('executions', execution);
        await this.queue.enqueue({ id: `job-${event.id}`, type: 'execute-workflow', executionId, status: 'pending', attempts: 0, maxAttempts: 3, createdAt: iso() });
      }
    }
    event.status = executionId ? 'queued' : 'received'; await this.store.upsert('webhookEvents', event);
    this.broadcast('webhook', { webhookId: webhook.id, eventId: event.id, executionId });
    return reply.code(202).send({ ok: true, eventId: event.id, executionId, accepted: true });
  }

  async dispatch(id: string, payload: any = {}) {
    const webhook = await this.store.get<any>('webhooks', id); if (!webhook) throw new Error('Webhook not found');
    if (!webhook.active) throw new Error('Webhook is inactive');
    if (webhook.direction !== 'outgoing' || !webhook.url) throw new Error('Outgoing webhook URL is not configured');
    const eventId = uid('evt-out'); const timestamp = Math.floor(Date.now() / 1000).toString();
    const rawBody = JSON.stringify(payload ?? {}); const secret = webhook.secretEncrypted ? decryptSecret(webhook.secretEncrypted) : null;
    const headers: Record<string, string> = { 'content-type': 'application/json', 'x-event-id': eventId, 'x-flowpro-timestamp': timestamp };
    if (secret) headers['x-flowpro-signature'] = signHmac(secret, rawBody);
    const started = Date.now(); let lastError = 'Delivery failed';
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await safeFetch(webhook.url, { method: webhook.method === 'GET' ? 'POST' : webhook.method, headers, body: rawBody, timeoutMs: 15_000, maxResponseBytes: config.maxResponseBytes });
        const text = await response.text(); let data: any; try { data = JSON.parse(text); } catch { data = text; }
        const event = { id: eventId, workspaceId: 'ws-demo', webhookId: webhook.id, direction: 'outgoing', payload, responseStatus: response.status,
          response: redactSecrets(data), status: response.ok ? 'delivered' : 'failed', receivedAt: iso(), durationMs: Date.now() - started, attempts: attempt + 1 };
        await this.store.upsert('webhookEvents', event);
        if (!response.ok) { lastError = `HTTP ${response.status}`; if (attempt < 2 && (response.status === 429 || response.status >= 500)) continue; }
        else return { ok: true, live: true, eventId, status: response.status, delivery: event };
      } catch (error) { lastError = errorMessage(error); if (attempt < 2) continue; }
    }
    const event = { id: eventId, workspaceId: 'ws-demo', webhookId: webhook.id, direction: 'outgoing', payload, status: 'failed', error: redactSecrets(lastError), receivedAt: iso(), durationMs: Date.now() - started, attempts: 3 };
    await this.store.upsert('webhookEvents', event); this.broadcast('webhook', { webhookId: id, eventId, status: 'failed' });
    const error: any = new Error(lastError); error.statusCode = 502; throw error;
  }
}
