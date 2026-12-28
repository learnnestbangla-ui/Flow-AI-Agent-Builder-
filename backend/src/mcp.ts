import crypto from 'node:crypto';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { Store } from './store.js';
import { config } from './config.js';
import { decryptSecret, encryptSecret, hashApiKey, redactSecrets, safeFetch } from './security.js';

export type McpTransportKind = 'streamable-http' | 'stdio';
export interface McpServerRecord {
  id: string; workspaceId: string; name: string; transport: McpTransportKind;
  url?: string; command?: string; args?: string[]; envEncrypted?: string | null; headersEncrypted?: string | null;
  status: 'disconnected' | 'connected' | 'error'; capabilities?: Record<string, any>; serverInfo?: Record<string, any>;
  lastConnectedAt?: string; lastError?: string; createdAt: string; updatedAt: string;
}
interface ActiveConnection { client: Client; transport: any; server: McpServerRecord; }

const id = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;
const stableId = (prefix: string, serverId: string, value: string) => `${prefix}-${serverId}-${crypto.createHash('sha256').update(value).digest('hex').slice(0, 12)}`;
const now = () => new Date().toISOString();
const publicServer = (s: McpServerRecord) => {
  const { envEncrypted, headersEncrypted, ...rest } = s as any;
  return { ...rest, args: Array.isArray(s.args) ? redactSecrets(s.args) : s.args, authentication: { configured: Boolean(headersEncrypted || envEncrypted) } };
};

function parseEncrypted(value: string | null | undefined, fallback: Record<string, any> = {}): Record<string, any> {
  if (!value) return fallback;
  try { const parsed = JSON.parse(decryptSecret(value)); return parsed && typeof parsed === 'object' ? parsed : fallback; }
  catch { throw new Error('Stored MCP credentials could not be decrypted. Reconfigure the server.'); }
}
function encryptedJson(value: Record<string, any> | undefined): string | null {
  return value && Object.keys(value).length ? encryptSecret(JSON.stringify(value)) : null;
}
function safeError(error: unknown): string {
  return redactSecrets({ message: error instanceof Error ? error.message : String(error) }).message as string;
}
function assertNoPrototypeKeys(value: any, depth = 0): void {
  if (depth > 12) throw new Error('Tool arguments are nested too deeply');
  if (Array.isArray(value)) { value.forEach((v) => assertNoPrototypeKeys(v, depth + 1)); return; }
  if (!value || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    if (['__proto__', 'prototype', 'constructor'].includes(key)) throw new Error(`Unsafe argument key: ${key}`);
    assertNoPrototypeKeys(child, depth + 1);
  }
}

/** Small JSON Schema validator for MCP input schemas (objects, arrays and scalar types). */
export function validateJsonArguments(schema: any, value: any): string[] {
  const errors: string[] = [];
  const check = (s: any, v: any, at: string): void => {
    if (!s || typeof s !== 'object') return;
    if (s.type) {
      const types = Array.isArray(s.type) ? s.type : [s.type];
      const actual = Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v;
      const valid = types.some((t: string) => t === actual || (t === 'integer' && actual === 'number' && Number.isInteger(v)) || (t === 'number' && actual === 'number'));
      if (!valid) { errors.push(`${at || 'arguments'} must be ${types.join(' or ')}`); return; }
    }
    if (s.enum && !s.enum.some((x: any) => JSON.stringify(x) === JSON.stringify(v))) errors.push(`${at || 'arguments'} is not an allowed value`);
    if (s.const !== undefined && JSON.stringify(s.const) !== JSON.stringify(v)) errors.push(`${at || 'arguments'} does not match the required constant`);
    if (typeof v === 'string') {
      if (s.minLength !== undefined && v.length < s.minLength) errors.push(`${at} is too short`);
      if (s.maxLength !== undefined && v.length > s.maxLength) errors.push(`${at} is too long`);
      if (s.pattern && !new RegExp(s.pattern).test(v)) errors.push(`${at} has an invalid format`);
    }
    if (typeof v === 'number') {
      if (s.minimum !== undefined && v < s.minimum) errors.push(`${at} is below the minimum`);
      if (s.maximum !== undefined && v > s.maximum) errors.push(`${at} is above the maximum`);
    }
    if (Array.isArray(v)) {
      if (s.minItems !== undefined && v.length < s.minItems) errors.push(`${at} has too few items`);
      if (s.maxItems !== undefined && v.length > s.maxItems) errors.push(`${at} has too many items`);
      if (s.items) v.forEach((item, i) => check(s.items, item, `${at}[${i}]`));
    }
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const obj = v as Record<string, any>;
      for (const key of s.required ?? []) if (!(key in obj)) errors.push(`${at ? `${at}.` : ''}${key} is required`);
      const properties = s.properties ?? {};
      for (const [key, child] of Object.entries(obj)) {
        if (properties[key]) check(properties[key], child, at ? `${at}.${key}` : key);
        else if (s.additionalProperties === false) errors.push(`${at ? `${at}.` : ''}${key} is not allowed`);
        else if (s.additionalProperties && typeof s.additionalProperties === 'object') check(s.additionalProperties, child, at ? `${at}.${key}` : key);
      }
    }
  };
  check(schema ?? {}, value, '');
  return errors;
}

