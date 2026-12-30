/**
 * Connector registry + real provider API actions.
 *
 * Every connector declares: authentication, real endpoint, HTTP method,
 * headers, query params, request body, input validation, output mapping,
 * error handling, rate-limit handling, retry policy, connection testing.
 *
 * Honesty rules:
 *  - Provider not configured  -> { status: 'configuration-required' }
 *  - Action not implemented   -> { status: 'unavailable' } (never simulated)
 *  - Real call made           -> { status: 'ok', mode: 'live', result }
 */
import { assertSafeOutboundUrl } from './security.js';
import { config } from './config.js';

export type ConnectorStatus = 'ok' | 'configuration-required' | 'unavailable' | 'error';

export interface ConnectorActionResult {
  status: ConnectorStatus;
  mode?: 'live' | 'demo';
  connector?: string;
  action?: string;
  result?: unknown;
  error?: string;
  retryable?: boolean;
  rateLimited?: boolean;
}

export interface ConnectorAction {
  id: string;
  name: string;
  description: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Path template, e.g. /users/{id}/messages */
  path: string;
  /** Required input fields */
  inputs: string[];
  /** Whether this action is implemented against the real API. */
  implemented: boolean;
}

export interface ConnectorDef {
  id: string;
  name: string;
  category: string;
  authType: 'oauth' | 'apikey' | 'bearer' | 'basic' | 'webhook';
  baseUrl: string;
  /** Env var holding the credential (or OAuth access token source). */
  credentialEnv?: string;
  /** OAuth provider id when authType=oauth (resolved via oauthConnections). */
  oauthProvider?: string;
  actions: ConnectorAction[];
  testAction?: string;
}

const A = (id: string, name: string, description: string, method: ConnectorAction['method'], path: string, inputs: string[] = [], implemented = true): ConnectorAction => ({ id, name, description, method, path, inputs, implemented });

