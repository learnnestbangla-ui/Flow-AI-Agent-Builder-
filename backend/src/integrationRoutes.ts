import type { FastifyInstance } from 'fastify';
import type { Store } from './store.js';
import type { McpManager } from './mcp.js';
import type { OAuthManager } from './oauth.js';
import type { ConnectorRegistry, CustomApiManager } from './connectors.js';
import type { VectorManager } from './vector.js';
import type { DbQueue } from './queue.js';
import { redactSecrets } from './security.js';

interface Dependencies { store: Store; mcp: McpManager; oauth: OAuthManager; connectors: ConnectorRegistry; customApis: CustomApiManager; vectors: VectorManager; queue: DbQueue; audit: (action: string, meta?: any) => Promise<void>; }
const message = (error: unknown) => redactSecrets({ message: error instanceof Error ? error.message : String(error) }).message as string;
const route = (handler: (req: any, reply: any) => Promise<any>) => async (req: any, reply: any) => {
  try { return await handler(req, reply); }
  catch (error: any) {
    if (reply.sent) return;
    const text = message(error);
    const status = Number(error?.statusCode ?? (/not found/i.test(text) ? 404 : /approval|not approved/i.test(text) ? 409 : 400));
    return reply.code(status).send({ error: { code: error?.code ?? (status === 404 ? 'NOT_FOUND' : 'INTEGRATION_ERROR'), message: text } });
  }
};
const required = (value: any, label: string) => { if (value === undefined || value === null || value === '') throw new Error(`${label} is required`); return value; };

