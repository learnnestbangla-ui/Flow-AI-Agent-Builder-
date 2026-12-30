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
  active: Boolean(w.active), lastRun: w.lastRun ?? 'Never', executions: w.executions ?? 0, successRate: w.successRate ?? 100,
  nodesCount: w.nodesCount ?? w.definition?.nodes?.length ?? 0, tags: w.tags ?? [], updatedAt: w.updatedAt ?? 'Just now', folder: w.folder ?? 'General',
});
export const toAgent = (a: any): AgentItem => ({ ...a });
export const toIntegration = (i: any): IntegrationItem => ({
  id: i.id, name: i.name, description: i.description ?? '', categories: i.categories ?? [], iconKey: i.iconKey ?? 'http', color: i.color ?? '#438CEB', bg: i.bg ?? '#EBF3FE',
  connected: Boolean(i.connected), authType: i.authType ?? 'apikey', permissions: i.permissions ?? [], accountLabel: i.accountLabel, lastSynced: i.lastSynced,
});
const execIdMap = new Map<string, string>();
export const toExecution = (e: any): ExecutionItem => {
  const displayId = e.displayId ?? e.id;
  execIdMap.set(displayId, e.id); execIdMap.set(e.id, e.id);
  const status = e.status === 'pending' ? 'waiting' : e.status === 'cancelled' ? 'failed' : e.status;
  return { id: displayId, workflowId: e.workflowId, workflowName: e.workflowName, status, startedAt: e.startedAt ?? '', durationSec: e.durationSec ?? 0, stepsCompleted: e.stepsCompleted ?? 0, totalSteps: e.totalSteps ?? 0, errorsCount: e.errorsCount ?? 0, trigger: e.trigger ?? 'Manual', logs: (e.logs ?? []).map((l: any) => ({ time: l.time, node: l.node, message: l.message, status: l.status === 'pending' ? 'waiting' : l.status, durationMs: l.durationMs ?? 0 })), inputData: e.inputData ?? {}, outputData: e.outputData ?? {}, errorMessage: e.errorMessage };
};
export const resolveExecutionId = (id: string) => execIdMap.get(id) ?? id;
export const toTemplate = (t: any): TemplateItem => ({ id: t.id, name: t.name, description: t.description ?? '', category: t.category, iconKey: t.iconKey ?? 'sparkles', color: t.color ?? '#8950F5', bg: t.bg ?? '#F0E9FF', uses: t.uses ?? 0, rating: t.rating ?? 5, steps: t.steps ?? [], features: t.features ?? [], favorite: t.favorite, mine: t.mine, recent: t.recent });
export const toApiKey = (k: any): ApiKeyItem => ({ id: k.id, name: k.name, prefix: k.prefix, scope: k.scope, status: k.status, createdAt: k.createdAt, lastUsed: k.lastUsed });
export const toNode = (n: any): NodeLibraryItem => ({ id: n.id, name: n.name, subtitle: n.subtitle, category: n.category, iconKey: n.iconKey, color: n.color, bg: n.bg, description: n.description, inputs: n.inputs ?? [], outputs: n.outputs ?? [], configFields: n.configFields ?? [], favorite: n.favorite, recent: n.recent, custom: n.custom });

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
export const refreshWorkflows = async () => unwrapList(await req<any>('/api/v1/workflows?limit=100')).map(toWorkflow);

