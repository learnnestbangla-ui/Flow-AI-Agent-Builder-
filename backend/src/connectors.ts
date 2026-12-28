import crypto from 'node:crypto';
import type { Store } from './store.js';
import { config } from './config.js';
import { decryptSecret, redactSecrets, safeFetch } from './security.js';
import { validateJsonArguments } from './mcp.js';
import type { OAuthManager } from './oauth.js';

const uid = (p: string) => `${p}-${crypto.randomUUID()}`;
const iso = () => new Date().toISOString();
const objectSchema = (properties: Record<string, any> = {}, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: true });
const action = (id: string, name: string, method: string, url: string, extra: Record<string, any> = {}) => ({ id, name, method, url, inputSchema: objectSchema(), outputSchema: objectSchema(), retryCount: 2, timeoutMs: 20_000, ...extra });
const trigger = (id: string, name: string, event: string) => ({ id, name, event, config: {} });

/** Catalog metadata is deliberately separate from execution: every action runs a real adapter. */
export const CONNECTOR_SEED: Array<any> = [
  { id: 'int-openai', name: 'OpenAI', category: 'ai', authType: 'bearer', credentialEnv: 'OPENAI_API_KEY', actions: [action('chat', 'Chat Completions', 'POST', 'https://api.openai.com/v1/chat/completions', { body: { model: '{{input.model}}', messages: '{{input.messages}}' } }), action('test', 'Test Connection', 'GET', 'https://api.openai.com/v1/models')], triggers: [trigger('openai-events', 'Model events', 'openai.event')] },
  { id: 'int-gemini', name: 'Google Gemini', category: 'ai', authType: 'apikey', credentialEnv: 'GEMINI_API_KEY', actions: [action('generate', 'Generate Content', 'POST', 'https://generativelanguage.googleapis.com/v1beta/models/{{input.model}}:generateContent', { query: { key: '{{credential}}' }, body: { contents: '{{input.contents}}' } }), action('test', 'Test Connection', 'GET', 'https://generativelanguage.googleapis.com/v1beta/models', { query: { key: '{{credential}}' } })], triggers: [] },
  { id: 'int-claude', name: 'Anthropic Claude', category: 'ai', authType: 'api-key-header', credentialEnv: 'ANTHROPIC_API_KEY', actions: [action('messages', 'Messages API', 'POST', 'https://api.anthropic.com/v1/messages', { headers: { 'anthropic-version': '2023-06-01' }, body: { model: '{{input.model}}', messages: '{{input.messages}}', max_tokens: '{{input.maxTokens}}' } }), action('test', 'Test Connection', 'GET', 'https://api.anthropic.com/v1/models')], triggers: [] },
  { id: 'int-gmail', name: 'Gmail', category: 'communication', authType: 'oauth', oauthProvider: 'google', credentialEnv: 'GOOGLE', actions: [action('profile', 'Test Connection', 'GET', 'https://gmail.googleapis.com/gmail/v1/users/me/profile'), action('list', 'List Messages', 'GET', 'https://gmail.googleapis.com/gmail/v1/users/me/messages', { query: { q: '{{input.q}}', maxResults: '{{input.maxResults}}' } }), action('send', 'Send Email', 'POST', 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send', { body: '{{input.body}}' })], triggers: [trigger('gmail-watch', 'New email', 'gmail.message.received')] },
  { id: 'int-sheets', name: 'Google Sheets', category: 'productivity', authType: 'oauth', oauthProvider: 'google', credentialEnv: 'GOOGLE', actions: [action('get', 'Get Spreadsheet', 'GET', 'https://sheets.googleapis.com/v4/spreadsheets/{{input.spreadsheetId}}'), action('append', 'Append Row', 'POST', 'https://sheets.googleapis.com/v4/spreadsheets/{{input.spreadsheetId}}/values/{{input.range}}:append', { query: { valueInputOption: 'USER_ENTERED' }, body: '{{input.body}}' })], triggers: [trigger('sheets-change', 'Spreadsheet changed', 'sheets.value.updated')] },
  { id: 'int-drive', name: 'Google Drive', category: 'productivity', authType: 'oauth', oauthProvider: 'google', credentialEnv: 'GOOGLE', actions: [action('about', 'Test Connection', 'GET', 'https://www.googleapis.com/drive/v3/about'), action('files', 'List Files', 'GET', 'https://www.googleapis.com/drive/v3/files', { query: { q: '{{input.q}}', pageSize: '{{input.pageSize}}' } })], triggers: [trigger('drive-change', 'File changed', 'drive.file.updated')] },
  { id: 'int-calendar', name: 'Google Calendar', category: 'productivity', authType: 'oauth', oauthProvider: 'google', credentialEnv: 'GOOGLE', actions: [action('events', 'List Events', 'GET', 'https://www.googleapis.com/calendar/v3/calendars/{{input.calendarId}}/events'), action('create', 'Create Event', 'POST', 'https://www.googleapis.com/calendar/v3/calendars/{{input.calendarId}}/events', { body: '{{input.body}}' })], triggers: [trigger('calendar-event', 'Calendar event', 'calendar.event.updated')] },
  { id: 'int-telegram', name: 'Telegram', category: 'communication', authType: 'telegram', credentialEnv: 'TELEGRAM_BOT_TOKEN', actions: [action('test', 'Test Connection', 'GET', 'https://api.telegram.org/bot{{credential}}/getMe'), action('send', 'Send Message', 'POST', 'https://api.telegram.org/bot{{credential}}/sendMessage', { body: { chat_id: '{{input.chatId}}', text: '{{input.text}}' } })], triggers: [trigger('telegram-update', 'Bot update', 'telegram.update')] },
  { id: 'int-slack', name: 'Slack', category: 'communication', authType: 'bearer', credentialEnv: 'SLACK_BOT_TOKEN', actions: [action('test', 'Test Connection', 'GET', 'https://slack.com/api/auth.test'), action('post', 'Post Message', 'POST', 'https://slack.com/api/chat.postMessage', { body: { channel: '{{input.channel}}', text: '{{input.text}}' } })], triggers: [trigger('slack-event', 'Slack event', 'slack.event')] },
  { id: 'int-discord', name: 'Discord', category: 'communication', authType: 'discord', credentialEnv: 'DISCORD_WEBHOOK_URL', actions: [action('test', 'Test Connection', 'GET', 'https://discord.com/api/users/@me'), action('send', 'Send Webhook Message', 'POST', '{{credential}}', { body: { content: '{{input.content}}' } })], triggers: [trigger('discord-event', 'Discord event', 'discord.event')] },
  { id: 'int-notion', name: 'Notion', category: 'productivity', authType: 'notion', oauthProvider: 'notion', credentialEnv: 'NOTION_TOKEN', actions: [action('test', 'Test Connection', 'GET', 'https://api.notion.com/v1/users/me', { headers: { 'Notion-Version': '2022-06-28' } }), action('search', 'Search', 'POST', 'https://api.notion.com/v1/search', { headers: { 'Notion-Version': '2022-06-28' }, body: '{{input.body}}' }), action('page', 'Create Page', 'POST', 'https://api.notion.com/v1/pages', { headers: { 'Notion-Version': '2022-06-28' }, body: '{{input.body}}' })], triggers: [trigger('notion-page', 'Page updated', 'notion.page.updated')] },
  { id: 'int-airtable', name: 'Airtable', category: 'productivity', authType: 'bearer', credentialEnv: 'AIRTABLE_TOKEN', actions: [action('bases', 'Test Connection', 'GET', 'https://api.airtable.com/v0/meta/bases'), action('records', 'List Records', 'GET', 'https://api.airtable.com/v0/{{input.baseId}}/{{input.table}}'), action('create', 'Create Record', 'POST', 'https://api.airtable.com/v0/{{input.baseId}}/{{input.table}}', { body: '{{input.body}}' })], triggers: [trigger('airtable-change', 'Record changed', 'airtable.record.updated')] },
  { id: 'int-trello', name: 'Trello', category: 'productivity', authType: 'trello', credentialEnv: 'TRELLO_KEY', actions: [action('test', 'Test Connection', 'GET', 'https://api.trello.com/1/members/me?key={{credential.key}}&token={{credential.token}}'), action('boards', 'List Boards', 'GET', 'https://api.trello.com/1/members/me/boards?key={{credential.key}}&token={{credential.token}}')], triggers: [trigger('trello-card', 'Card updated', 'trello.card.updated')] },
  { id: 'int-github', name: 'GitHub', category: 'developer', authType: 'bearer', oauthProvider: 'github', credentialEnv: 'GITHUB_TOKEN', actions: [action('test', 'Test Connection', 'GET', 'https://api.github.com/user'), action('repos', 'List Repositories', 'GET', 'https://api.github.com/user/repos'), action('issues', 'List Issues', 'GET', 'https://api.github.com/repos/{{input.owner}}/{{input.repo}}/issues')], triggers: [trigger('github-webhook', 'Repository event', 'github.event')] },
  { id: 'int-gitlab', name: 'GitLab', category: 'developer', authType: 'api-key-header', credentialEnv: 'GITLAB_TOKEN', actions: [action('test', 'Test Connection', 'GET', 'https://gitlab.com/api/v4/user'), action('projects', 'List Projects', 'GET', 'https://gitlab.com/api/v4/projects'), action('issues', 'List Issues', 'GET', 'https://gitlab.com/api/v4/projects/{{input.projectId}}/issues')], triggers: [trigger('gitlab-webhook', 'Project event', 'gitlab.event')] },
  { id: 'int-shopify', name: 'Shopify', category: 'ecommerce', authType: 'shopify', oauthProvider: 'shopify', credentialEnv: 'SHOPIFY_ACCESS_TOKEN', actions: [action('test', 'Test Connection', 'GET', 'https://{{input.shop}}/admin/api/2026-01/shop.json'), action('products', 'List Products', 'GET', 'https://{{input.shop}}/admin/api/2026-01/products.json'), action('orders', 'List Orders', 'GET', 'https://{{input.shop}}/admin/api/2026-01/orders.json')], triggers: [trigger('shopify-order', 'Order created', 'shopify.order.created')] },
  { id: 'int-woocommerce', name: 'WooCommerce', category: 'ecommerce', authType: 'basic', credentialEnv: 'WOOCOMMERCE_KEY', actions: [action('test', 'Test Connection', 'GET', '{{input.storeUrl}}/wp-json/wc/v3/system/status'), action('products', 'List Products', 'GET', '{{input.storeUrl}}/wp-json/wc/v3/products'), action('orders', 'List Orders', 'GET', '{{input.storeUrl}}/wp-json/wc/v3/orders')], triggers: [trigger('woocommerce-order', 'Order created', 'woocommerce.order.created')] },
  { id: 'int-postgres', name: 'PostgreSQL', category: 'database', authType: 'database', credentialEnv: 'DATABASE_URL', database: 'postgres', actions: [action('query', 'Execute Parameterized Query', 'POST', 'database://postgres/query', { database: true }), action('test', 'Test Connection', 'POST', 'database://postgres/test', { database: true })], triggers: [trigger('postgres-notify', 'PostgreSQL notification', 'postgres.notification')] },
  { id: 'int-mysql', name: 'MySQL', category: 'database', authType: 'database', credentialEnv: 'MYSQL_URL', database: 'mysql', actions: [action('query', 'Execute Parameterized Query', 'POST', 'database://mysql/query', { database: true }), action('test', 'Test Connection', 'POST', 'database://mysql/test', { database: true })], triggers: [trigger('mysql-change', 'Table change', 'mysql.row.changed')] },
  { id: 'int-supabase', name: 'Supabase', category: 'database', authType: 'supabase', credentialEnv: 'SUPABASE_SERVICE_ROLE_KEY', actions: [action('rest', 'PostgREST Request', 'POST', '{{input.baseUrl}}/rest/v1/{{input.table}}', { body: '{{input.body}}' }), action('sql', 'Execute SQL', 'POST', 'database://postgres/query', { database: true })], triggers: [trigger('supabase-realtime', 'Realtime change', 'supabase.realtime')] },
  { id: 'int-http', name: 'HTTP Request', category: 'developer', authType: 'none', actions: [action('request', 'Custom HTTP Request', 'POST', '{{input.url}}', { dynamicMethod: true, body: '{{input.body}}', headers: '{{input.headers}}' })], triggers: [trigger('http-webhook', 'Incoming webhook', 'http.webhook')] },
  { id: 'int-rest', name: 'REST API', category: 'developer', authType: 'bearer', actions: [action('request', 'REST Request', 'POST', '{{input.url}}', { dynamicMethod: true, body: '{{input.body}}', headers: '{{input.headers}}' })], triggers: [] },
  { id: 'int-graphql', name: 'GraphQL', category: 'developer', authType: 'bearer', actions: [action('query', 'GraphQL Query', 'POST', '{{input.url}}', { body: { query: '{{input.query}}', variables: '{{input.variables}}' }, headers: { 'content-type': 'application/json' } })], triggers: [] },
  { id: 'int-webhook', name: 'Custom Webhook', category: 'developer', authType: 'webhook', actions: [action('send', 'Send Webhook', 'POST', '{{input.url}}', { body: '{{input.body}}', headers: '{{input.headers}}' })], triggers: [trigger('incoming-webhook', 'Incoming webhook', 'webhook.received')] },
];

function getPath(value: any, path: string): any {
  return path.split('.').reduce((acc, key) => acc && typeof acc === 'object' ? acc[key] : undefined, value);
}
function render(value: any, context: Record<string, any>): any {
  if (typeof value !== 'string') return value;
  const exact = value.match(/^\{\{\s*(input|config|credential|auth)(?:\.([A-Za-z0-9_.]+))?\s*\}\}$/);
  if (exact) return exact[2] ? getPath(context[exact[1]], exact[2]) : context[exact[1]];
  return value.replace(/\{\{\s*(input|config|credential|auth)(?:\.([A-Za-z0-9_.]+))?\s*\}\}/g, (_m, scope, path) => {
    const result = path ? getPath(context[scope], path) : context[scope];
    return result === undefined || result === null ? '' : typeof result === 'string' ? result : JSON.stringify(result);
  });
}
function renderDeep(value: any, context: Record<string, any>): any {
  if (typeof value === 'string') return render(value, context);
  if (Array.isArray(value)) return value.map((v) => renderDeep(v, context));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, renderDeep(v, context)]));
  return value;
}
function parseCredential(raw: string): any { try { const parsed = JSON.parse(raw); return parsed && typeof parsed === 'object' ? parsed : raw; } catch { return raw; } }
function safeError(error: unknown): string { return redactSecrets({ message: error instanceof Error ? error.message : String(error) }).message as string; }