export async function registerIntegrationRoutes(app: FastifyInstance, deps: Dependencies) {
  const { store, mcp, oauth, connectors, customApis, vectors, queue, audit } = deps;

  // MCP server management and official-client discovery.
  app.get('/api/v1/mcp/servers', route(async () => mcp.listServers()));
  app.post('/api/v1/mcp/servers', route(async (req, reply) => { const server = await mcp.createServer(req.body ?? {}); await audit('mcp.server.create', { id: server.id, name: server.name }); return reply.code(201).send(server); }));
  app.get('/api/v1/mcp/servers/:id', route(async (req) => { const server = await mcp.getServer(req.params.id); if (!server) throw new Error('MCP server not found'); return { ...server, tools: await mcp.tools(req.params.id), resources: await mcp.resources(req.params.id), prompts: await mcp.prompts(req.params.id) }; }));
  app.patch('/api/v1/mcp/servers/:id', route(async (req) => mcp.updateServer(req.params.id, req.body ?? {})));
  app.delete('/api/v1/mcp/servers/:id', route(async (req, reply) => { const gone = await mcp.deleteServer(req.params.id); if (!gone) throw new Error('MCP server not found'); await audit('mcp.server.delete', { id: req.params.id }); return { ok: true }; }));
  app.post('/api/v1/mcp/servers/:id/connect', route(async (req) => mcp.connect(req.params.id)));
  app.post('/api/v1/mcp/servers/:id/disconnect', route(async (req) => mcp.disconnect(req.params.id)));
  app.post('/api/v1/mcp/servers/:id/reconnect', route(async (req) => mcp.reconnect(req.params.id)));
  app.post('/api/v1/mcp/servers/:id/test', route(async (req) => mcp.testConnection(req.params.id)));
  app.post('/api/v1/mcp/servers/:id/discover', route(async (req) => mcp.discoverServer(req.params.id)));
  app.get('/api/v1/mcp/servers/:id/tools', route(async (req) => mcp.tools(req.params.id)));
  app.get('/api/v1/mcp/servers/:id/resources', route(async (req) => mcp.resources(req.params.id)));
  app.get('/api/v1/mcp/servers/:id/prompts', route(async (req) => mcp.prompts(req.params.id)));
  app.get('/api/v1/mcp/servers/:id/logs', route(async (req) => mcp.logs(req.params.id)));
  app.get('/api/v1/mcp/servers/:id/capabilities', route(async (req) => (await mcp.getServer(req.params.id))?.capabilities ?? {}));
  app.patch('/api/v1/mcp/servers/:id/tools/:toolId', route(async (req) => mcp.setToolEnabled(req.params.id, req.params.toolId, Boolean(req.body?.enabled))));
  app.post('/api/v1/mcp/servers/:id/tools/:toolId/invoke', route(async (req) => mcp.invokeTool(required(req.body?.agentId, 'agentId'), required(req.params.toolId, 'toolId'), req.body?.arguments ?? {}, req.body?.approval ?? {})));
  app.post('/api/v1/mcp/permissions', route(async (req) => mcp.setPermission(required(req.body?.agentId, 'agentId'), required(req.body?.toolId, 'toolId'), Boolean(req.body?.allowed), req.body?.requiresApproval !== false, req.body?.config ?? {})));
  app.post('/api/v1/mcp/resource-permissions', route(async (req) => mcp.setResourcePermission(required(req.body?.agentId, 'agentId'), required(req.body?.serverId, 'serverId'), required(req.body?.uri, 'uri'), Boolean(req.body?.allowed))));
  app.post('/api/v1/mcp/prompt-permissions', route(async (req) => mcp.setPromptPermission(required(req.body?.agentId, 'agentId'), required(req.body?.serverId, 'serverId'), required(req.body?.name, 'name'), Boolean(req.body?.allowed))));
  app.post('/api/v1/mcp/approvals', route(async (req) => mcp.requestApproval(required(req.body?.agentId, 'agentId'), required(req.body?.toolId, 'toolId'))));
  app.get('/api/v1/mcp/executions', route(async (req) => mcp.executionHistory(req.query?.agentId)));

  // Agent-scoped tool selection, invocation, resources and prompts.
  app.get('/api/v1/agents/:id/mcp-tools', route(async (req) => mcp.listAgentTools(req.params.id)));
  app.put('/api/v1/agents/:id/mcp-tools/:toolId', route(async (req) => mcp.setPermission(req.params.id, req.params.toolId, Boolean(req.body?.allowed), req.body?.requiresApproval !== false, req.body?.config ?? {})));
  app.post('/api/v1/agents/:id/mcp-tools/:toolId/invoke', route(async (req) => mcp.invokeTool(req.params.id, req.params.toolId, req.body?.arguments ?? {}, req.body?.approval ?? {})));
  app.post('/api/v1/agents/:id/mcp-approvals', route(async (req) => mcp.requestApproval(req.params.id, required(req.body?.toolId, 'toolId'))));
  app.post('/api/v1/agents/:id/mcp-resources/read', route(async (req) => mcp.readResource(req.params.id, required(req.body?.serverId, 'serverId'), required(req.body?.uri, 'uri'), req.body?.approval ?? {})));
  app.post('/api/v1/agents/:id/mcp-prompts/get', route(async (req) => mcp.getPrompt(req.params.id, required(req.body?.serverId, 'serverId'), required(req.body?.name, 'name'), req.body?.arguments ?? {}, req.body?.approval ?? {})));
  app.get('/api/v1/agents/:id/mcp-executions', route(async (req) => mcp.executionHistory(req.params.id)));

  // OAuth 2.0 authorization-code flow. Tokens are never included in responses.
  app.get('/api/v1/oauth/providers', route(async () => oauth.listProviders()));
  app.post('/api/v1/oauth/providers', route(async (req, reply) => reply.code(201).send(await oauth.registerProvider(req.body ?? {}))));
  app.post('/api/v1/oauth/authorize', route(async (req) => oauth.startAuthorization(req.body ?? {})));
  const oauthCallback = route(async (req) => oauth.callback(req.query ?? req.body ?? {}));
  app.get('/api/v1/oauth/callback', oauthCallback);
  app.post('/api/v1/oauth/callback', oauthCallback);
  app.get('/api/v1/oauth/connections', route(async () => oauth.listConnections()));
  app.post('/api/v1/oauth/connections/:id/test', route(async (req) => oauth.testConnection(req.params.id)));
  app.post('/api/v1/oauth/connections/:id/revoke', route(async (req) => oauth.revoke(req.params.id)));
  app.post('/api/v1/oauth/connections/:id/reauthorize', route(async (req) => { const connections = await oauth.listConnections(); const connection = connections.find((c) => c.id === req.params.id); if (!connection) throw new Error('OAuth connection not found'); return oauth.startAuthorization({ providerKey: connection.providerKey ?? connection.payload?.providerKey ?? connection.providerId, integrationId: connection.integrationId, shop: req.body?.shop }); }));

  // Reusable connector registry and real action execution.
  app.get('/api/v1/connectors', route(async () => connectors.list()));
  app.get('/api/v1/connectors/:id', route(async (req) => { const list = await connectors.list(); const connector = list.find((c) => c.id === req.params.id); if (!connector) throw new Error('Connector not found'); return connector; }));
  app.post('/api/v1/connectors/:id/test', route(async (req) => connectors.test(req.params.id, req.body ?? {})));
  app.post('/api/v1/connectors/:id/actions/:actionId/execute', route(async (req) => connectors.execute(req.params.id, req.params.actionId, req.body?.input ?? req.body ?? {})));
  app.get('/api/v1/connectors/:id/logs', route(async (req) => (await store.list<any>('connectorExecutionLogs')).filter((l) => l.connectorId === req.params.id)));

  // Custom API builder.
  app.get('/api/v1/custom-apis', route(async () => customApis.list()));
  app.post('/api/v1/custom-apis', route(async (req, reply) => reply.code(201).send(await customApis.save(req.body ?? {}))));
  app.get('/api/v1/custom-apis/:id', route(async (req) => { const api = await customApis.get(req.params.id); if (!api) throw new Error('Custom API not found'); return api; }));
  app.patch('/api/v1/custom-apis/:id', route(async (req) => customApis.save(req.body ?? {}, req.params.id)));
  app.delete('/api/v1/custom-apis/:id', route(async (req) => { const gone = await customApis.delete(req.params.id); if (!gone) throw new Error('Custom API not found'); return { ok: true }; }));
  app.post('/api/v1/custom-apis/:id/execute', route(async (req) => customApis.execute(req.params.id, req.body?.input ?? req.body ?? {})));
  app.post('/api/v1/custom-apis/:id/test', route(async (req) => customApis.execute(req.params.id, req.body?.input ?? req.body ?? {})));

  // Knowledge documents and vector search. No demo vectors are returned.
  app.get('/api/v1/knowledge/documents', route(async () => vectors.listDocuments()));
  app.post('/api/v1/knowledge/documents', route(async (req, reply) => reply.code(202).send(await vectors.indexDocument(req.body ?? {}))));
  app.post('/api/v1/knowledge/search', route(async (req) => vectors.search(required(req.body?.query, 'query'), req.body?.metadata ?? {}, Number(req.body?.limit ?? 5), req.body?.provider)));
  app.get('/api/v1/knowledge/documents/:id', route(async (req) => { const doc = await vectors.getDocument(req.params.id); if (!doc) throw new Error('Knowledge document not found'); return doc; }));
  app.delete('/api/v1/knowledge/documents/:id', route(async (req) => { const gone = await vectors.deleteDocument(req.params.id); if (!gone) throw new Error('Knowledge document not found'); return { ok: true }; }));
  app.post('/api/v1/agents/:id/knowledge/retrieve', route(async (req) => vectors.knowledgeForAgent(req.params.id, required(req.body?.query, 'query'))));

  // Queue operations used by execution recovery and cancellation.
  app.post('/api/v1/executions/:id/resume-worker', route(async (req) => queue.resumeExecution(req.params.id)));
}