export function normalizeMcpToolResult(result: any): Record<string, any> {
  const content = Array.isArray(result?.content) ? result.content : [];
  const text = content.filter((c: any) => c?.type === 'text').map((c: any) => c.text ?? '').join('\n');
  return { content, text, structuredContent: result?.structuredContent ?? null, isError: Boolean(result?.isError), mode: 'live' };
}

export class McpManager {
  private active = new Map<string, ActiveConnection>();
  constructor(private store: Store) {}

  async listServers() { return (await this.store.list<McpServerRecord>('mcpServers')).map(publicServer); }
  async getServer(serverId: string) { const server = await this.store.get<McpServerRecord>('mcpServers', serverId); return server ? publicServer(server) : null; }
  async createServer(input: any): Promise<McpServerRecord> {
    const name = String(input.name ?? '').trim();
    if (!name || name.length > 120) throw new Error('MCP server name is required (max 120 characters)');
    if ((await this.store.list<McpServerRecord>('mcpServers')).some((s) => s.workspaceId === (input.workspaceId ?? 'ws-demo') && s.name.toLowerCase() === name.toLowerCase())) throw new Error('An MCP server with this name already exists');
    const transport = input.transport === 'stdio' ? 'stdio' : input.transport === 'streamable-http' || input.transport === 'http' ? 'streamable-http' : null;
    if (!transport) throw new Error('Transport must be streamable-http or stdio');
    if (transport === 'streamable-http') {
      if (!input.url) throw new Error('A Streamable HTTP URL is required');
      // Validate before persisting; no connection is implied by registration.
      const { assertSafeOutboundUrl } = await import('./security.js');
      await assertSafeOutboundUrl(String(input.url));
    } else {
      if (!config.mcpStdioEnabled) throw new Error('Stdio MCP servers are disabled in this environment');
      const command = String(input.command ?? '');
      const allowed = (process.env.MCP_STDIO_ALLOWED_COMMANDS ?? '').split(',').map((x) => x.trim()).filter(Boolean);
      if (!command || !allowed.includes(path.basename(command))) throw new Error(`Stdio command is not allowed. Enable MCP_STDIO_ENABLED and set MCP_STDIO_ALLOWED_COMMANDS to permit: ${command || '(empty)'}`);
      if (!Array.isArray(input.args ?? []) || (input.args ?? []).some((a: any) => typeof a !== 'string')) throw new Error('Stdio args must be an array of strings');
      if (['-e', '--eval', '-p', '--print', '--input-type'].some((flag) => (input.args ?? []).includes(flag))) throw new Error('Inline script evaluation is not allowed for stdio MCP servers');
    }
    const server: McpServerRecord = {
      id: id('mcp'), workspaceId: input.workspaceId ?? 'ws-demo', name, transport,
      url: transport === 'streamable-http' ? String(input.url) : undefined,
      command: transport === 'stdio' ? String(input.command) : undefined,
      args: transport === 'stdio' ? input.args ?? [] : [],
      envEncrypted: transport === 'stdio' ? encryptedJson(input.env) : null,
      headersEncrypted: transport === 'streamable-http' ? encryptedJson(input.headers) : null,
      status: 'disconnected', capabilities: {}, createdAt: now(), updatedAt: now(),
    };
    await this.store.upsert('mcpServers', server);
    await this.log(server.id, 'info', 'MCP server registered; connection not yet verified');
    return publicServer(server) as McpServerRecord;
  }
  async updateServer(serverId: string, input: any): Promise<McpServerRecord> {
    const server = await this.store.get<McpServerRecord>('mcpServers', serverId);
    if (!server) throw new Error('MCP server not found');
    await this.disconnect(serverId);
    const next = { ...server, name: input.name?.trim() || server.name, updatedAt: now() };
    if (input.url !== undefined) next.url = String(input.url);
    if (input.command !== undefined) next.command = String(input.command);
    if (input.args !== undefined) next.args = input.args;
    if (input.headers !== undefined) next.headersEncrypted = encryptedJson(input.headers);
    if (input.env !== undefined) next.envEncrypted = encryptedJson(input.env);
    if (input.transport !== undefined && input.transport !== server.transport) throw new Error('Changing transport requires deleting and re-adding the server');
    if (next.transport === 'streamable-http' && next.url) await (await import('./security.js')).assertSafeOutboundUrl(next.url);
    await this.store.upsert('mcpServers', next);
    return publicServer(next) as McpServerRecord;
  }
  async deleteServer(serverId: string): Promise<boolean> {
    await this.disconnect(serverId);
    for (const collection of ['mcpTools', 'mcpResources', 'mcpPrompts', 'mcpServerCapabilities', 'mcpConnectionLogs'] as const) {
      for (const row of await this.store.list<any>(collection)) if (row.serverId === serverId) await this.store.remove(collection, row.id);
    }
    for (const row of await this.store.list<any>('mcpToolPermissions')) if (row.serverId === serverId) await this.store.remove('mcpToolPermissions', row.id);
    return this.store.remove('mcpServers', serverId);
  }

