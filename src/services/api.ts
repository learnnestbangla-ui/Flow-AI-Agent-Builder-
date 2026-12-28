/**
 * FlowPro API client. Same-origin by default (Vite dev proxy /api -> backend:8787,
 * or reverse-proxy in production). Set VITE_API_BASE_URL to call a deployed backend.
 * Every function throws on HTTP/network error so callers can fall back to the
 * bundled mock data and show an honest error instead of fake success.
 */
import type { AgentItem, ApiKeyItem, ExecutionItem, IntegrationItem, NodeLibraryItem, NotificationItem, TemplateItem, WorkflowItem } from '../types/flowpro';

const BASE = ((import.meta as any).env?.VITE_API_BASE_URL as string | undefined) ?? '';

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) }, ...init });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message ?? `API ${res.status} ${path}`);
  return data as T;
}
const unwrapList = (r: any): any[] => (Array.isArray(r) ? r : r?.data ?? []);

export const toWorkflow = (w: any): WorkflowItem => ({
  id: w.id, name: w.name, description: w.description ?? '', iconKey: w.iconKey ?? 'sparkles', color: w.color ?? '#8950F5', bg: w.bg ?? '#F0E9FF',
  active: Boolean(w.active), lastRun: w.lastRun ?? 'Never', executions: w.executions ?? 0, successRate: w.successRate ?? null,
  nodesCount: w.nodesCount ?? w.definition?.nodes?.length ?? 0, tags: w.tags ?? [], updatedAt: w.updatedAt ?? 'Just now', folder: w.folder ?? 'General',
});
export const toAgent = (a: any): AgentItem => ({ ...a });
export const toIntegration = (i: any): IntegrationItem => ({
  id: i.id, name: i.name, description: i.description ?? '', categories: i.categories ?? [], iconKey: i.iconKey ?? 'http', color: i.color ?? '#438CEB', bg: i.bg ?? '#EBF3FE',
  connected: Boolean(i.connected) && i.mode !== 'demo', status: i.status, mode: i.mode, authType: i.authType ?? 'apikey', permissions: i.permissions ?? [], accountLabel: i.accountLabel, lastSynced: i.lastSynced,
});
const execIdMap = new Map<string, string>();
export const toExecution = (e: any): ExecutionItem => {
  const displayId = e.displayId ?? e.id;
  execIdMap.set(displayId, e.id); execIdMap.set(e.id, e.id);
  const status = e.status === 'pending' ? 'waiting' : e.status === 'cancelled' ? 'failed' : e.status;
  return { id: displayId, workflowId: e.workflowId, workflowName: e.workflowName, status, startedAt: e.startedAt ?? '', startedAtIso: e.startedAtIso, durationSec: e.durationSec ?? 0, stepsCompleted: e.stepsCompleted ?? 0, totalSteps: e.totalSteps ?? 0, errorsCount: e.errorsCount ?? 0, trigger: e.trigger ?? 'Manual', logs: (e.logs ?? []).map((l: any) => ({ time: l.time, node: l.node, message: l.message, status: l.status === 'pending' ? 'waiting' : l.status, durationMs: l.durationMs ?? 0 })), inputData: e.inputData ?? {}, outputData: e.outputData ?? {}, errorMessage: e.errorMessage };
};
export const resolveExecutionId = (id: string) => execIdMap.get(id) ?? id;
export const toTemplate = (t: any): TemplateItem => ({ id: t.id, name: t.name, description: t.description ?? '', category: t.category, iconKey: t.iconKey ?? 'sparkles', color: t.color ?? '#8950F5', bg: t.bg ?? '#F0E9FF', uses: t.uses ?? 0, rating: t.rating ?? 5, steps: t.steps ?? [], features: t.features ?? [], favorite: t.favorite, mine: t.mine, recent: t.recent });
export const toApiKey = (k: any): ApiKeyItem => ({ id: k.id, name: k.name, prefix: k.prefix, scope: k.scope, status: k.status, createdAt: k.createdAt, lastUsed: k.lastUsed });
export const toNode = (n: any): NodeLibraryItem => ({ id: n.id, name: n.name, subtitle: n.subtitle, category: n.category, iconKey: n.iconKey, color: n.color, bg: n.bg, description: n.description, inputs: n.inputs ?? [], outputs: n.outputs ?? [], configFields: n.configFields ?? [], favorite: n.favorite, recent: n.recent, custom: n.custom, executionCapability: n.executionCapability, capabilityLabel: n.capabilityLabel });

