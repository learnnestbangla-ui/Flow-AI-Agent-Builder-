/**
 * MCP (Model Context Protocol) client manager.
 *
 * Uses the official @modelcontextprotocol/sdk. Supports:
 *  - Streamable HTTP transport (primary)
 *  - Stdio transport for explicitly approved local environments
 *  - Tool / Resource / Prompt discovery
 *  - Tool schema validation before invocation
 *  - Tool enable/disable, server reconnect, capability refresh
 *  - Auth: none | bearer | custom headers | oauth (where supported) | env-based
 *
 * All credentials are encrypted at rest (AES-256-GCM) and never returned to the
 * frontend. Discovered tool schemas are validated before invocation.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { Tool, Resource, Prompt } from '@modelcontextprotocol/sdk/types.js';
import { encryptSecret, decryptSecret, maskSecret, assertSafeOutboundUrl } from './security.js';
import { config } from './config.js';

export type McpAuthType = 'none' | 'bearer' | 'custom-headers' | 'oauth' | 'env';
export type McpTransport = 'streamable-http' | 'stdio';

export interface McpAuthConfig {
  type: McpAuthType;
  /** For bearer: the token. For custom-headers: header name -> value. For env: env var name. */
  token?: string;
  headers?: Record<string, string>;
  envVar?: string;
  /** OAuth: reference to an oauthConnections record id. */
  oauthConnectionId?: string;
}

export interface McpServerRecord {
  id: string;
  workspaceId: string;
  name: string;
  description?: string;
  transport: McpTransport;
  url?: string; // streamable-http endpoint
  command?: string; // stdio command (approved local envs only)
  args?: string[];
  auth: McpAuthConfig;
  authEncrypted?: string; // encrypted blob of auth secrets (never returned)
  status: 'disconnected' | 'connecting' | 'connected' | 'error';
  lastError?: string;
  lastConnectedAt?: string;
  capabilities?: { tools?: boolean; resources?: boolean; prompts?: boolean };
  createdAt: string;
  updatedAt: string;
}

export interface McpToolRecord {
  id: string; // `${serverId}:${toolName}`
  serverId: string;
  workspaceId: string;
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  enabled: boolean;
  requiresApproval: boolean;
  discoveredAt: string;
}

export interface McpResourceRecord { serverId: string; uri: string; name: string; mimeType?: string; description?: string; }
export interface McpPromptRecord { serverId: string; name: string; description?: string; arguments?: unknown[]; }

/** Mask a secret value without ever throwing on a corrupt/legacy blob. */
function safeMask(value?: string): string | undefined {
  if (!value) return undefined;
  try { return maskSecret(value); } catch { return '••••(unreadable)'; }
}

/**
 * The auth config actually in force for a server: the decrypted credential when
 * one was stored, otherwise the (already sanitized) metadata on the record.
 */
export function effectiveMcpAuth(server: Pick<McpServerRecord, 'auth' | 'authEncrypted'>): McpAuthConfig {
  if (server.authEncrypted) {
    try { return JSON.parse(decryptSecret(server.authEncrypted)) as McpAuthConfig; } catch { /* fall through */ }
  }
  return (server.auth ?? { type: 'none' }) as McpAuthConfig;
}

/** Preview of the configured secret: masks only the secret values, never the JSON envelope. */
function maskedAuthPreview(enc?: string): Record<string, unknown> {
  if (!enc) return {};
  let a: McpAuthConfig;
  try { a = JSON.parse(decryptSecret(enc)) as McpAuthConfig; } catch { return { masked: '••••(unreadable)' }; }
  if (a.token) return { masked: safeMask(a.token) };
  if (a.headers) {
    const first = Object.entries(a.headers)[0];
    if (first) return { headerName: first[0], masked: safeMask(first[1]) };
  }
  return {};
}

/** Public view — strips all secrets. */
export function publicMcpServer(s: McpServerRecord): Record<string, unknown> {
  const { authEncrypted, ...rest } = s as any;
  return {
    ...rest,
    auth: {
      type: s.auth?.type ?? 'none',
      configured: Boolean(authEncrypted) || s.auth?.type === 'env',
      ...(s.auth?.type === 'env' ? { envVar: (s.auth as any)?.envVar } : {}),
      ...(s.auth?.type === 'oauth' ? { oauthConnectionId: (s.auth as any)?.oauthConnectionId } : {}),
      ...maskedAuthPreview(authEncrypted),
    },
    authConfigured: Boolean(authEncrypted) || s.auth?.type === 'env',
  };
}

/**
 * Redact every secret from an auth config before it is stored or returned.
 * Only non-secret metadata (type, header names, env var name, connection id)
 * survives; the secret itself lives solely in `authEncrypted`.
 */