async function databaseRequest(connector: any, input: any, credential: string): Promise<any> {
  const query = String(input.query ?? (connector.database === 'postgres' ? 'SELECT 1' : 'SELECT 1'));
  if (/;\s*\S/.test(query.replace(/;\s*$/, ''))) throw new Error('Multiple SQL statements are not allowed');
  const params = Array.isArray(input.params) ? input.params : [];
  if (connector.database === 'mysql') {
    const { default: mysql } = await import('mysql2/promise');
    const connection = await mysql.createConnection({ uri: credential, multipleStatements: false });
    try { const [rows] = await connection.query({ sql: query, rowsAsArray: false }, params); return { rows, rowCount: Array.isArray(rows) ? rows.length : undefined }; }
    finally { await connection.end(); }
  }
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: credential, max: 1 });
  try { const result = await pool.query(query, params); return { rows: result.rows, rowCount: result.rowCount }; }
  finally { await pool.end(); }
}

export class ConnectorRegistry {
  private initialized = false;
  constructor(private store: Store, private oauth?: OAuthManager) {}
  async init() {
    if (this.initialized) return;
    const existing = await this.store.list<any>('connectorDefinitions');
    for (const seed of CONNECTOR_SEED) {
      if (!existing.some((d) => d.id === seed.id)) await this.store.upsert('connectorDefinitions', { id: seed.id, workspaceId: 'ws-demo', name: seed.name, category: seed.category, authType: seed.authType, credentialEnv: seed.credentialEnv ?? null, oauthProvider: seed.oauthProvider ?? null, database: seed.database ?? null, definition: { actions: seed.actions, triggers: seed.triggers }, updatedAt: iso(), createdAt: iso() });
      for (const a of seed.actions) {
        const actionId = `${seed.id}-${a.id}`;
        if (!(await this.store.get('connectorActions', actionId))) await this.store.upsert('connectorActions', { id: actionId, key: a.id, workspaceId: 'ws-demo', connectorId: seed.id, name: a.name, method: a.method, url: a.url, inputSchema: a.inputSchema, outputSchema: a.outputSchema, config: a, updatedAt: iso(), createdAt: iso() });
      }
      for (const t of seed.triggers) {
        const triggerId = `${seed.id}-${t.id}`;
        if (!(await this.store.get('connectorTriggers', triggerId))) await this.store.upsert('connectorTriggers', { id: triggerId, key: t.id, workspaceId: 'ws-demo', connectorId: seed.id, name: t.name, event: t.event, config: t.config, updatedAt: iso(), createdAt: iso() });
      }
    }
    this.initialized = true;
  }
  async list() { await this.init(); const defs = await this.store.list<any>('connectorDefinitions'); const actions = await this.store.list<any>('connectorActions'); const triggers = await this.store.list<any>('connectorTriggers'); return defs.map((d) => ({ ...d, actions: actions.filter((a) => a.connectorId === d.id).map((a) => ({ id: a.id, key: a.key, name: a.name, method: a.method, inputSchema: a.inputSchema, outputSchema: a.outputSchema })), triggers: triggers.filter((t) => t.connectorId === d.id).map((t) => ({ id: t.id, key: t.key, name: t.name, event: t.event })) })); }
  private async credential(connector: any, input: any): Promise<any> {
    if (connector.oauthProvider && this.oauth) {
      const connections = await this.oauth.listConnections();
      const connection = input.connectionId ? connections.find((c) => c.id === input.connectionId) : connections.find((c) => c.integrationId === connector.id || c.providerId === connector.oauthProvider);
      if (connection?.connected) return { oauthToken: await this.oauth.getAccessToken(connection.id), connectionId: connection.id };
      if (input.connectionId) throw new Error('OAUTH_REAUTHORIZATION_REQUIRED');
    }
    const credentials = await this.store.list<any>('credentials');
    const stored = credentials.filter((c) => c.integrationId === connector.id && c.status !== 'revoked').sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
    if (stored?.encrypted) return parseCredential(decryptSecret(stored.encrypted));
    if (input.credentialId) { const c = await this.store.get<any>('credentials', input.credentialId); if (c?.encrypted) return parseCredential(decryptSecret(c.encrypted)); }
    const envName = connector.credentialEnv;
    if (envName && process.env[envName]) return parseCredential(process.env[envName]!);
    // Google Workspace shares one OAuth provider; allow its environment token as a fallback.
    if (connector.oauthProvider === 'google' && process.env.GOOGLE_ACCESS_TOKEN) return { oauthToken: process.env.GOOGLE_ACCESS_TOKEN };
    return null;
  }
  private headers(connector: any, credential: any, actionConfig: any, input: any): Record<string, string> {
    const headers: Record<string, string> = { accept: 'application/json', ...(actionConfig.headers ? renderDeep(actionConfig.headers, { input, credential }) : {}) };
    const raw = typeof credential === 'string' ? credential : credential?.oauthToken ?? credential?.token ?? credential?.apiKey ?? credential?.accessToken;
    if (connector.authType === 'bearer' || connector.authType === 'oauth') { if (raw) headers.authorization = `Bearer ${raw}`; }
    else if (connector.authType === 'apikey') { if (raw) headers['x-api-key'] = String(raw); }
    else if (connector.authType === 'api-key-header') { if (raw) headers['x-api-key'] = String(raw); }
    else if (connector.authType === 'notion') { if (raw) headers.authorization = `Bearer ${raw}`; }
    else if (connector.authType === 'shopify') { if (raw) headers['x-shopify-access-token'] = String(raw); }
    else if (connector.authType === 'basic') {
      const value = typeof credential === 'object' ? `${credential.username ?? credential.key ?? ''}:${credential.password ?? credential.secret ?? ''}` : credential;
      if (value) headers.authorization = `Basic ${Buffer.from(String(value)).toString('base64')}`;
    } else if (connector.authType === 'supabase') {
      if (raw) { headers.apikey = String(raw); headers.authorization = `Bearer ${raw}`; }
    }
    if (input.headers && typeof input.headers === 'object') for (const [k, v] of Object.entries(input.headers)) if (typeof v === 'string') headers[k] = v;
    return headers;
  }
  private async log(connectorId: string, actionId: string, status: string, meta: any) {
    await this.store.upsert('connectorExecutionLogs', { id: uid('connector-log'), workspaceId: 'ws-demo', connectorId, actionId, status, requestMeta: redactSecrets(meta.request), responseMeta: redactSecrets(meta.response), error: meta.error ? redactSecrets(meta.error) : undefined, at: iso(), createdAt: iso(), updatedAt: iso() });
  }
  async execute(connectorId: string, actionId: string, input: any = {}): Promise<any> {
    await this.init();
    const connector = await this.store.get<any>('connectorDefinitions', connectorId);
    const actionConfig = await this.store.get<any>('connectorActions', actionId);
    if (!connector || !actionConfig || actionConfig.connectorId !== connectorId) throw new Error('Connector action not found');
    const started = Date.now();
    const credential = await this.credential(connector, input);
    const needsCredential = !['none', 'webhook'].includes(connector.authType) || actionConfig.url.includes('{{credential}}');
    if (needsCredential && !credential) { const error = { code: 'CONFIGURATION_REQUIRED', message: `${connector.name} requires credentials. Connect the integration or configure ${connector.credentialEnv ?? 'authentication'} on the server.` }; await this.log(connectorId, actionId, 'configuration-required', { error }); throw new Error(error.message); }
    const context = { input, config: actionConfig.config ?? {}, credential, auth: credential ?? {} };
    const method = String(actionConfig.config?.dynamicMethod ? input.method ?? 'POST' : actionConfig.method).toUpperCase();
    let url = String(render(String(actionConfig.url), context));
    if (url.startsWith('database://')) {
      if (!credential) throw new Error('Database connection is not configured');
      try {
        const result = await databaseRequest(connector, input, typeof credential === 'string' ? credential : credential.connectionString ?? credential.url);
        await this.log(connectorId, actionId, 'success', { request: { database: connector.database, durationMs: Date.now() - started }, response: { rowCount: result.rowCount } });
        return { mode: 'live', status: 200, data: result };
      } catch (error) { await this.log(connectorId, actionId, 'failed', { request: { database: connector.database }, error: safeError(error) }); throw new Error(`Database connector failed: ${safeError(error)}`); }
    }
    const query = actionConfig.config?.query ? renderDeep(actionConfig.config.query, context) : {};
    const urlObject = new URL(url);
    for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== '') urlObject.searchParams.set(key, String(value));
    for (const [key, value] of Object.entries(input.query ?? {})) if (value !== undefined && value !== '') urlObject.searchParams.set(key, String(value));
    url = urlObject.toString();
    const headers = this.headers(connector, credential, actionConfig.config ?? {}, input);
    if (!headers['content-type'] && method !== 'GET' && method !== 'HEAD') headers['content-type'] = 'application/json';
    let body: string | undefined;
    if (!['GET', 'HEAD'].includes(method)) {
      const renderedBody = renderDeep(actionConfig.config?.body ?? input.body ?? input, context);
      body = typeof renderedBody === 'string' ? renderedBody : JSON.stringify(renderedBody);
      if (Buffer.byteLength(body) > config.maxRequestBytes) throw new Error('Request body exceeds configured size limit');
    }
    const retries = Math.min(3, Math.max(0, Number(actionConfig.config?.retryCount ?? 2)));
    let lastError: any;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const response = await safeFetch(url, { method, headers, body, timeoutMs: Number(actionConfig.config?.timeoutMs ?? 20_000), maxResponseBytes: config.maxResponseBytes });
        const text = await response.text(); let data: any; try { data = JSON.parse(text); } catch { data = text; }
        if ((response.status === 429 || response.status >= 500) && attempt < retries) {
          const retryAfter = Number(response.headers.get('retry-after')); await new Promise((r) => setTimeout(r, Math.min(Number.isFinite(retryAfter) ? retryAfter * 1000 : 250 * 2 ** attempt, 5000))); continue;
        }
        if (!response.ok) {
          const error = new Error(`${connector.name} returned HTTP ${response.status}: ${typeof data === 'string' ? data.slice(0, 300) : data?.error?.message ?? data?.error ?? 'request failed'}`);
          (error as any).statusCode = response.status === 429 ? 429 : 502; throw error;
        }
        const validation = validateJsonArguments(actionConfig.outputSchema ?? {}, data);
        // Output schemas are descriptive by default; only enforce explicitly declared required fields.
        if ((actionConfig.outputSchema?.required ?? []).length && validation.length) throw new Error(`Connector output validation failed: ${validation.join('; ')}`);
        await this.log(connectorId, actionId, 'success', { request: { method, host: urlObject.hostname, status: response.status, durationMs: Date.now() - started }, response: { status: response.status } });
        return { mode: 'live', status: response.status, data, headers: Object.fromEntries(response.headers.entries()) };
      } catch (error) {
        lastError = error;
        if (attempt < retries && ((error as any).statusCode === 429 || (error as any).statusCode === 502)) continue;
        await this.log(connectorId, actionId, 'failed', { request: { method, host: urlObject.hostname }, error: safeError(error) });
        throw new Error(safeError(error));
      }
    }
    throw new Error(safeError(lastError));
  }
  async test(connectorId: string, input: any = {}): Promise<any> {
    const list = await this.list(); const connector = list.find((c) => c.id === connectorId);
    if (!connector) throw new Error('Connector not found');
    const testAction = connector.actions.find((a: any) => ['test', 'profile', 'about', 'bases'].includes(a.key)) ?? connector.actions[0];
    if (!testAction) return { ok: false, live: false, error: 'No executable action is registered' };
    try { const result = await this.execute(connectorId, testAction.id, input); return { ok: true, live: true, connector: connector.name, status: result.status, detail: 'Provider response verified' }; }
    catch (error) {
      const message = safeError(error);
      return { ok: false, live: false, connector: connector.name, status: /requires credentials|not configured|OAUTH_REAUTHORIZATION/i.test(message) ? 'configuration-required' : 'authorization-failed', error: message };
    }
  }
}