export async function bootstrap() {
  const [wfs, agents, integrations, executions, templates, apiKeys, notifications] = await Promise.all([
    req<any>('/api/v1/workflows?limit=100').catch(() => null),
    req<any>('/api/v1/agents?limit=100').catch(() => null),
    req<any>('/api/v1/integrations').catch(() => null),
    req<any>('/api/v1/executions?limit=100').catch(() => null),
    req<any>('/api/v1/templates?limit=100').catch(() => null),
    req<any>('/api/v1/api-keys').catch(() => null),
    req<any>('/api/v1/notifications').catch(() => null),
  ]);
  return {
    workflows: wfs ? unwrapList(wfs).map(toWorkflow) : null,
    agents: agents ? unwrapList(agents).map(toAgent) : null,
    integrations: integrations ? unwrapList(integrations).map(toIntegration) : null,
    executions: executions ? unwrapList(executions).map(toExecution) : null,
    templates: templates ? unwrapList(templates).map(toTemplate) : null,
    apiKeys: apiKeys ? unwrapList(apiKeys).map(toApiKey) : null,
    notifications: notifications ? unwrapList(notifications).map((n: any) => ({ ...n })) : null,
  };
}
export const refreshExecutions = async () => unwrapList(await req<any>('/api/v1/executions?limit=100')).map(toExecution);
export const getExecutionLogs = (id: string) => req<any>(`/api/v1/executions/${resolveExecutionId(id)}/logs`);
export const refreshWorkflows = async () => unwrapList(await req<any>('/api/v1/workflows?limit=100')).map(toWorkflow);