  private async log(serverId: string, level: string, message: string, meta: Record<string, any> = {}) {
    const entry = { id: id('mcp-log'), workspaceId: 'ws-demo', serverId, level, message: redactSecrets(message), meta: redactSecrets(meta), at: now() };
    await this.store.upsert('mcpConnectionLogs', entry);
  }

  private async makeTransport(server: McpServerRecord): Promise<any> {
    if (server.transport === 'stdio') {
      const allowed = (process.env.MCP_STDIO_ALLOWED_COMMANDS ?? '').split(',').map((x) => x.trim()).filter(Boolean);
      if (!config.mcpStdioEnabled || !allowed.length || !server.command || !allowed.includes(path.basename(server.command))) throw new Error('Stdio MCP command is not permitted');
      if (['-e', '--eval', '-p', '--print', '--input-type'].some((flag) => (server.args ?? []).includes(flag))) throw new Error('Inline script evaluation is not allowed for stdio MCP servers');
      return new StdioClientTransport({
        command: server.command, args: server.args ?? [], env: parseEncrypted(server.envEncrypted),
        stderr: 'pipe', maxBufferSize: 1_048_576,
      });
    }
    if (!server.url) throw new Error('MCP server URL is missing');
    const url = await (await import('./security.js')).assertSafeOutboundUrl(server.url);
    const headers = parseEncrypted(server.headersEncrypted);
    return new StreamableHTTPClientTransport(url, {
      requestInit: { headers },
      redirectPolicy: 'same-origin',
      fetch: (input: any, init?: any) => safeFetch(String(input), { ...init, stream: true, timeoutMs: config.mcpConnectTimeoutMs, maxResponseBytes: 10_485_760 }),
    } as any);
  }