export function sanitizeMcpAuth(auth?: McpAuthConfig): Record<string, unknown> {
  const a = auth ?? { type: 'none' as const };
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(a.headers ?? {})) {
    const lower = k.toLowerCase();
    // Keep the header name (non-secret) but drop the value; for non-auth
    // headers the value is configuration, so it may be retained.
    const isSecret = lower.includes('authorization') || lower.includes('api-key') || lower.includes('apikey') || lower.includes('token') || lower.includes('secret');
    headers[k] = isSecret ? String(v).slice(0, 0) || '••••' : String(v);
  }
  return {
    type: a.type,
    ...(Object.keys(headers).length ? { headers } : {}),
    ...(a.envVar ? { envVar: a.envVar } : {}),
    ...(a.oauthConnectionId ? { oauthConnectionId: a.oauthConnectionId } : {}),
    token: undefined,
  };
}

export function encryptMcpAuth(auth: McpAuthConfig): string {
  return encryptSecret(JSON.stringify(auth));
}
export function decryptMcpAuth(enc: string): McpAuthConfig {
  return JSON.parse(decryptSecret(enc)) as McpAuthConfig;
}

/** Validate an MCP server config before connecting (Task 1). */
export function validateMcpServerConfig(input: Partial<McpServerRecord>): string[] {
  const errs: string[] = [];
  if (!input.name || !String(input.name).trim()) errs.push('Server name is required.');
  const transport = input.transport ?? 'streamable-http';
  if (!['streamable-http', 'stdio'].includes(transport)) errs.push('Transport must be streamable-http or stdio.');
  if (transport === 'streamable-http') {
    if (!input.url) errs.push('A streamable HTTP endpoint URL is required.');
    else {
      try { const u = new URL(input.url); if (!['http:', 'https:'].includes(u.protocol)) errs.push('MCP endpoint must be http or https.'); }
      catch { errs.push('MCP endpoint URL is invalid.'); }
    }
  }
  if (transport === 'stdio') {
    if (!input.command) errs.push('A stdio command is required.');
    if (!config.allowPrivateHttp && process.env.MCP_ALLOW_STDIO !== 'true') {
      errs.push('Stdio transport is disabled. Set MCP_ALLOW_STDIO=true to approve local stdio servers.');
    }
  }
  const auth = input.auth ?? { type: 'none' as const };
  if (!['none', 'bearer', 'custom-headers', 'oauth', 'env'].includes(auth.type)) errs.push('Invalid auth type.');
  if (auth.type === 'bearer' && !auth.token) errs.push('Bearer token is required for bearer auth.');
  if (auth.type === 'custom-headers' && (!auth.headers || !Object.keys(auth.headers).length)) errs.push('At least one custom header is required.');
  if (auth.type === 'env' && !auth.envVar) errs.push('An environment variable name is required for env-based auth.');
  return errs;
}

/** Validate tool arguments against a JSON schema (subset: required, type, properties). */
export function validateToolArgs(schema: Record<string, unknown>, args: Record<string, unknown>): string[] {
  const errs: string[] = [];
  const s: any = schema ?? {};
  if (s.type && s.type !== 'object') return errs; // only object schemas validated deeply
  const props: Record<string, any> = s.properties ?? {};
  for (const req of (s.required ?? []) as string[]) {
    if (!(req in (args ?? {}))) errs.push(`Missing required argument: ${req}`);
  }
  for (const [k, v] of Object.entries(args ?? {})) {
    const ps = props[k];
    if (!ps) continue;
    if (ps.type === 'string' && typeof v !== 'string') errs.push(`Argument "${k}" must be a string.`);
    if (ps.type === 'number' && typeof v !== 'number') errs.push(`Argument "${k}" must be a number.`);
    if (ps.type === 'integer' && !Number.isInteger(v)) errs.push(`Argument "${k}" must be an integer.`);
    if (ps.type === 'boolean' && typeof v !== 'boolean') errs.push(`Argument "${k}" must be a boolean.`);
    if (ps.type === 'array' && !Array.isArray(v)) errs.push(`Argument "${k}" must be an array.`);
    if (ps.type === 'object' && (typeof v !== 'object' || v === null || Array.isArray(v))) errs.push(`Argument "${k}" must be an object.`);
    if (Array.isArray(ps.enum) && !ps.enum.includes(v)) errs.push(`Argument "${k}" must be one of: ${ps.enum.join(', ')}.`);
  }
  return errs;
}

interface LiveClient { client: Client; transport: StreamableHTTPClientTransport | StdioClientTransport; }
const live = new Map<string, LiveClient>();

async function buildAuthHeaders(server: McpServerRecord, resolveOAuthToken?: (id: string) => Promise<string | null>): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  const auth = effectiveMcpAuth(server);
  switch (auth.type) {
    case 'bearer': if (auth.token) headers['authorization'] = `Bearer ${auth.token}`; break;
    case 'custom-headers': Object.assign(headers, auth.headers ?? {}); break;
    case 'env': { const v = auth.envVar ? process.env[auth.envVar] : undefined; if (v) headers['authorization'] = `Bearer ${v}`; break; }
    case 'oauth': {
      if (auth.oauthConnectionId && resolveOAuthToken) {
        const tok = await resolveOAuthToken(auth.oauthConnectionId);
        if (tok) headers['authorization'] = `Bearer ${tok}`;
      }
      break;
    }
    case 'none': break;
  }
  return headers;
}