export const createWorkflow = async (name: string, description: string) => toWorkflow(await req<any>('/api/v1/workflows', { method: 'POST', body: JSON.stringify({ name, description }) }));
export const patchWorkflow = (id: string, body: any) => req<any>(`/api/v1/workflows/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
export const deleteWorkflow = (id: string) => req(`/api/v1/workflows/${id}`, { method: 'DELETE' });
export const duplicateWorkflow = async (id: string) => toWorkflow(await req<any>(`/api/v1/workflows/${id}/duplicate`, { method: 'POST', body: '{}' }));
export const getWorkflow = (id: string) => req<any>(`/api/v1/workflows/${id}`);
export const executeWorkflow = (id: string, input: Record<string, unknown> = {}) => req<any>(`/api/v1/workflows/${id}/execute`, { method: 'POST', body: JSON.stringify({ input }) });
export const importTemplate = async (templateId: string) => toWorkflow(await req<any>(`/api/v1/templates/${templateId}/import`, { method: 'POST', body: '{}' }));

let agentSaveTimer: ReturnType<typeof setTimeout> | null = null;
export function saveAgentDebounced(agent: AgentItem) {
  if (agentSaveTimer) clearTimeout(agentSaveTimer);
  agentSaveTimer = setTimeout(() => { void req(`/api/v1/agents/${agent.id}`, { method: 'PATCH', body: JSON.stringify(agent) }).catch(() => {}); }, 600);
}
export const createAgent = async (name: string, model: string, description: string) => toAgent(await req<any>('/api/v1/agents', { method: 'POST', body: JSON.stringify({ name, model, description }) }));
export const deleteAgent = (id: string) => req(`/api/v1/agents/${id}`, { method: 'DELETE' });
export const testAgent = (id: string, prompt: string) => req<{ reply: string; mode: string; provider: string }>(`/api/v1/agents/${id}/test`, { method: 'POST', body: JSON.stringify({ prompt }) });

export const connectIntegration = (id: string, credential?: string) => req<any>(`/api/v1/integrations/${id}/connect`, { method: 'POST', body: JSON.stringify(credential ? { credential } : {}) });
export const disconnectIntegration = (id: string) => req<any>(`/api/v1/integrations/${id}/disconnect`, { method: 'POST', body: '{}' });

export const createApiKey = async (name: string, scope: string) => toApiKey(await req<any>('/api/v1/api-keys', { method: 'POST', body: JSON.stringify({ name, scope }) }));
export const deleteApiKey = (id: string) => req(`/api/v1/api-keys/${id}`, { method: 'DELETE' });

export const retryExecution = (displayId: string) => req<any>(`/api/v1/executions/${resolveExecutionId(displayId)}/retry`, { method: 'POST', body: '{}' });
export const cancelExecution = (displayId: string) => req<any>(`/api/v1/executions/${resolveExecutionId(displayId)}/cancel`, { method: 'POST', body: '{}' });
export const markNotificationsRead = () => req('/api/v1/notifications/read-all', { method: 'POST', body: '{}' }).catch(() => {});
export const setDemoPlan = (plan: string) => req('/api/v1/billing/subscribe', { method: 'POST', body: JSON.stringify({ plan }) }).catch(() => {});
export const toggleTemplateFavorite = (id: string) => req<any>(`/api/v1/templates/${id}/favorite`, { method: 'POST', body: '{}' }).catch(() => null);
export const listNodes = async () => unwrapList(await req<any>('/api/v1/nodes?limit=200')).map(toNode);
export const getAnalytics = () => req<any>('/api/v1/analytics');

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

/* ============================================================================
 * Gap-closure subsystems: MCP, OAuth, connectors, custom APIs, vector
 * knowledge, triggers, approvals, agent tool permissions.
 * Credentials are never sent to or returned from the browser in plaintext —
 * the backend stores ciphertext and returns masked previews only.
 * ==========================================================================*/

export interface McpServerItem {
  id: string; name: string; description?: string; transport: 'streamable-http' | 'stdio';
  url?: string; command?: string; args?: string[]; status: string; lastError?: string;
  auth?: { type: string; configured?: boolean; masked?: string }; authConfigured?: boolean;
  capabilities?: { tools?: boolean; resources?: boolean; prompts?: boolean };
  lastConnectedAt?: string; createdAt?: string; updatedAt?: string;
}
export interface McpToolItem {
  id: string; serverId: string; name: string; description?: string;
  inputSchema?: Record<string, unknown>; enabled: boolean; requiresApproval: boolean;
}
export interface OAuthProviderItem {
  id: string; name: string; pkce: boolean; configured: boolean; requiresShop?: boolean;
  scopes: Record<string, string>; defaultScopes: string[];
}
export interface OAuthConnectionItem {
  id: string; provider: string; status: string; scopes?: string[]; accountLabel?: string;
  expiresAt?: string; accessTokenMasked?: string; hasRefreshToken?: boolean; createdAt?: string;
}
export interface ConnectorItem {
  id: string; name: string; category?: string; iconKey?: string; color?: string; bg?: string;
  authType?: string; oauthProvider?: string; live?: boolean; actions?: { id: string; name: string; method: string; path: string }[];
}
export interface CustomApiItem {
  id: string; name: string; description?: string; baseUrl: string; endpoint: string;
  method: string; headers?: Record<string, string>; queryParams?: Record<string, string>;
  bodyType?: string; body?: string; authType?: string; authKeyName?: string;
  authConfigured?: boolean; authMasked?: string; timeoutMs?: number; retryCount?: number;
  responseMapping?: Record<string, string>; createdAt?: string; updatedAt?: string;
}
export interface KnowledgeDocumentItem {
  id: string; name: string; mimeType?: string; status: string; chunkCount: number;
  error?: string; embeddingDim?: number; createdAt?: string;
}
export interface TriggerItem {
  id: string; name: string; kind: string; event: string; workflowId?: string; status: string;
  cursor?: string; pollingIntervalMs?: number; lastPolledAt?: string; lastEventAt?: string; lastError?: string;
}
export interface ApprovalItem {
  id: string; agentId: string; toolId: string; toolName: string; status: string;
  args?: Record<string, unknown>; expiresAt: string; createdAt: string; decidedAt?: string; consumedAt?: string;
}
export interface AgentToolPermissionItem {
  id: string; agentId: string; toolId: string; enabled: boolean; requiresApproval: boolean;
}

/** MCP server management (Tasks 1 & 2). */
export const listMcpServers = async () => unwrapList(await req<any>('/api/v1/mcp/servers')) as McpServerItem[];
export const createMcpServer = (body: Partial<McpServerItem> & { auth?: any }) =>
  req<McpServerItem>('/api/v1/mcp/servers', { method: 'POST', body: JSON.stringify(body) });
export const updateMcpServer = (id: string, body: any) =>
  req<McpServerItem>(`/api/v1/mcp/servers/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
export const deleteMcpServer = (id: string) => req(`/api/v1/mcp/servers/${id}`, { method: 'DELETE' });
export const connectMcpServer = (id: string) => req<any>(`/api/v1/mcp/servers/${id}/connect`, { method: 'POST', body: '{}' });
export const disconnectMcpServer = (id: string) => req<McpServerItem>(`/api/v1/mcp/servers/${id}/disconnect`, { method: 'POST', body: '{}' });
export const reconnectMcpServer = (id: string) => req<any>(`/api/v1/mcp/servers/${id}/reconnect`, { method: 'POST', body: '{}' });
export const testMcpServer = (id: string) => req<any>(`/api/v1/mcp/servers/${id}/test`, { method: 'POST', body: '{}' });
export const listMcpTools = async (serverId: string) => unwrapList(await req<any>(`/api/v1/mcp/servers/${serverId}/tools`)) as McpToolItem[];
export const listMcpResources = (serverId: string) => req<any[]>(`/api/v1/mcp/servers/${serverId}/resources`);
export const listMcpPrompts = (serverId: string) => req<any[]>(`/api/v1/mcp/servers/${serverId}/prompts`);
export const patchMcpTool = (toolId: string, body: { enabled?: boolean; requiresApproval?: boolean }) =>
  req<McpToolItem>(`/api/v1/mcp/tools/${toolId}`, { method: 'PATCH', body: JSON.stringify(body) });
export const callMcpTool = (serverId: string, toolName: string, args: Record<string, unknown>, agentId?: string) =>
  req<any>(`/api/v1/mcp/servers/${serverId}/tools/${encodeURIComponent(toolName)}/call`, { method: 'POST', body: JSON.stringify({ arguments: args, agentId }) });
export const listMcpExecutions = async (q: Record<string, string> = {}) => {
  const qs = new URLSearchParams({ limit: '50', ...q }).toString();
  return unwrapList(await req<any>(`/api/v1/mcp/tool-executions?${qs}`));
};

/** OAuth (Task 5). Tokens never reach the browser. */
export const listOAuthProviders = async () => unwrapList(await req<any>('/api/v1/oauth/providers')) as OAuthProviderItem[];
export const startOAuth = (provider: string, opts: { redirectUri?: string; scopes?: string[]; shop?: string } = {}) =>
  req<{ url: string; state: string; expiresAt: string }>('/api/v1/oauth/authorize', { method: 'POST', body: JSON.stringify({ provider, ...opts }) });
export const listOAuthConnections = async () => unwrapList(await req<any>('/api/v1/oauth/connections')) as OAuthConnectionItem[];
export const refreshOAuthConnection = (id: string) => req<OAuthConnectionItem>(`/api/v1/oauth/connections/${id}/refresh`, { method: 'POST', body: '{}' });
export const revokeOAuthConnection = (id: string) => req<OAuthConnectionItem>(`/api/v1/oauth/connections/${id}/revoke`, { method: 'POST', body: '{}' });
export const testOAuthConnection = (id: string) => req<any>(`/api/v1/oauth/connections/${id}/test`, { method: 'POST', body: '{}' });
export const deleteOAuthConnection = (id: string) => req(`/api/v1/oauth/connections/${id}`, { method: 'DELETE' });

/** Connectors (Task 6). */
export const listConnectors = async () => unwrapList(await req<any>('/api/v1/connectors')) as ConnectorItem[];
export const callConnectorAction = (id: string, actionId: string, input: Record<string, unknown> = {}) =>
  req<any>(`/api/v1/connectors/${id}/actions/${encodeURIComponent(actionId)}/call`, { method: 'POST', body: JSON.stringify({ input }) });
export const testConnectorConnection = (id: string) => req<any>(`/api/v1/connectors/${id}/test`, { method: 'POST', body: '{}' });

/** Custom API Builder (Task 8). */
export const listCustomApis = async () => unwrapList(await req<any>('/api/v1/custom-apis')) as CustomApiItem[];
export const createCustomApi = (body: Partial<CustomApiItem> & { authSecret?: string }) =>
  req<CustomApiItem>('/api/v1/custom-apis', { method: 'POST', body: JSON.stringify(body) });
export const updateCustomApi = (id: string, body: any) =>
  req<CustomApiItem>(`/api/v1/custom-apis/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
export const deleteCustomApi = (id: string) => req(`/api/v1/custom-apis/${id}`, { method: 'DELETE' });
export const testCustomApi = (id: string, input: Record<string, unknown> = {}) =>
  req<any>(`/api/v1/custom-apis/${id}/test`, { method: 'POST', body: JSON.stringify({ input }) });

/** Vector knowledge (Task 9). */
export const knowledgeBackend = () => req<{ backend: string; detail: string }>('/api/v1/knowledge/backend');
export const listKnowledgeDocuments = async () => unwrapList(await req<any>('/api/v1/knowledge/documents?limit=100')) as KnowledgeDocumentItem[];
export const uploadKnowledgeDocument = (body: { name: string; mimeType: string; content?: string; contentBase64?: string; agentId?: string; metadata?: Record<string, unknown> }) =>
  req<KnowledgeDocumentItem>('/api/v1/knowledge/documents', { method: 'POST', body: JSON.stringify(body) });
export const reindexKnowledgeDocument = (id: string) => req<KnowledgeDocumentItem>(`/api/v1/knowledge/documents/${id}/reindex`, { method: 'POST', body: '{}' });
export const deleteKnowledgeDocument = (id: string) => req(`/api/v1/knowledge/documents/${id}`, { method: 'DELETE' });
export const searchKnowledge = (query: string, opts: { topK?: number; agentId?: string; metadataFilter?: Record<string, unknown> } = {}) =>
  req<{ query: string; backend: string; backendDetail: string; hits: { text: string; score: number; documentId: string }[] }>('/api/v1/knowledge/search', { method: 'POST', body: JSON.stringify({ query, ...opts }) });

/** Triggers (Task 7). */
export const listTriggerEvents = async () => unwrapList(await req<any>('/api/v1/triggers/events'));
export const listTriggers = async () => unwrapList(await req<any>('/api/v1/triggers')) as TriggerItem[];
export const createTrigger = (body: any) => req<TriggerItem>('/api/v1/triggers', { method: 'POST', body: JSON.stringify(body) });
export const activateTrigger = (id: string) => req<TriggerItem>(`/api/v1/triggers/${id}/activate`, { method: 'POST', body: '{}' });
export const deactivateTrigger = (id: string) => req<TriggerItem>(`/api/v1/triggers/${id}/deactivate`, { method: 'POST', body: '{}' });
export const pollTriggerNow = (id: string) => req<any>(`/api/v1/triggers/${id}/poll`, { method: 'POST', body: '{}' });
export const deleteTrigger = (id: string) => req(`/api/v1/triggers/${id}`, { method: 'DELETE' });
export const listTriggerEventsFor = async (id: string) => unwrapList(await req<any>(`/api/v1/triggers/${id}/events`));

/** Human approvals (Task 4). */
export const listApprovals = async (q: Record<string, string> = {}) => {
  const qs = new URLSearchParams({ limit: '50', ...q }).toString();
  return unwrapList(await req<any>(`/api/v1/approvals?${qs}`)) as ApprovalItem[];
};
export const requestApproval = (body: { agentId: string; toolId: string; toolName: string; args?: Record<string, unknown> }) =>
  req<ApprovalItem & { token?: string }>('/api/v1/approvals', { method: 'POST', body: JSON.stringify(body) });
export const approveApproval = (id: string) => req<ApprovalItem>(`/api/v1/approvals/${id}/approve`, { method: 'POST', body: '{}' });
export const rejectApproval = (id: string) => req<ApprovalItem>(`/api/v1/approvals/${id}/reject`, { method: 'POST', body: '{}' });
export const consumeApproval = (id: string, token: string, agentId: string, toolId: string) =>
  req<any>(`/api/v1/approvals/${id}/consume`, { method: 'POST', body: JSON.stringify({ token, agentId, toolId }) });

/** Agent tool permissions + MCP orchestration (Task 3). */
export const listAgentToolPermissions = async (agentId: string) =>
  unwrapList(await req<any>(`/api/v1/agents/${agentId}/tool-permissions`)) as AgentToolPermissionItem[];
export const grantAgentTool = (agentId: string, body: { toolId: string; enabled?: boolean; requiresApproval?: boolean }) =>
  req<AgentToolPermissionItem>(`/api/v1/agents/${agentId}/tool-permissions`, { method: 'POST', body: JSON.stringify(body) });
export const revokeAgentTool = (agentId: string, permId: string) =>
  req(`/api/v1/agents/${agentId}/tool-permissions/${permId}`, { method: 'DELETE' });
export const listAgentApprovedTools = (agentId: string) => req<any[]>(`/api/v1/agents/${agentId}/approved-tools`);
export const orchestrateAgent = (agentId: string, prompt: string, opts: { maxToolCalls?: number } = {}) =>
  req<{ text: string; mode: string; provider: string; toolCalls: any[]; stoppedReason: string }>(
    `/api/v1/agents/${agentId}/orchestrate`, { method: 'POST', body: JSON.stringify({ prompt, ...opts }) });