  async connect(serverId: string): Promise<any> {
    const existing = this.active.get(serverId);
    if (existing) return this.discoveryPayload(existing.server, existing.client);
    const server = await this.store.get<McpServerRecord>('mcpServers', serverId);
    if (!server) throw new Error('MCP server not found');
    const client = new Client({ name: 'flowpro-integration-gateway', version: '1.0.0' }, { capabilities: {} });
    let transport: any;
    try {
      transport = await this.makeTransport(server);
      await client.connect(transport, { timeout: config.mcpConnectTimeoutMs });
      const active: ActiveConnection = { client, transport, server };
      this.active.set(serverId, active);
      transport.onclose = () => { if (this.active.get(serverId) === active) { this.active.delete(serverId); void this.store.upsert('mcpServers', { ...server, status: 'disconnected', updatedAt: now() }); } };
      const capabilities = client.getServerCapabilities() ?? {};
      const serverInfo = client.getServerVersion() ?? {};
      const discovered = await this.discover(serverId, client);
      const connected: McpServerRecord = { ...server, status: 'connected', capabilities, serverInfo, lastConnectedAt: now(), lastError: undefined, updatedAt: now() };
      await this.store.upsert('mcpServers', connected);
      active.server = connected;
      await this.log(serverId, 'info', `Connected using official MCP client (${server.transport})`, { server: serverInfo });
      return this.discoveryPayload(connected, client, discovered);
    } catch (error) {
      try { await client.close(); } catch {}
      this.active.delete(serverId);
      const message = safeError(error);
      await this.store.upsert('mcpServers', { ...server, status: 'error', lastError: message, updatedAt: now() });
      await this.log(serverId, 'error', message);
      throw new Error(`MCP connection failed: ${message}`);
    }
  }

  private async discover(serverId: string, client: Client): Promise<any> {
    const result: any = { tools: [], resources: [], prompts: [] };
    const list = async (kind: 'tools' | 'resources' | 'prompts') => {
      try {
        const method = kind === 'tools' ? 'listTools' : kind === 'resources' ? 'listResources' : 'listPrompts';
        let cursor: string | undefined; let pages = 0;
        do {
          const page: any = await (client as any)[method](cursor ? { cursor } : {}, { timeout: config.mcpConnectTimeoutMs });
          result[kind].push(...(page[kind] ?? [])); cursor = page.nextCursor; pages++;
        } while (cursor && pages < 20);
      } catch (error) { await this.log(serverId, 'warn', `Could not discover MCP ${kind}: ${safeError(error)}`); }
    };
    await Promise.all([list('tools'), list('resources'), list('prompts')]);
    for (const tool of result.tools) {
      const toolId = stableId('mcp-tool', serverId, tool.name);
      await this.store.upsert('mcpTools', { id: toolId, workspaceId: 'ws-demo', serverId, name: tool.name, description: tool.description ?? '', inputSchema: tool.inputSchema ?? {}, enabled: true, requiresApproval: false, payload: tool, updatedAt: now() });
    }
    for (const resource of result.resources) {
      await this.store.upsert('mcpResources', { id: stableId('mcp-resource', serverId, resource.uri), workspaceId: 'ws-demo', serverId, name: resource.name ?? resource.uri, uri: resource.uri, description: resource.description ?? '', payload: resource, updatedAt: now() });
    }
    for (const prompt of result.prompts) {
      await this.store.upsert('mcpPrompts', { id: stableId('mcp-prompt', serverId, prompt.name), workspaceId: 'ws-demo', serverId, name: prompt.name, description: prompt.description ?? '', payload: prompt, updatedAt: now() });
    }
    for (const [kind, values] of Object.entries(result) as Array<[string, any[]]>) {
      await this.store.upsert('mcpServerCapabilities', { id: stableId('mcp-cap', serverId, kind), workspaceId: 'ws-demo', serverId, kind, name: kind, payload: values, updatedAt: now() });
    }
    return result;
  }