export class McpManager {
  constructor(private resolveOAuthToken?: (id: string) => Promise<string | null>) {}

  async connect(server: McpServerRecord): Promise<{ tools: Tool[]; resources: Resource[]; prompts: Prompt[] }> {
    // Validate against the auth actually in force: `server.auth` holds only
    // sanitized metadata, the secret itself lives in `authEncrypted`.
    const errs = validateMcpServerConfig({ ...server, auth: effectiveMcpAuth(server) });
    if (errs.length) throw new Error(`Invalid MCP configuration: ${errs.join(' ')}`);
    await this.disconnect(server.id);
    const client = new Client({ name: 'flowpro-mcp-client', version: '1.0.0' }, { capabilities: {} });
    let transport: StreamableHTTPClientTransport | StdioClientTransport;
    if (server.transport === 'stdio') {
      transport = new StdioClientTransport({ command: server.command!, args: server.args ?? [], env: process.env as Record<string, string> });
    } else {
      const url = await assertSafeOutboundUrl(server.url!);
      const headers = await buildAuthHeaders(server, this.resolveOAuthToken);
      transport = new StreamableHTTPClientTransport(url, { requestInit: { headers } });
    }
    await client.connect(transport);
    live.set(server.id, { client, transport });
    const [tools, resources, prompts] = await Promise.all([
      client.listTools().then(r => r.tools).catch(() => [] as Tool[]),
      client.listResources().then(r => r.resources).catch(() => [] as Resource[]),
      client.listPrompts().then(r => r.prompts).catch(() => [] as Prompt[]),
    ]);
    return { tools, resources, prompts };
  }

  async disconnect(serverId: string): Promise<void> {
    const entry = live.get(serverId);
    if (entry) {
      try { await entry.client.close(); } catch {}
      try { await entry.transport.close(); } catch {}
      live.delete(serverId);
    }
  }

  isConnected(serverId: string): boolean { return live.has(serverId); }

  async discover(server: McpServerRecord): Promise<{ tools: McpToolRecord[]; resources: McpResourceRecord[]; prompts: McpPromptRecord[] }> {
    const { tools, resources, prompts } = await this.connect(server);
    const now = new Date().toISOString();
    return {
      tools: tools.map(t => ({ id: `${server.id}:${t.name}`, serverId: server.id, workspaceId: server.workspaceId, name: t.name, description: t.description, inputSchema: (t.inputSchema ?? {}) as Record<string, unknown>, enabled: true, requiresApproval: false, discoveredAt: now })),
      resources: resources.map(r => ({ serverId: server.id, uri: r.uri, name: r.name, mimeType: r.mimeType, description: r.description })),
      prompts: prompts.map(p => ({ serverId: server.id, name: p.name, description: p.description, arguments: p.arguments })),
    };
  }

  async callTool(server: McpServerRecord, toolName: string, args: Record<string, unknown>, knownSchema?: Record<string, unknown>): Promise<unknown> {
    let entry = live.get(server.id);
    if (!entry) await this.connect(server);
    entry = live.get(server.id)!;
    // Validate against the server's advertised schema before invocation.
    if (knownSchema) {
      const errs = validateToolArgs(knownSchema, args);
      if (errs.length) throw new Error(`Tool argument validation failed: ${errs.join(' ')}`);
    }
    const res = await entry.client.callTool({ name: toolName, arguments: args });
    return res;
  }

  async readResource(server: McpServerRecord, uri: string): Promise<unknown> {
    let entry = live.get(server.id);
    if (!entry) await this.connect(server);
    entry = live.get(server.id)!;
    return entry.client.readResource({ uri });
  }

  async getPrompt(server: McpServerRecord, name: string, args?: Record<string, string>): Promise<unknown> {
    let entry = live.get(server.id);
    if (!entry) await this.connect(server);
    entry = live.get(server.id)!;
    return entry.client.getPrompt({ name, arguments: args });
  }

  /** Capability refresh: re-discover tools/resources/prompts on a live connection. */
  async refresh(server: McpServerRecord) {
    if (!live.has(server.id)) return this.discover(server);
    const entry = live.get(server.id)!;
    const [tools, resources, prompts] = await Promise.all([
      entry.client.listTools().then(r => r.tools).catch(() => [] as Tool[]),
      entry.client.listResources().then(r => r.resources).catch(() => [] as Resource[]),
      entry.client.listPrompts().then(r => r.prompts).catch(() => [] as Prompt[]),
    ]);
    const now = new Date().toISOString();
    return {
      tools: tools.map(t => ({ id: `${server.id}:${t.name}`, serverId: server.id, workspaceId: server.workspaceId, name: t.name, description: t.description, inputSchema: (t.inputSchema ?? {}) as Record<string, unknown>, enabled: true, requiresApproval: false, discoveredAt: now })),
      resources: resources.map(r => ({ serverId: server.id, uri: r.uri, name: r.name, mimeType: r.mimeType, description: r.description })),
      prompts: prompts.map(p => ({ serverId: server.id, name: p.name, description: p.description, arguments: p.arguments })),
    };
  }
}

export const mcpManager = new McpManager();