export function publicCustomApi(api: any) {
  const { credentialsEncrypted, ...rest } = api ?? {};
  return { ...rest, config: redactSecrets(rest.config ?? {}), authentication: { configured: Boolean(credentialsEncrypted) } };
}

export class CustomApiManager {
  constructor(private store: Store) {}
  async list() { return (await this.store.list<any>('customApis')).map(publicCustomApi); }
  async get(id: string) { const api = await this.store.get<any>('customApis', id); return api ? publicCustomApi(api) : null; }
  async save(input: any, id?: string): Promise<any> {
    const name = String(input.name ?? '').trim(); if (!name) throw new Error('API name is required');
    const baseUrl = String(input.baseUrl ?? '').trim(); const endpoint = String(input.endpoint ?? '/').trim();
    if (!baseUrl) throw new Error('Base URL is required');
    const parsed = new URL(baseUrl); if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Base URL must use HTTP or HTTPS');
    const method = String(input.method ?? 'GET').toUpperCase(); if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) throw new Error('Unsupported HTTP method');
    const existing = id ? await this.store.get<any>('customApis', id) : null;
    if (id && !existing) throw new Error('Custom API not found');
    await (await import('./security.js')).assertSafeOutboundUrl(baseUrl);
    const credentials: Record<string, any> = existing?.credentialsEncrypted ? JSON.parse(decryptSecret(existing.credentialsEncrypted)) : {};
    for (const key of ['apiKey', 'bearerToken', 'basicAuth']) if (input[key] !== undefined) credentials[key] = input[key];
    if (input.headers !== undefined || existing?.config?.headers) credentials.headers = input.headers ?? existing.config.headers ?? [];
    const hasCredentials = Object.values(credentials).some((v) => v !== undefined && v !== null && v !== '' && (!Array.isArray(v) || v.length > 0) && (typeof v !== 'object' || Array.isArray(v) || Object.keys(v).length > 0));
    const configValue = { endpoint, method, headers: [], query: input.query ?? {}, body: input.body ?? null, authType: input.authType ?? 'none', timeoutMs: Math.min(60_000, Math.max(1000, Number(input.timeoutMs ?? 15_000))), retryCount: Math.min(3, Math.max(0, Number(input.retryCount ?? 0))), responseMapping: input.responseMapping ?? {} };
    const api = { id: existing?.id ?? uid('custom-api'), workspaceId: 'ws-demo', name, baseUrl, endpoint, method, config: configValue, credentialsEncrypted: hasCredentials ? (await import('./security.js')).encryptSecret(JSON.stringify(credentials)) : null, createdAt: existing?.createdAt ?? iso(), updatedAt: iso() };
    await this.store.upsert('customApis', api); return publicCustomApi(api);
  }
  async delete(id: string) { return this.store.remove('customApis', id); }
  async execute(id: string, input: any = {}): Promise<any> {
    const api = await this.store.get<any>('customApis', id); if (!api) throw new Error('Custom API not found');
    const credentials = api.credentialsEncrypted ? JSON.parse(decryptSecret(api.credentialsEncrypted)) : {};
    const cfg = api.config ?? {};
    const base = api.baseUrl.endsWith('/') ? api.baseUrl : `${api.baseUrl}/`;
    const url = new URL(String(input.endpoint ?? cfg.endpoint ?? api.endpoint ?? '/'), base);
    const headers: Record<string, string> = { accept: 'application/json' };
    for (const h of Array.isArray(cfg.headers) ? cfg.headers : []) if (h?.key) headers[h.key] = String(h.value ?? '');
    if (cfg.headers && !Array.isArray(cfg.headers) && typeof cfg.headers === 'object') Object.assign(headers, cfg.headers);
    if (Array.isArray(credentials.headers)) for (const h of credentials.headers) if (h?.key) headers[h.key] = String(h.value ?? '');
    else if (credentials.headers && typeof credentials.headers === 'object') Object.assign(headers, credentials.headers);
    const authType = cfg.authType ?? 'none';
    if (authType === 'apikey' && credentials.apiKey) headers['x-api-key'] = String(credentials.apiKey);
    if (authType === 'bearer' && credentials.bearerToken) headers.authorization = `Bearer ${credentials.bearerToken}`;
    if (authType === 'basic' && credentials.basicAuth) headers.authorization = `Basic ${Buffer.from(String(credentials.basicAuth)).toString('base64')}`;
    const query = { ...(cfg.query ?? {}), ...(input.query ?? {}) }; for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
    const method = String(input.method ?? cfg.method ?? api.method).toUpperCase();
    let body: string | undefined;
    if (!['GET', 'HEAD'].includes(method)) { const value = input.body ?? cfg.body ?? {}; body = typeof value === 'string' ? value : JSON.stringify(value); if (Buffer.byteLength(body) > config.maxRequestBytes) throw new Error('Request body exceeds configured size limit'); headers['content-type'] ??= 'application/json'; }
    let lastError: unknown;
    const retries = Math.min(3, Math.max(0, Number(cfg.retryCount ?? 0)));
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const response = await safeFetch(url.toString(), { method, headers, body, timeoutMs: Number(cfg.timeoutMs ?? 15_000), maxResponseBytes: config.maxResponseBytes });
        const text = await response.text(); let data: any; try { data = JSON.parse(text); } catch { data = text; }
        if (!response.ok) { const e: any = new Error(`Custom API returned HTTP ${response.status}`); e.statusCode = response.status === 429 ? 429 : 502; throw e; }
        const mapping = cfg.responseMapping ?? {}; const mapped: Record<string, any> = {};
        for (const [key, path] of Object.entries(mapping)) mapped[key] = typeof path === 'string' ? getPath(data, path.replace(/^\$\.?/, '')) : path;
        return { mode: 'live', status: response.status, data: Object.keys(mapping).length ? mapped : data };
      } catch (error) { lastError = error; if (attempt < retries && ((error as any).statusCode === 429 || (error as any).statusCode === 502)) continue; throw new Error(safeError(error)); }
    }
    throw new Error(safeError(lastError));
  }
}