export const CONNECTOR_SEED: ConnectorDef[] = [
  // ---- Google ----
  { id: 'gmail', name: 'Gmail', category: 'google', authType: 'oauth', baseUrl: 'https://gmail.googleapis.com/gmail/v1', oauthProvider: 'google', credentialEnv: 'GOOGLE_ACCESS_TOKEN', testAction: 'get-profile', actions: [
    A('list-messages', 'List Messages', 'List messages in a mailbox', 'GET', '/users/{userId}/messages', ['userId']),
    A('get-message', 'Get Message', 'Fetch a single message by id', 'GET', '/users/{userId}/messages/{id}', ['userId', 'id']),
    A('send-message', 'Send Message', 'Send an email (RFC822 base64url raw)', 'POST', '/users/{userId}/messages/send', ['userId', 'raw']),
    A('get-profile', 'Get Profile', 'Get the authenticated user profile', 'GET', '/users/{userId}/profile', ['userId']),
    A('list-labels', 'List Labels', 'List mailbox labels', 'GET', '/users/{userId}/labels', ['userId']),
    A('modify-message', 'Modify Message', 'Add/remove labels on a message', 'POST', '/users/{userId}/messages/{id}/modify', ['userId', 'id', 'addLabelIds']),
  ]},
  { id: 'google-sheets', name: 'Google Sheets', category: 'google', authType: 'oauth', baseUrl: 'https://sheets.googleapis.com/v4', oauthProvider: 'google', credentialEnv: 'GOOGLE_ACCESS_TOKEN', testAction: 'get-spreadsheet', actions: [
    A('get-spreadsheet', 'Get Spreadsheet', 'Read spreadsheet metadata + values', 'GET', '/spreadsheets/{spreadsheetId}', ['spreadsheetId']),
    A('append-row', 'Append Row', 'Append values to a range', 'POST', '/spreadsheets/{spreadsheetId}/values/{range}:append', ['spreadsheetId', 'range', 'values']),
    A('update-range', 'Update Range', 'Write values to a range', 'PUT', '/spreadsheets/{spreadsheetId}/values/{range}', ['spreadsheetId', 'range', 'values']),
    A('get-values', 'Get Values', 'Read a range of values', 'GET', '/spreadsheets/{spreadsheetId}/values/{range}', ['spreadsheetId', 'range']),
  ]},
  { id: 'google-drive', name: 'Google Drive', category: 'google', authType: 'oauth', baseUrl: 'https://www.googleapis.com/drive/v3', oauthProvider: 'google', credentialEnv: 'GOOGLE_ACCESS_TOKEN', testAction: 'list-files', actions: [
    A('list-files', 'List Files', 'List files with optional query', 'GET', '/files', []),
    A('get-file', 'Get File', 'Get file metadata', 'GET', '/files/{fileId}', ['fileId']),
    A('create-file', 'Create File', 'Create a file (metadata)', 'POST', '/files', ['name']),
    A('delete-file', 'Delete File', 'Delete a file', 'DELETE', '/files/{fileId}', ['fileId']),
  ]},
  { id: 'google-calendar', name: 'Google Calendar', category: 'google', authType: 'oauth', baseUrl: 'https://www.googleapis.com/calendar/v3', oauthProvider: 'google', credentialEnv: 'GOOGLE_ACCESS_TOKEN', testAction: 'list-calendars', actions: [
    A('list-calendars', 'List Calendars', 'List available calendars', 'GET', '/users/me/calendarList', []),
    A('list-events', 'List Events', 'List events on a calendar', 'GET', '/calendars/{calendarId}/events', ['calendarId']),
    A('create-event', 'Create Event', 'Create a calendar event', 'POST', '/calendars/{calendarId}/events', ['calendarId', 'summary', 'start', 'end']),
    A('delete-event', 'Delete Event', 'Delete a calendar event', 'DELETE', '/calendars/{calendarId}/events/{eventId}', ['calendarId', 'eventId']),
  ]},
  // ---- Communication ----
  { id: 'telegram', name: 'Telegram', category: 'communication', authType: 'apikey', baseUrl: 'https://api.telegram.org', credentialEnv: 'TELEGRAM_BOT_TOKEN', testAction: 'get-me', actions: [
    A('send-message', 'Send Message', 'Send a message to a chat', 'POST', '/bot{token}/sendMessage', ['chat_id', 'text']),
    A('get-me', 'Get Bot Info', 'Verify bot token', 'GET', '/bot{token}/getMe', []),
    A('get-updates', 'Get Updates', 'Poll incoming updates', 'GET', '/bot{token}/getUpdates', []),
    A('send-photo', 'Send Photo', 'Send a photo by URL', 'POST', '/bot{token}/sendPhoto', ['chat_id', 'photo']),
  ]},
  { id: 'slack', name: 'Slack', category: 'communication', authType: 'oauth', baseUrl: 'https://slack.com/api', oauthProvider: 'slack', credentialEnv: 'SLACK_BOT_TOKEN', testAction: 'auth-test', actions: [
    A('post-message', 'Post Message', 'Post a message to a channel', 'POST', '/chat.postMessage', ['channel', 'text']),
    A('auth-test', 'Auth Test', 'Verify token', 'POST', '/auth.test', []),
    A('list-channels', 'List Channels', 'List conversations', 'GET', '/conversations.list', []),
    A('get-history', 'Channel History', 'Read channel history', 'GET', '/conversations.history', ['channel']),
  ]},
  { id: 'discord', name: 'Discord', category: 'communication', authType: 'webhook', baseUrl: 'https://discord.com/api/webhooks', credentialEnv: 'DISCORD_WEBHOOK_URL', testAction: 'send-message', actions: [
    A('send-message', 'Send Message', 'Post via incoming webhook', 'POST', '/{webhookId}/{webhookToken}', ['content']),
    A('send-embed', 'Send Embed', 'Post a rich embed via webhook', 'POST', '/{webhookId}/{webhookToken}', ['embeds']),
  ]},
  // ---- AI ----
  { id: 'openai', name: 'OpenAI', category: 'ai', authType: 'apikey', baseUrl: 'https://api.openai.com/v1', credentialEnv: 'OPENAI_API_KEY', testAction: 'list-models', actions: [
    A('chat-completion', 'Chat Completion', 'Create a chat completion', 'POST', '/chat/completions', ['model', 'messages']),
    A('list-models', 'List Models', 'List available models', 'GET', '/models', []),
    A('create-embedding', 'Create Embedding', 'Create text embeddings', 'POST', '/embeddings', ['model', 'input']),
  ]},
  { id: 'gemini', name: 'Google Gemini', category: 'ai', authType: 'apikey', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', credentialEnv: 'GEMINI_API_KEY', testAction: 'list-models', actions: [
    A('generate-content', 'Generate Content', 'Generate content with a model', 'POST', '/models/{model}:generateContent', ['model', 'contents']),
    A('list-models', 'List Models', 'List available models', 'GET', '/models', []),
  ]},
  { id: 'anthropic', name: 'Anthropic Claude', category: 'ai', authType: 'apikey', baseUrl: 'https://api.anthropic.com/v1', credentialEnv: 'ANTHROPIC_API_KEY', testAction: 'create-message', actions: [
    A('create-message', 'Create Message', 'Create a message (completion)', 'POST', '/messages', ['model', 'messages']),
    A('list-models', 'List Models', 'List available models', 'GET', '/models', [], false),
  ]},
  // ---- Developer ----
  { id: 'github', name: 'GitHub', category: 'developer', authType: 'oauth', baseUrl: 'https://api.github.com', oauthProvider: 'github', credentialEnv: 'GITHUB_TOKEN', testAction: 'get-user', actions: [
    A('get-user', 'Get User', 'Get authenticated user', 'GET', '/user', []),
    A('list-repos', 'List Repos', 'List repositories', 'GET', '/user/repos', []),
    A('list-issues', 'List Issues', 'List issues in a repo', 'GET', '/repos/{owner}/{repo}/issues', ['owner', 'repo']),
    A('create-issue', 'Create Issue', 'Create an issue', 'POST', '/repos/{owner}/{repo}/issues', ['owner', 'repo', 'title']),
    A('list-pulls', 'List Pull Requests', 'List pull requests', 'GET', '/repos/{owner}/{repo}/pulls', ['owner', 'repo']),
    A('create-pull', 'Create Pull Request', 'Create a pull request', 'POST', '/repos/{owner}/{repo}/pulls', ['owner', 'repo', 'title', 'head', 'base']),
  ]},
  { id: 'gitlab', name: 'GitLab', category: 'developer', authType: 'apikey', baseUrl: 'https://gitlab.com/api/v4', credentialEnv: 'GITLAB_TOKEN', testAction: 'get-user', actions: [
    A('get-user', 'Get User', 'Get authenticated user', 'GET', '/user', []),
    A('list-projects', 'List Projects', 'List projects', 'GET', '/projects', []),
    A('list-issues', 'List Issues', 'List project issues', 'GET', '/projects/{id}/issues', ['id']),
    A('create-issue', 'Create Issue', 'Create a project issue', 'POST', '/projects/{id}/issues', ['id', 'title']),
  ]},
  // ---- Productivity ----
  { id: 'notion', name: 'Notion', category: 'productivity', authType: 'oauth', baseUrl: 'https://api.notion.com/v1', oauthProvider: 'notion', credentialEnv: 'NOTION_TOKEN', testAction: 'get-self', actions: [
    A('search', 'Search', 'Search workspace content', 'POST', '/search', []),
    A('get-self', 'Get Bot User', 'Verify token', 'GET', '/users/me', []),
    A('create-page', 'Create Page', 'Create a page', 'POST', '/pages', ['parent', 'properties']),
    A('query-database', 'Query Database', 'Query a database', 'POST', '/databases/{database_id}/query', ['database_id']),
  ]},
  { id: 'airtable', name: 'Airtable', category: 'productivity', authType: 'apikey', baseUrl: 'https://api.airtable.com/v0', credentialEnv: 'AIRTABLE_TOKEN', testAction: 'list-bases', actions: [
    A('list-bases', 'List Bases', 'List accessible bases', 'GET', '/meta/bases', []),
    A('list-records', 'List Records', 'List records in a table', 'GET', '/{baseId}/{table}', ['baseId', 'table']),
    A('create-record', 'Create Record', 'Create a record', 'POST', '/{baseId}/{table}', ['baseId', 'table', 'fields']),
    A('update-record', 'Update Record', 'Update a record', 'PATCH', '/{baseId}/{table}', ['baseId', 'table', 'records']),
  ]},
  { id: 'trello', name: 'Trello', category: 'productivity', authType: 'apikey', baseUrl: 'https://api.trello.com/1', credentialEnv: 'TRELLO_API_KEY', testAction: 'get-member', actions: [
    A('get-member', 'Get Member', 'Get authenticated member', 'GET', '/members/me', []),
    A('list-boards', 'List Boards', 'List boards', 'GET', '/members/me/boards', []),
    A('create-card', 'Create Card', 'Create a card', 'POST', '/cards', ['idList', 'name']),
    A('list-cards', 'List Cards', 'List cards on a board', 'GET', '/boards/{id}/cards', ['id']),
  ]},
  // ---- E-commerce ----
  { id: 'shopify', name: 'Shopify', category: 'ecommerce', authType: 'oauth', baseUrl: 'https://{shop}.myshopify.com/admin/api/2024-01', oauthProvider: 'shopify', credentialEnv: 'SHOPIFY_ACCESS_TOKEN', testAction: 'list-orders', actions: [
    A('list-orders', 'List Orders', 'List orders', 'GET', '/orders.json', []),
    A('list-products', 'List Products', 'List products', 'GET', '/products.json', []),
    A('get-order', 'Get Order', 'Get a single order', 'GET', '/orders/{id}.json', ['id']),
    A('list-customers', 'List Customers', 'List customers', 'GET', '/customers.json', []),
  ]},
  { id: 'woocommerce', name: 'WooCommerce', category: 'ecommerce', authType: 'apikey', baseUrl: 'https://{store}/wp-json/wc/v3', credentialEnv: 'WOOCOMMERCE_API_KEY', testAction: 'list-orders', actions: [
    A('list-orders', 'List Orders', 'List orders', 'GET', '/orders', []),
    A('list-products', 'List Products', 'List products', 'GET', '/products', []),
    A('create-order', 'Create Order', 'Create an order', 'POST', '/orders', ['payment_method']),
  ]},
  // ---- Database ----
  { id: 'postgresql', name: 'PostgreSQL', category: 'database', authType: 'apikey', baseUrl: '', credentialEnv: 'DATABASE_URL', testAction: 'query', actions: [
    A('query', 'Run Query', 'Execute a parameterized SQL query', 'POST', '/query', ['query']),
  ]},
  { id: 'mysql', name: 'MySQL', category: 'database', authType: 'apikey', baseUrl: '', credentialEnv: 'MYSQL_URL', testAction: 'query', actions: [
    A('query', 'Run Query', 'Execute a parameterized SQL query', 'POST', '/query', ['query']),
  ]},
  { id: 'supabase', name: 'Supabase', category: 'database', authType: 'apikey', baseUrl: 'https://{project}.supabase.co/rest/v1', credentialEnv: 'SUPABASE_SERVICE_ROLE_KEY', testAction: 'list-tables', actions: [
    A('list-tables', 'List Tables', 'List tables via OpenAPI', 'GET', '/', []),
    A('select-rows', 'Select Rows', 'Select rows from a table', 'GET', '/{table}', ['table']),
    A('insert-rows', 'Insert Rows', 'Insert rows into a table', 'POST', '/{table}', ['table', 'rows']),
  ]},
];