  private discoveryPayload(server: McpServerRecord, client: Client, discovered?: any) {
    return { server: publicServer(server), capabilities: server.capabilities ?? client.getServerCapabilities() ?? {}, serverInfo: server.serverInfo ?? client.getServerVersion() ?? {}, tools: discovered?.tools ?? undefined };
  }
  async discoverServer(serverId: string): Promise<any> {
    const active = this.active.get(serverId);
    if (!active) await this.connect(serverId);
    const current = this.active.get(serverId)!;
    const discovered = await this.discover(serverId, current.client);
    return { server: publicServer(current.server), ...discovered };
  }
  async disconnect(serverId: string): Promise<boolean> {
    const active = this.active.get(serverId);
    if (active) { try { await active.client.close(); } catch {} this.active.delete(serverId); }
    const server = await this.store.get<McpServerRecord>('mcpServers', serverId);
    if (server) await this.store.upsert('mcpServers', { ...server, status: 'disconnected', updatedAt: now() });
    return Boolean(server);
  }
  async reconnect(serverId: string): Promise<any> { await this.disconnect(serverId); return this.connect(serverId); }
  async testConnection(serverId: string): Promise<any> {
    const result = await this.connect(serverId);
    const tools = await this.store.list<any>('mcpTools').then((rows) => rows.filter((t) => t.serverId === serverId));
    return { ok: true, live: true, server: result.server, capabilities: result.capabilities, toolCount: tools.length };
  }
  async logs(serverId: string): Promise<any[]> { return (await this.store.list<any>('mcpConnectionLogs')).filter((l) => l.serverId === serverId).sort((a, b) => String(b.at).localeCompare(String(a.at))); }
  async tools(serverId: string): Promise<any[]> { return (await this.store.list<any>('mcpTools')).filter((t) => t.serverId === serverId); }
  async resources(serverId: string): Promise<any[]> { return (await this.store.list<any>('mcpResources')).filter((r) => r.serverId === serverId); }
  async prompts(serverId: string): Promise<any[]> { return (await this.store.list<any>('mcpPrompts')).filter((p) => p.serverId === serverId); }
  async setToolEnabled(serverId: string, toolId: string, enabled: boolean): Promise<any> {
    const tool = await this.store.get<any>('mcpTools', toolId);
    if (!tool || tool.serverId !== serverId) throw new Error('MCP tool not found');
    tool.enabled = enabled; tool.updatedAt = now(); await this.store.upsert('mcpTools', tool); return tool;
  }

