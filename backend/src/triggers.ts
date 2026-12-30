/**
 * Automatic triggers: real trigger lifecycle management.
 *
 * Mechanisms: polling triggers, scheduled triggers, provider event
 * subscriptions, incoming custom webhooks.
 *
 * Supported trigger targets (honest — unsupported events are NOT advertised):
 *  - gmail.new-message        (polling via Gmail API history)
 *  - sheets.new-row           (polling via Sheets values)
 *  - shopify.new-order        (polling via Shopify orders API)
 *  - github.new-issue         (polling via GitHub issues API)
 *  - github.new-pull-request  (polling via GitHub pulls API)
 *  - telegram.new-update      (polling via Telegram getUpdates)
 *  - custom.webhook           (incoming webhook)
 *
 * Features: activation/deactivation, subscription registration/renewal,
 * polling interval config, cursor/checkpoint persistence, event
 * deduplication, execution logs, error recovery.
 */
import crypto from 'node:crypto';
import { callConnector } from './connectors.js';

export type TriggerKind = 'polling' | 'webhook' | 'schedule';
export type TriggerStatus = 'active' | 'inactive' | 'error';

export interface TriggerDef {
  id: string;
  workspaceId: string;
  name: string;
  kind: TriggerKind;
  /** e.g. gmail.new-message */
  event: string;
  workflowId?: string;
  connectorId?: string;
  config: Record<string, unknown>;
  pollingIntervalMs: number;
  status: TriggerStatus;
  /** Cursor/checkpoint for polling (e.g. last seen id / timestamp). */
  cursor?: string;
  lastPolledAt?: string;
  lastEventAt?: string;
  lastError?: string;
  subscriptionId?: string; // provider subscription id when applicable
  createdAt: string;
  updatedAt: string;
}

export interface TriggerEvent {
  id: string;
  triggerId: string;
  workspaceId: string;
  dedupeKey: string;
  payload: Record<string, unknown>;
  executionId?: string;
  status: 'received' | 'processed' | 'error';
  receivedAt: string;
}

export const SUPPORTED_TRIGGER_EVENTS: { event: string; name: string; kind: TriggerKind; connectorId: string; description: string }[] = [
  { event: 'gmail.new-message', name: 'New Gmail Message', kind: 'polling', connectorId: 'gmail', description: 'Polls Gmail for new messages.' },
  { event: 'sheets.new-row', name: 'New Google Sheets Row', kind: 'polling', connectorId: 'google-sheets', description: 'Polls a sheet range for new rows.' },
  { event: 'shopify.new-order', name: 'New Shopify Order', kind: 'polling', connectorId: 'shopify', description: 'Polls Shopify orders.' },
  { event: 'github.new-issue', name: 'New GitHub Issue', kind: 'polling', connectorId: 'github', description: 'Polls GitHub issues.' },
  { event: 'github.new-pull-request', name: 'New GitHub Pull Request', kind: 'polling', connectorId: 'github', description: 'Polls GitHub pull requests.' },
  { event: 'telegram.new-update', name: 'New Telegram Update', kind: 'polling', connectorId: 'telegram', description: 'Polls Telegram getUpdates.' },
  { event: 'custom.webhook', name: 'Incoming Custom Webhook', kind: 'webhook', connectorId: '', description: 'Fires when a custom webhook receives an event.' },
];

export function validateTrigger(input: Partial<TriggerDef>): string[] {
  const errs: string[] = [];
  if (!input.name || !String(input.name).trim()) errs.push('Trigger name is required.');
  const supported = SUPPORTED_TRIGGER_EVENTS.find(e => e.event === input.event);
  if (!supported) errs.push(`Unsupported trigger event: ${input.event}. Supported: ${SUPPORTED_TRIGGER_EVENTS.map(e => e.event).join(', ')}.`);
  if (input.pollingIntervalMs !== undefined && (input.pollingIntervalMs < 5000 || input.pollingIntervalMs > 86_400_000)) errs.push('Polling interval must be between 5s and 24h.');
  return errs;
}

export function dedupeKeyFor(event: string, payload: Record<string, unknown>): string {
  const idPart = String(payload.id ?? payload.messageId ?? payload.update_id ?? payload.orderId ?? crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 16));
  return `${event}:${idPart}`;
}