export const CONNECTOR_BY_ID = new Map(CONNECTOR_SEED.map(c => [c.id, c]));

/** Resolve the credential for a connector: OAuth access token, env var, or stored credential. */
export async function resolveConnectorCredential(
  def: ConnectorDef,
  opts: { oauthToken?: string | null; storedCredential?: string | null },
): Promise<string | null> {
  if (def.authType === 'oauth' && opts.oauthToken) return opts.oauthToken;
  if (def.credentialEnv && process.env[def.credentialEnv]) return process.env[def.credentialEnv]!;
  if (opts.storedCredential) return opts.storedCredential;
  return null;
}

function fillPath(template: string, params: Record<string, unknown>): string {
  return template.replace(/\{(\w+)\}/g, (_m, k) => encodeURIComponent(String(params[k] ?? '')));
}

export interface ConnectorCallOptions {
  credential?: string | null;
  timeoutMs?: number;
  maxRetries?: number;
  demoMode?: boolean;
}

/**
 * Execute a real connector action. Returns honest status:
 *  - configuration-required when no credential
 *  - unavailable when the action is not implemented
 *  - ok/live when the real API call succeeded
 *  - error with retryable/rateLimited flags otherwise
 */
export async function callConnector(connectorId: string, actionId: string, input: Record<string, unknown>, opts: ConnectorCallOptions = {}): Promise<ConnectorActionResult> {
  const def = CONNECTOR_BY_ID.get(connectorId);
  if (!def) return { status: 'unavailable', error: `Unknown connector: ${connectorId}` };
  const action = def.actions.find(a => a.id === actionId);
  if (!action) return { status: 'unavailable', connector: connectorId, action: actionId, error: `Unknown action: ${actionId}` };
  if (!action.implemented) return { status: 'unavailable', connector: connectorId, action: actionId, error: `${def.name} "${action.name}" is not implemented yet.` };

  const credential = opts.credential ?? null;
  if (!credential) {
    return { status: 'configuration-required', connector: connectorId, action: actionId, error: `${def.name} is not configured. Provide a credential (${def.credentialEnv ?? def.oauthProvider ?? 'see docs'}) or connect via OAuth.` };
  }

  // Validate required inputs
  const missing = action.inputs.filter(k => input[k] === undefined || input[k] === null || input[k] === '');
  if (missing.length) return { status: 'error', connector: connectorId, action: actionId, error: `Missing required inputs: ${missing.join(', ')}` };

  // Database connectors run via pg/mysql drivers, not HTTP.
  if (connectorId === 'postgresql') return runDbConnector('postgres', input, opts);
  if (connectorId === 'mysql') return runDbConnector('mysql', input, opts);

  const maxRetries = Math.min(opts.maxRetries ?? 2, 5);
  let lastErr: Error | null = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const result = await doHttpCall(def, action, input, credential, opts.timeoutMs ?? 15000);
      return { status: 'ok', mode: 'live', connector: connectorId, action: actionId, result };
    } catch (e: any) {
      lastErr = e;
      const rateLimited = e.status === 429;
      const retryable = rateLimited || e.status >= 500 || e.code === 'ETIMEDOUT' || e.code === 'ECONNRESET';
      if (!retryable || attempt === maxRetries) {
        return { status: 'error', connector: connectorId, action: actionId, error: e.message, retryable, rateLimited };
      }
      const backoff = rateLimited ? Math.min(1000 * 2 ** attempt, 8000) : Math.min(500 * 2 ** attempt, 4000);
      await new Promise(r => setTimeout(r, backoff));
    }
  }
  return { status: 'error', connector: connectorId, action: actionId, error: lastErr?.message ?? 'Unknown error', retryable: true };
}