export const createWorkflow = async (name: string, description: string, definition?: Record<string, unknown>) => toWorkflow(await req<any>('/api/v1/workflows', { method: 'POST', body: JSON.stringify({ name, description, ...(definition ? { definition } : {}) }) }));
export const listWorkflows = async () => unwrapList(await req<any>('/api/v1/workflows?limit=200'));
export const exportWorkflow = async (id: string) => req<any>(`/api/v1/workflows/${id}/export`);
export const importWorkflow = async (definition: Record<string, unknown>, name?: string) => toWorkflow(await req<any>('/api/v1/workflows/import', { method: 'POST', body: JSON.stringify({ definition, ...(name ? { name } : {}) }) }));
export const patchWorkflow = (id: string, body: any) => req<any>(`/api/v1/workflows/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
export const deleteWorkflow = (id: string) => req(`/api/v1/workflows/${id}`, { method: 'DELETE' });
export const duplicateWorkflow = async (id: string) => toWorkflow(await req<any>(`/api/v1/workflows/${id}/duplicate`, { method: 'POST', body: '{}' }));
export const getWorkflow = (id: string) => req<any>(`/api/v1/workflows/${id}`);
export const executeWorkflow = (id: string, input: Record<string, unknown> = {}) => req<any>(`/api/v1/workflows/${id}/execute`, { method: 'POST', body: JSON.stringify({ input }) });
export const importTemplate = async (templateId: string) => toWorkflow(await req<any>(`/api/v1/templates/${templateId}/import`, { method: 'POST', body: '{}' }));
export const createTemplate = async (input: Record<string, unknown>) => toTemplate(await req<any>('/api/v1/templates', { method: 'POST', body: JSON.stringify(input) }));

let agentSaveTimer: ReturnType<typeof setTimeout> | null = null;
let agentSavePending: { promise: Promise<void>; resolve: () => void; reject: (error: Error) => void } | null = null;
export function saveAgentDebounced(agent: AgentItem): Promise<void> {
  if (agentSaveTimer) clearTimeout(agentSaveTimer);
  if (!agentSavePending) {
    let resolve!: () => void; let reject!: (error: Error) => void;
    const promise = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
    agentSavePending = { promise, resolve, reject };
  }
  const pending = agentSavePending;
  agentSaveTimer = setTimeout(() => {
    agentSavePending = null; agentSaveTimer = null;
    void req(`/api/v1/agents/${agent.id}`, { method: 'PATCH', body: JSON.stringify(agent) }).then(pending.resolve).catch(pending.reject);
  }, 600);
  return pending.promise;
}
export const createAgent = async (name: string, model: string, description: string) => toAgent(await req<any>('/api/v1/agents', { method: 'POST', body: JSON.stringify({ name, model, description }) }));
export const deleteAgent = (id: string) => req(`/api/v1/agents/${id}`, { method: 'DELETE' });
export const testAgent = (id: string, prompt: string) => req<{ reply: string; mode: string; provider: string }>(`/api/v1/agents/${id}/test`, { method: 'POST', body: JSON.stringify({ prompt }) });

export const connectIntegration = (id: string, credential?: string) => req<any>(`/api/v1/integrations/${id}/connect`, { method: 'POST', body: JSON.stringify(credential ? { credential } : {}) });
export const disconnectIntegration = (id: string) => req<any>(`/api/v1/integrations/${id}/disconnect`, { method: 'POST', body: '{}' });

export const createApiKey = async (name: string, scope: string): Promise<ApiKeyItem & { apiKey?: string; warning?: string }> => {
  const response = await req<any>('/api/v1/api-keys', { method: 'POST', body: JSON.stringify({ name, scope }) });
  return { ...toApiKey(response), apiKey: response.apiKey, warning: response.warning };
};
export const deleteApiKey = (id: string) => req(`/api/v1/api-keys/${id}`, { method: 'DELETE' });

export const retryExecution = (displayId: string) => req<any>(`/api/v1/executions/${resolveExecutionId(displayId)}/retry`, { method: 'POST', body: '{}' });
export const cancelExecution = (displayId: string) => req<any>(`/api/v1/executions/${resolveExecutionId(displayId)}/cancel`, { method: 'POST', body: '{}' });
export const markNotificationsRead = () => req('/api/v1/notifications/read-all', { method: 'POST', body: '{}' });
export const setDemoPlan = (plan: string) => req<any>('/api/v1/billing/subscribe', { method: 'POST', body: JSON.stringify({ plan }) });
export const toggleTemplateFavorite = (id: string) => req<any>(`/api/v1/templates/${id}/favorite`, { method: 'POST', body: '{}' });
export const listNodes = async () => unwrapList(await req<any>('/api/v1/nodes?limit=200')).map(toNode);
export const getAnalytics = () => req<any>('/api/v1/analytics');
export const getAdmin = () => req<any>('/api/v1/admin');
export const getAuditLogs = () => req<any>('/api/v1/admin/audit-logs?limit=100').then(unwrapList);
export const listKnowledgeDocuments = () => req<any[]>('/api/v1/knowledge/documents');
export const indexKnowledgeDocument = (input: Record<string, unknown>) => req<any>('/api/v1/knowledge/documents', { method: 'POST', body: JSON.stringify(input) });
export const searchKnowledge = (query: string, limit = 5) => req<any>('/api/v1/knowledge/search', { method: 'POST', body: JSON.stringify({ query, limit }) });
export const retrieveAgentKnowledge = (agentId: string, query: string) => req<any>(`/api/v1/agents/${agentId}/knowledge/retrieve`, { method: 'POST', body: JSON.stringify({ query }) });

export const listMcpServers = () => req<any[]>('/api/v1/mcp/servers');
export const createMcpServer = (input: Record<string, unknown>) => req<any>('/api/v1/mcp/servers', { method: 'POST', body: JSON.stringify(input) });
export const connectMcpServer = (id: string) => req<any>(`/api/v1/mcp/servers/${id}/connect`, { method: 'POST', body: '{}' });
export const discoverMcpServer = (id: string) => req<any>(`/api/v1/mcp/servers/${id}/discover`, { method: 'POST', body: '{}' });
export const deleteMcpServer = (id: string) => req<any>(`/api/v1/mcp/servers/${id}`, { method: 'DELETE' });
export const listMcpTools = (id: string) => req<any[]>(`/api/v1/mcp/servers/${id}/tools`);
export const listOAuthProviders = () => req<any[]>('/api/v1/oauth/providers');
export const listOAuthConnections = () => req<any[]>('/api/v1/oauth/connections');
export const startOAuth = (input: Record<string, unknown>) => req<any>('/api/v1/oauth/authorize', { method: 'POST', body: JSON.stringify(input) });
export const testOAuthConnection = (id: string) => req<any>(`/api/v1/oauth/connections/${id}/test`, { method: 'POST', body: '{}' });
export const revokeOAuthConnection = (id: string) => req<any>(`/api/v1/oauth/connections/${id}/revoke`, { method: 'POST', body: '{}' });
export const listCustomApis = () => req<any[]>('/api/v1/custom-apis');
export const saveCustomApi = (input: Record<string, unknown>, id?: string) => req<any>(`/api/v1/custom-apis${id ? `/${id}` : ''}`, { method: id ? 'PATCH' : 'POST', body: JSON.stringify(input) });
export const deleteCustomApi = (id: string) => req<any>(`/api/v1/custom-apis/${id}`, { method: 'DELETE' });
export const executeCustomApi = (id: string, input: Record<string, unknown> = {}) => req<any>(`/api/v1/custom-apis/${id}/execute`, { method: 'POST', body: JSON.stringify({ input }) });
export const listWebhooks = () => req<any[]>('/api/v1/webhooks');
export const createWebhook = (input: Record<string, unknown>) => req<any>('/api/v1/webhooks', { method: 'POST', body: JSON.stringify(input) });
export const updateWebhook = (id: string, input: Record<string, unknown>) => req<any>(`/api/v1/webhooks/${id}`, { method: 'PATCH', body: JSON.stringify(input) });
export const deleteWebhook = (id: string) => req<any>(`/api/v1/webhooks/${id}`, { method: 'DELETE' });
export const dispatchWebhook = (id: string, payload: Record<string, unknown> = {}) => req<any>(`/api/v1/webhooks/${id}/dispatch`, { method: 'POST', body: JSON.stringify({ payload }) });
export const listWebhookEvents = (id: string) => req<any[]>(`/api/v1/webhooks/${id}/events`);

/** SSE subscription with browser-native reconnection. Returns unsubscribe. */
export function subscribeEvents(onExecution: () => void): () => void {
  try {
    const es = new EventSource(`${BASE}/api/v1/events`);
    const handler = () => onExecution();
    es.addEventListener('execution', handler);
    es.addEventListener('webhook', handler);
    return () => { es.removeEventListener('execution', handler); es.close(); };
  } catch { return () => {}; }
}