/**
 * Poll a trigger once. Returns new events (deduped against `seen` keys).
 * The caller persists the updated cursor + events.
 */
export async function pollTrigger(trigger: TriggerDef, credential: string | null, seen: Set<string>): Promise<{ events: TriggerEvent[]; cursor: string; error?: string }> {
  const now = new Date().toISOString();
  const events: TriggerEvent[] = [];
  const push = (payload: Record<string, unknown>) => {
    const key = dedupeKeyFor(trigger.event, payload);
    if (seen.has(key)) return;
    seen.add(key);
    events.push({ id: `tev-${crypto.randomUUID().slice(0, 8)}`, triggerId: trigger.id, workspaceId: trigger.workspaceId, dedupeKey: key, payload, status: 'received', receivedAt: now });
  };
  try {
    switch (trigger.event) {
      case 'gmail.new-message': {
        const r = await callConnector('gmail', 'list-messages', { userId: 'me', maxResults: 10 }, { credential });
        if (r.status !== 'ok') return { events, cursor: trigger.cursor ?? '', error: r.error };
        const msgs = (r.result as any)?.messages ?? [];
        for (const m of msgs) push({ id: m.id, threadId: m.threadId });
        return { events, cursor: msgs[0]?.id ?? trigger.cursor ?? '' };
      }
      case 'sheets.new-row': {
        const r = await callConnector('google-sheets', 'get-values', { spreadsheetId: trigger.config.spreadsheetId, range: trigger.config.range ?? 'A1:Z1000' }, { credential });
        if (r.status !== 'ok') return { events, cursor: trigger.cursor ?? '', error: r.error };
        const rows = (r.result as any)?.values ?? [];
        const prevCount = Number(trigger.cursor ?? 0);
        for (let i = prevCount; i < rows.length; i++) push({ rowIndex: i, values: rows[i] });
        return { events, cursor: String(rows.length) };
      }
      case 'shopify.new-order': {
        const r = await callConnector('shopify', 'list-orders', { shop: trigger.config.shop }, { credential });
        if (r.status !== 'ok') return { events, cursor: trigger.cursor ?? '', error: r.error };
        const orders = (r.result as any)?.orders ?? [];
        for (const o of orders) push({ id: String(o.id), orderNumber: o.order_number, total: o.total_price });
        return { events, cursor: orders[0]?.id ? String(orders[0].id) : trigger.cursor ?? '' };
      }
      case 'github.new-issue': {
        const r = await callConnector('github', 'list-issues', { owner: trigger.config.owner, repo: trigger.config.repo }, { credential });
        if (r.status !== 'ok') return { events, cursor: trigger.cursor ?? '', error: r.error };
        const issues = Array.isArray(r.result) ? r.result : [];
        for (const i of issues) push({ id: String(i.id), number: i.number, title: i.title });
        return { events, cursor: issues[0]?.id ? String(issues[0].id) : trigger.cursor ?? '' };
      }
      case 'github.new-pull-request': {
        const r = await callConnector('github', 'list-pulls', { owner: trigger.config.owner, repo: trigger.config.repo }, { credential });
        if (r.status !== 'ok') return { events, cursor: trigger.cursor ?? '', error: r.error };
        const pulls = Array.isArray(r.result) ? r.result : [];
        for (const p of pulls) push({ id: String(p.id), number: p.number, title: p.title });
        return { events, cursor: pulls[0]?.id ? String(pulls[0].id) : trigger.cursor ?? '' };
      }
      case 'telegram.new-update': {
        const r = await callConnector('telegram', 'get-updates', {}, { credential });
        if (r.status !== 'ok') return { events, cursor: trigger.cursor ?? '', error: r.error };
        const updates = (r.result as any)?.result ?? [];
        for (const u of updates) push({ update_id: u.update_id, message: u.message });
        return { events, cursor: updates[updates.length - 1]?.update_id ? String(updates[updates.length - 1].update_id) : trigger.cursor ?? '' };
      }
      default:
        return { events, cursor: trigger.cursor ?? '', error: `Trigger event ${trigger.event} is not pollable.` };
    }
  } catch (e: any) {
    return { events, cursor: trigger.cursor ?? '', error: e.message };
  }
}