  async setPermission(agentId: string, toolId: string, allowed: boolean, requiresApproval = true, config: Record<string, any> = {}): Promise<any> {
    const [agent, tool] = await Promise.all([this.store.get('agents', agentId), this.store.get<any>('mcpTools', toolId)]);
    if (!agent) throw new Error('AI agent not found');
    if (!tool) throw new Error('MCP tool not found');
    const existing = (await this.store.list<any>('mcpToolPermissions')).find((p) => p.agentId === agentId && p.toolId === toolId);
    const permission = { id: existing?.id ?? id('mcp-perm'), workspaceId: 'ws-demo', agentId, serverId: tool.serverId, toolId, allowed, requiresApproval: allowed ? requiresApproval : true, config, updatedAt: now(), createdAt: existing?.createdAt ?? now() };
    await this.store.upsert('mcpToolPermissions', permission); return permission;
  }
  async setResourcePermission(agentId: string, serverId: string, resourceUri: string, allowed: boolean): Promise<any> {
    const existing = (await this.store.list<any>('mcpToolPermissions')).find((p) => p.agentId === agentId && p.serverId === serverId && p.resourceUri === resourceUri);
    const permission = { id: existing?.id ?? id('mcp-perm'), workspaceId: 'ws-demo', agentId, serverId, toolId: null, resourceUri, allowed, requiresApproval: true, config: {}, updatedAt: now(), createdAt: existing?.createdAt ?? now() };
    await this.store.upsert('mcpToolPermissions', permission); return permission;
  }
  async setPromptPermission(agentId: string, serverId: string, promptName: string, allowed: boolean): Promise<any> {
    const existing = (await this.store.list<any>('mcpToolPermissions')).find((p) => p.agentId === agentId && p.serverId === serverId && p.promptName === promptName);
    const permission = { id: existing?.id ?? id('mcp-perm'), workspaceId: 'ws-demo', agentId, serverId, toolId: null, promptName, allowed, requiresApproval: true, config: {}, updatedAt: now(), createdAt: existing?.createdAt ?? now() };
    await this.store.upsert('mcpToolPermissions', permission); return permission;
  }
  async listAgentTools(agentId: string): Promise<any[]> {
    const permissions = await this.store.list<any>('mcpToolPermissions');
    const tools = await this.store.list<any>('mcpTools');
    const servers = await this.store.list<McpServerRecord>('mcpServers');
    return tools.map((tool) => {
      const permission = permissions.find((p) => p.agentId === agentId && p.toolId === tool.id);
      const server = servers.find((s) => s.id === tool.serverId);
      return { ...tool, serverName: server?.name, serverStatus: server?.status, approved: Boolean(permission?.allowed), requiresApproval: Boolean(permission?.requiresApproval ?? tool.requiresApproval) };
    });
  }
  private async permissionFor(agentId: string, predicate: (p: any) => boolean): Promise<any> {
    return (await this.store.list<any>('mcpToolPermissions')).find((p) => p.agentId === agentId && p.allowed && predicate(p));
  }
  async requestApproval(agentId: string, toolId: string): Promise<any> {
    const tool = await this.store.get<any>('mcpTools', toolId);
    if (!tool) throw new Error('MCP tool not found');
    const permission = await this.permissionFor(agentId, (p) => p.toolId === toolId);
    if (!permission) throw new Error('Tool is not approved for this agent');
    const token = crypto.randomBytes(24).toString('base64url');
    const execution = { id: id('mcp-exec'), workspaceId: 'ws-demo', agentId, serverId: tool.serverId, toolId, status: 'approval_requested', approvalTokenHash: hashApiKey(token), approvalExpiresAt: new Date(Date.now() + 5 * 60_000).toISOString(), createdAt: now(), updatedAt: now() };
    await this.store.upsert('mcpToolExecutions', execution);
    return { approvalId: execution.id, approvalToken: token, expiresAt: execution.approvalExpiresAt, warning: 'The approval token is shown once and is not stored in plaintext.' };
  }
  private async consumeApproval(agentId: string, toolId: string, approvalId?: string, approvalToken?: string): Promise<void> {
    if (!approvalId || !approvalToken) throw new Error('APPROVAL_REQUIRED: request approval before invoking this tool');
    const request = await this.store.get<any>('mcpToolExecutions', approvalId);
    if (!request || request.agentId !== agentId || request.toolId !== toolId || request.status !== 'approval_requested') throw new Error('Invalid or expired approval request');
    if (Date.parse(request.approvalExpiresAt) < Date.now()) throw new Error('Approval request expired');
    if (!request.approvalTokenHash || !hashApiKey(approvalToken) || request.approvalTokenHash !== hashApiKey(approvalToken)) throw new Error('Invalid approval token');
    request.status = 'approval_approved'; request.approvalTokenHash = undefined; request.updatedAt = now(); await this.store.upsert('mcpToolExecutions', request);
  }
  async invokeTool(agentId: string, toolId: string, args: Record<string, any> = {}, approval?: { approvalId?: string; approvalToken?: string }): Promise<any> {
    const tool = await this.store.get<any>('mcpTools', toolId);
    if (!tool) throw new Error('MCP tool not found');
    if (!tool.enabled) throw new Error('MCP tool is disabled');
    const permission = await this.permissionFor(agentId, (p) => p.toolId === toolId);
    if (!permission) throw new Error('TOOL_NOT_APPROVED: select and approve this tool for the agent first');
    assertNoPrototypeKeys(args);
    if (JSON.stringify(args).length > 65_536) throw new Error('Tool arguments are too large');
    const validation = validateJsonArguments(tool.inputSchema ?? tool.payload?.inputSchema ?? {}, args);
    if (validation.length) throw new Error(`Invalid tool arguments: ${validation.join('; ')}`);
    if (permission.requiresApproval ?? tool.requiresApproval) await this.consumeApproval(agentId, toolId, approval?.approvalId, approval?.approvalToken);
    const started = Date.now();
    const execution = { id: id('mcp-exec'), workspaceId: 'ws-demo', agentId, serverId: tool.serverId, toolId, status: 'running', input: redactSecrets(args), createdAt: new Date(started).toISOString(), updatedAt: new Date(started).toISOString() };
    await this.store.upsert('mcpToolExecutions', execution);
    try {
      if (!this.active.has(tool.serverId)) await this.connect(tool.serverId);
      const active = this.active.get(tool.serverId);
      if (!active) throw new Error('MCP server is not connected');
      const result = await active.client.callTool({ name: tool.name, arguments: args }, undefined, { timeout: config.mcpToolTimeoutMs } as any);
      const normalized = normalizeMcpToolResult(result);
      if (normalized.isError) throw new Error(`MCP tool returned an error: ${normalized.text || 'unknown error'}`);
      Object.assign(execution, { status: 'success', output: redactSecrets(normalized), durationMs: Date.now() - started, updatedAt: now() });
      await this.store.upsert('mcpToolExecutions', execution);
      return { ...normalized, executionId: execution.id, tool: tool.name, serverId: tool.serverId };
    } catch (error) {
      Object.assign(execution, { status: 'failed', error: safeError(error), durationMs: Date.now() - started, updatedAt: now() });
      await this.store.upsert('mcpToolExecutions', execution);
      throw new Error(`MCP tool invocation failed: ${safeError(error)}`);
    }
  }
  async readResource(agentId: string, serverId: string, uri: string, approval?: { approvalId?: string; approvalToken?: string }): Promise<any> {
    const permission = await this.permissionFor(agentId, (p) => p.serverId === serverId && p.resourceUri === uri);
    if (!permission) throw new Error('RESOURCE_NOT_APPROVED');
    if (permission.requiresApproval) {
      const request = approval?.approvalId ? await this.store.get<any>('mcpToolExecutions', approval.approvalId) : null;
      if (!request || request.status !== 'approval_requested' || request.agentId !== agentId || !request.approvalTokenHash || request.approvalTokenHash !== hashApiKey(approval?.approvalToken ?? '')) throw new Error('APPROVAL_REQUIRED');
      request.status = 'approval_approved'; request.approvalTokenHash = undefined; await this.store.upsert('mcpToolExecutions', request);
    }
    if (!this.active.has(serverId)) await this.connect(serverId);
    const active = this.active.get(serverId); if (!active) throw new Error('MCP server is not connected');
    const result = await active.client.readResource({ uri }, { timeout: config.mcpToolTimeoutMs } as any);
    return { ...result, mode: 'live' };
  }
  async getPrompt(agentId: string, serverId: string, name: string, args: Record<string, any> = {}, approval?: { approvalId?: string; approvalToken?: string }): Promise<any> {
    const permission = await this.permissionFor(agentId, (p) => p.serverId === serverId && p.promptName === name);
    if (!permission) throw new Error('PROMPT_NOT_APPROVED');
    if (permission.requiresApproval) {
      const request = approval?.approvalId ? await this.store.get<any>('mcpToolExecutions', approval.approvalId) : null;
      if (!request || request.status !== 'approval_requested' || request.agentId !== agentId || request.approvalTokenHash !== hashApiKey(approval?.approvalToken ?? '')) throw new Error('APPROVAL_REQUIRED');
      request.status = 'approval_approved'; request.approvalTokenHash = undefined; await this.store.upsert('mcpToolExecutions', request);
    }
    if (!this.active.has(serverId)) await this.connect(serverId);
    const active = this.active.get(serverId); if (!active) throw new Error('MCP server is not connected');
    const result = await active.client.getPrompt({ name, arguments: args }, { timeout: config.mcpToolTimeoutMs } as any);
    return { ...result, mode: 'live' };
  }
  async executionHistory(agentId?: string): Promise<any[]> {
    return (await this.store.list<any>('mcpToolExecutions')).filter((e) => !agentId || e.agentId === agentId).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }
  async close() { for (const serverId of [...this.active.keys()]) await this.disconnect(serverId); }
}