async function doHttpCall(def: ConnectorDef, action: ConnectorAction, input: Record<string, unknown>, credential: string, timeoutMs: number): Promise<unknown> {
  // Build URL
  let base = def.baseUrl;
  base = base.replace('{shop}', String(input.shop ?? process.env.SHOPIFY_SHOP ?? ''));
  base = base.replace('{store}', String(input.store ?? process.env.WOOCOMMERCE_STORE ?? ''));
  base = base.replace('{project}', String(input.project ?? process.env.SUPABASE_PROJECT ?? ''));
  let path = fillPath(action.path, input);
  // Special path params
  path = path.replace('{token}', credential);
  if (def.id === 'discord') {
    const u = new URL(credential);
    path = `${u.pathname}${u.search}`;
    base = u.origin;
  }
  const url = await assertSafeOutboundUrl(`${base}${path}`);
  const headers: Record<string, string> = { accept: 'application/json' };
  const bodyParams: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (action.path.includes(`{${k}}`) || ['shop', 'store', 'project'].includes(k)) continue;
    bodyParams[k] = v;
  }
  // Auth headers per connector
  switch (def.id) {
    case 'telegram': break; // token in path
    case 'slack': headers['authorization'] = `Bearer ${credential}`; break;
    case 'discord': break; // webhook URL
    case 'openai': headers['authorization'] = `Bearer ${credential}`; break;
    case 'anthropic': headers['x-api-key'] = credential; headers['anthropic-version'] = '2023-06-01'; break;
    case 'gemini': break; // key via query appended below
    case 'github': headers['authorization'] = `Bearer ${credential}`; headers['accept'] = 'application/vnd.github+json'; break;
    case 'gitlab': headers['private-token'] = credential; break;
    case 'notion': headers['authorization'] = `Bearer ${credential}`; headers['notion-version'] = '2022-06-28'; break;
    case 'airtable': headers['authorization'] = `Bearer ${credential}`; break;
    case 'trello': bodyParams['key'] = credential; break;
    case 'shopify': headers['x-shopify-access-token'] = credential; break;
    case 'woocommerce': break; // basic auth below
    case 'supabase': headers['apikey'] = credential; headers['authorization'] = `Bearer ${credential}`; break;
    default: headers['authorization'] = `Bearer ${credential}`; break;
  }
  if (def.id === 'gemini') url.searchParams.set('key', credential);
  if (def.id === 'woocommerce') {
    const [user, pass] = credential.split(':');
    if (user && pass) headers['authorization'] = `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
  }
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const init: RequestInit = { method: action.method, headers, signal: ctrl.signal, redirect: 'error' };
    if (!['GET', 'DELETE'].includes(action.method) && Object.keys(bodyParams).length) {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(bodyParams);
    }
    const res = await fetch(url, init);
    const text = await res.text();
    let data: unknown; try { data = JSON.parse(text); } catch { data = text; }
    if (!res.ok) {
      const err: any = new Error(`${def.name} HTTP ${res.status}: ${typeof data === 'object' && data ? (data as any).message ?? (data as any).error ?? res.statusText : String(data).slice(0, 200)}`);
      err.status = res.status;
      throw err;
    }
    return data;
  } finally { clearTimeout(t); }
}

async function runDbConnector(kind: 'postgres' | 'mysql', input: Record<string, unknown>, opts: ConnectorCallOptions): Promise<ConnectorActionResult> {
  const q = String(input.query ?? '').trim();
  if (!q) return { status: 'error', connector: kind, action: 'query', error: 'A SQL query is required.' };
  if (/;\s*\S/.test(q.replace(/;\s*$/, ''))) return { status: 'error', connector: kind, action: 'query', error: 'Multiple SQL statements are not allowed.' };
  const url = kind === 'postgres' ? process.env.DATABASE_URL : process.env.MYSQL_URL;
  if (!url) return { status: 'configuration-required', connector: kind, action: 'query', error: `${kind === 'postgres' ? 'PostgreSQL' : 'MySQL'} is not configured (missing ${kind === 'postgres' ? 'DATABASE_URL' : 'MYSQL_URL'}).` };
  if (kind === 'postgres') {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: url });
    try { const r = await pool.query(q, Array.isArray(input.params) ? input.params : []); return { status: 'ok', mode: 'live', connector: kind, action: 'query', result: { rows: r.rows, rowCount: r.rowCount } }; }
    finally { await pool.end(); }
  }
  // MySQL via mysql2 if available; otherwise report unavailable (no fake success).
  try {
    const mysqlSpec = 'mysql2' + '/promise';
    const mysql: any = await import(mysqlSpec);
    const conn = await mysql.createConnection(url);
    try { const [rows] = await conn.query(q, Array.isArray(input.params) ? input.params : []); return { status: 'ok', mode: 'live', connector: kind, action: 'query', result: { rows } }; }
    finally { await conn.end(); }
  } catch (e: any) {
    if (e.code === 'ERR_MODULE_NOT_FOUND') return { status: 'unavailable', connector: kind, action: 'query', error: 'MySQL driver (mysql2) is not installed. Install it to enable MySQL connector.' };
    throw e;
  }
}

/** Connection test for a connector. */
export async function testConnector(connectorId: string, credential: string | null): Promise<ConnectorActionResult> {
  const def = CONNECTOR_BY_ID.get(connectorId);
  if (!def) return { status: 'unavailable', error: `Unknown connector: ${connectorId}` };
  const testAction = def.testAction ?? def.actions[0]?.id;
  if (!testAction) return { status: 'unavailable', connector: connectorId, error: 'No testable action.' };
  const input: Record<string, unknown> = { userId: 'me' };
  if (connectorId === 'gmail') input.userId = 'me';
  if (connectorId === 'google-sheets') input.spreadsheetId = 'test';
  return callConnector(connectorId, testAction, input, { credential });
}

export function connectorCatalog() {
  return CONNECTOR_SEED.map(c => ({ id: c.id, name: c.name, category: c.category, authType: c.authType, baseUrl: c.baseUrl, actions: c.actions, configured: Boolean(c.credentialEnv && process.env[c.credentialEnv]) }));
}
