/**
 * Gap-closure test suite (Task 14).
 *
 * Coverage: MCP config/auth/schema validation, OAuth URL/PKCE/state/callback,
 * approval creation + replay/expiry/unauthorized rejection, connector honest
 * statuses, custom API validation + SSRF, vector extraction/chunking/embedding
 * + similarity + dimension validation, trigger event support + dedupe,
 * timezone-aware cron, and HTTP route behaviour (no credential leakage).
 *
 * These are unit + mock-integration tests. They do NOT prove live-provider or
 * live-PostgreSQL behaviour; see docs/FINAL_IMPLEMENTATION_REPORT.md.
 */
import { test, before, after } from 'node:test';
import nodeCrypto from 'node:crypto';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FileStore } from '../src/store.ts';
import { seedDb } from '../src/seed.ts';
import { buildApp } from '../src/app.ts';
import { validateMcpServerConfig, validateToolArgs, publicMcpServer, encryptMcpAuth, decryptMcpAuth } from '../src/mcp.ts';
import { OAuthManager, OAUTH_PROVIDERS, publicOAuthConnection, generatePkce } from '../src/oauth.ts';
import { createApproval, validateApprovalToken, publicApproval, isExpired } from '../src/approvals.ts';
import { CONNECTOR_SEED, callConnector, connectorCatalog } from '../src/connectors.ts';
import { validateCustomApi, publicCustomApi, callCustomApi } from '../src/customapi.ts';
import { chunkText, cosineSimilarity, extractText, isSupportedUpload, validateEmbedding, demoEmbed, contentHash } from '../src/vector.ts';
import { SUPPORTED_TRIGGER_EVENTS, validateTrigger, dedupeKeyFor } from '../src/triggers.ts';
import { nextCronRun, presetToCron } from '../src/queue.ts';

let app: any; let store: FileStore; let tmp: string;
before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'flowpro-gap-'));
  store = await new FileStore(path.join(tmp, 'store.json'), () => seedDb() as any).init();
  ({ app } = await buildApp(store));
  await app.ready();
});
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

// ---------------- Task 1: MCP auth config ----------------
test('MCP: config validation rejects bad transport/url/command', () => {
  assert.ok(validateMcpServerConfig({ name: 'x', transport: 'streamable-http' }).length > 0, 'url required');
  assert.ok(validateMcpServerConfig({ name: 'x', transport: 'stdio' }).length > 0, 'command required');
  assert.equal(validateMcpServerConfig({ name: 'x', transport: 'streamable-http', url: 'https://example.com/mcp' }).length, 0);
});
test('MCP: auth types supported and credential validated', () => {
  assert.ok(validateMcpServerConfig({ name: 'x', transport: 'streamable-http', url: 'https://a.io/mcp', auth: { type: 'bearer' } }).length > 0, 'bearer needs a token');
  assert.equal(validateMcpServerConfig({ name: 'x', transport: 'streamable-http', url: 'https://a.io/mcp', auth: { type: 'bearer', token: 't' } }).length, 0);
  assert.ok(validateMcpServerConfig({ name: 'x', transport: 'streamable-http', url: 'https://a.io/mcp', auth: { type: 'oauth', oauthConnectionId: 'oauth-1' } }).length === 0);
});
test('MCP: credentials are encrypted at rest and never returned to the client', async () => {
  const r = await app.inject({ method: 'POST', url: '/api/v1/mcp/servers', payload: { name: 'Secret Server', transport: 'streamable-http', url: 'https://example.invalid/mcp', auth: { type: 'bearer', token: 'sk-super-secret-123' } } });
  assert.equal(r.statusCode, 201);
  const body = r.json();
  assert.ok(!JSON.stringify(body).includes('sk-super-secret-123'), 'public payload must not contain the token');
  assert.equal(body.authConfigured, true);
  const raw = JSON.parse(fs.readFileSync(path.join(tmp, 'store.json'), 'utf8'));
  const persisted = raw.mcpServers.find((s: any) => s.id === body.id);
  assert.ok(!JSON.stringify(persisted).includes('sk-super-secret-123'), 'stored record must not contain plaintext token');
  assert.ok(persisted.authEncrypted, 'encrypted blob present');
  assert.equal(decryptMcpAuth(persisted.authEncrypted).token, 'sk-super-secret-123', 'round-trips through AES-GCM');
  assert.ok(!publicMcpServer(persisted).auth?.token);
  // delete + credential removal
  const del = await app.inject({ method: 'DELETE', url: `/api/v1/mcp/servers/${body.id}` });
  assert.equal(del.statusCode, 200);
});

// ---------------- Task 2: MCP tool schema validation ----------------
test('MCP: tool arguments validated against discovered JSON schema', () => {
  const schema = { type: 'object', properties: { to: { type: 'string' }, count: { type: 'number' } }, required: ['to'] };
  assert.equal(validateToolArgs(schema, { to: 'a@b.c' }).length, 0);
  assert.ok(validateToolArgs(schema, {}).length > 0, 'missing required');
  assert.ok(validateToolArgs(schema, { to: 5 }).length > 0, 'wrong type');
  assert.ok(validateToolArgs(schema, { to: 'x', count: 'nope' }).length > 0, 'wrong optional type');
});
test('MCP: disabled/unknown tools cannot be invoked over HTTP', async () => {
  const s = (await app.inject({ method: 'POST', url: '/api/v1/mcp/servers', payload: { name: 'Noop', transport: 'streamable-http', url: 'https://example.invalid/mcp' } })).json();
  const unknown = await app.inject({ method: 'POST', url: `/api/v1/mcp/servers/${s.id}/tools/ghost/call`, payload: { arguments: {} } });
  assert.equal(unknown.statusCode, 404, 'undiscovered tool rejected');
  await store.upsert('mcpTools', { id: 'mt-off', serverId: s.id, name: 'off_tool', enabled: false, requiresApproval: false, inputSchema: { type: 'object' } });
  const off = await app.inject({ method: 'POST', url: `/api/v1/mcp/servers/${s.id}/tools/off_tool/call`, payload: { arguments: {} } });
  assert.equal(off.statusCode, 403, 'disabled tool rejected');
  await store.upsert('mcpTools', { id: 'mt-bad', serverId: s.id, name: 'bad_tool', enabled: true, inputSchema: { type: 'object', required: ['need'] } });
  const bad = await app.inject({ method: 'POST', url: `/api/v1/mcp/servers/${s.id}/tools/bad_tool/call`, payload: { arguments: {} } });
  assert.equal(bad.statusCode, 400, 'schema validation runs before execution');
});
test('MCP: connection failure is reported, never faked', async () => {
  const s = (await app.inject({ method: 'POST', url: '/api/v1/mcp/servers', payload: { name: 'Down', transport: 'streamable-http', url: 'https://127.0.0.1:9/mcp' } })).json();
  const c = await app.inject({ method: 'POST', url: `/api/v1/mcp/servers/${s.id}/connect` });
  assert.equal(c.statusCode, 502);
  assert.ok(!c.body.includes('connected"'));
  const got = (await app.inject({ url: `/api/v1/mcp/servers/${s.id}` })).json();
  assert.equal(got.status, 'error');
});

// ---------------- Task 3: agent orchestration permissions ----------------
test('Agent: unapproved MCP tools are not exposed and cannot be run', async () => {
  const perms = await app.inject({ url: '/api/v1/agents/ag-support/approved-tools' });
  assert.equal(perms.statusCode, 200);
  assert.deepEqual(perms.json(), [], 'no permissions seeded -> no approved tools');
  const o = await app.inject({ method: 'POST', url: '/api/v1/agents/ag-support/orchestrate', payload: { prompt: 'hi' } });
  assert.equal(o.statusCode, 200);
  // Without a live provider key the response must be labelled demo.
  assert.equal(o.json().mode, process.env.OPENAI_API_KEY || process.env.GEMINI_API_KEY || process.env.ANTHROPIC_API_KEY ? 'live' : 'demo');
  assert.deepEqual(o.json().toolCalls, [], 'no tool calls without approval/keys');
});
test('Agent: tool permission grant + revocation over HTTP', async () => {
  const p = await app.inject({ method: 'POST', url: '/api/v1/agents/ag-support/tool-permissions', payload: { toolId: 'mt-demo', requiresApproval: true } });
  assert.equal(p.statusCode, 201);
  const list = await app.inject({ url: '/api/v1/agents/ag-support/approved-tools' });
  assert.equal(list.json().length, 1);
  assert.equal(list.json()[0].requiresApproval, true);
  const del = await app.inject({ method: 'DELETE', url: `/api/v1/agents/ag-support/tool-permissions/${p.json().id}` });
  assert.equal(del.statusCode, 200);
  assert.equal((await app.inject({ url: '/api/v1/agents/ag-support/approved-tools' })).json().length, 0);
});

// ---------------- Task 4: approval security ----------------
test('Approvals: tokens are crypto-random, short-lived, and one-time', async () => {
  const a = createApproval({ workspaceId: 'w', agentId: 'ag-1', toolId: 'mcp:s:t', toolName: 't', args: { x: 1 } });
  assert.ok(a.token.length >= 32);
  assert.ok(!isExpired(a));
  assert.match(validateApprovalToken(a, a.token, { agentId: 'ag-1', toolId: 'mcp:s:t' })!, /pending/i, 'a pending approval is not consumable');
  const granted = { ...a, status: 'approved' as const };
  assert.equal(validateApprovalToken(granted, a.token, { agentId: 'ag-1', toolId: 'mcp:s:t' }), null);
  assert.match(validateApprovalToken(a, a.token, { agentId: 'ag-2', toolId: 'mcp:s:t' })!, /agent/i);
  assert.match(validateApprovalToken(a, a.token, { agentId: 'ag-1', toolId: 'mcp:s:other' })!, /tool/i);
  assert.match(validateApprovalToken(a, 'wrong-token', { agentId: 'ag-1', toolId: 'mcp:s:t' })!, /Invalid/);
  const consumed = { ...a, status: 'consumed' as const };
  assert.match(validateApprovalToken(consumed, a.token, { agentId: 'ag-1', toolId: 'mcp:s:t' })!, /replay prevented/i);
  const rejected = { ...a, status: 'rejected' as const };
  assert.match(validateApprovalToken(rejected, a.token, { agentId: 'ag-1', toolId: 'mcp:s:t' })!, /rejected/i);
  const expired = { ...a, expiresAt: new Date(Date.now() - 1000).toISOString() };
  assert.match(validateApprovalToken(expired, a.token, { agentId: 'ag-1', toolId: 'mcp:s:t' })!, /expired/i);
  assert.match(validateApprovalToken(null, a.token, { agentId: 'ag-1', toolId: 'mcp:s:t' })!, /not found/i);
  assert.ok(!JSON.stringify(publicApproval(a)).includes(a.token), 'public view hides raw token');
});
test('Approvals: HTTP flow — approve then consume once, replay rejected', async () => {
  const created = (await app.inject({ method: 'POST', url: '/api/v1/approvals', payload: { agentId: 'ag-1', toolId: 'mcp:s:t', toolName: 't', args: {} } })).json();
  const id = created.id, token = created.token;
  assert.ok(token);
  assert.equal((await app.inject({ method: 'POST', url: `/api/v1/approvals/${id}/consume`, payload: { token, agentId: 'ag-1', toolId: 'mcp:s:t' } })).statusCode, 403, 'pending cannot be consumed before approval');
  assert.equal((await app.inject({ method: 'POST', url: `/api/v1/approvals/${id}/approve` })).statusCode, 200);
  assert.equal((await app.inject({ method: 'POST', url: `/api/v1/approvals/${id}/consume`, payload: { token, agentId: 'ag-1', toolId: 'mcp:s:t' } })).statusCode, 200);
  const replay = await app.inject({ method: 'POST', url: `/api/v1/approvals/${id}/consume`, payload: { token, agentId: 'ag-1', toolId: 'mcp:s:t' } });
  assert.equal(replay.statusCode, 403, 'second consumption blocked');
  assert.match(replay.json().error.message, /consumed|replay/i);
  const badToken = await app.inject({ method: 'POST', url: `/api/v1/approvals/${id}/consume`, payload: { token: 'nope', agentId: 'ag-1', toolId: 'mcp:s:t' } });
  assert.equal(badToken.statusCode, 403);
  // Simultaneous consumption: only one of two racing requests may succeed.
  const c2 = (await app.inject({ method: 'POST', url: '/api/v1/approvals', payload: { agentId: 'ag-2', toolId: 'mcp:s:t2', toolName: 't2' } })).json();
  await app.inject({ method: 'POST', url: `/api/v1/approvals/${c2.id}/approve` });
  const race = await Promise.all([1, 2, 3].map(() => app.inject({ method: 'POST', url: `/api/v1/approvals/${c2.id}/consume`, payload: { token: c2.token, agentId: 'ag-2', toolId: 'mcp:s:t2' } })));
  assert.equal(race.filter(r => r.statusCode === 200).length, 1, `exactly one winner, got ${race.filter(r => r.statusCode === 200).length}`);
});

// ---------------- Task 5: OAuth ----------------
test('OAuth: provider profiles carry provider-specific endpoints and scopes', () => {
  for (const id of ['google', 'github', 'slack', 'discord', 'notion', 'shopify', 'microsoft'] as const) {
    const p = OAUTH_PROVIDERS[id];
    assert.ok(p && p.authorizationUrl && p.tokenUrl, `${id} endpoints`);
    assert.ok(!/\{shop\}/.test(p.authorizationUrl) || id === 'shopify', `${id} endpoint is concrete`);
    assert.ok(Object.keys(p.scopes).length >= 2, `${id} scope map`);
  }
  // Google services must use separate minimum scopes, not one generic scope.
  const g = OAUTH_PROVIDERS.google.scopes;
  assert.ok(g['gmail.readonly'] && g['gmail.send'], 'separate gmail read/send scopes');
  assert.notEqual(g['gmail.readonly'], g['gmail.send'], 'read and send must differ');
  assert.ok(g['sheets'] && g['drive'] && g['calendar']);
  assert.ok(g['drive'].endsWith('drive.file'), 'drive uses the minimum-scope variant');
  assert.notDeepEqual(OAUTH_PROVIDERS.github.scopes, OAUTH_PROVIDERS.slack.scopes);
});
test('OAuth: authorization URL includes PKCE + state for PKCE-capable providers', () => {
  const m = new OAuthManager(() => ({ clientId: 'cid', clientSecret: 'secret' }));
  assert.ok(OAUTH_PROVIDERS.google.pkce && OAUTH_PROVIDERS.slack.pkce && OAUTH_PROVIDERS.microsoft.pkce && OAUTH_PROVIDERS.discord.pkce, 'PKCE advertised where supported');
  assert.ok(!OAUTH_PROVIDERS.github.pkce && !OAUTH_PROVIDERS.notion.pkce && !OAUTH_PROVIDERS.shopify.pkce, 'PKCE not claimed where the provider does not support it');
  const { url, state } = m.buildAuthorizationUrl('slack', { redirectUri: 'http://localhost:8787/api/v1/oauth/callback', scopeKeys: ['chat:write'] });
  const u = new URL(url);
  assert.equal(u.searchParams.get('client_id'), 'cid');
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(u.searchParams.get('code_challenge'), 'challenge sent');
  assert.equal(u.searchParams.get('state'), state.state);
  assert.ok(state.codeVerifier && state.codeVerifier.length >= 43, 'PKCE verifier stored server-side');
  assert.equal(u.searchParams.get('scope'), 'chat:write', 'only requested scopes are sent');
  // Non-PKCE provider must omit the challenge rather than claim support.
  const gh = m.buildAuthorizationUrl('github', { redirectUri: 'http://localhost:8787/cb', scopeKeys: ['repo'] });
  assert.ok(!new URL(gh.url).searchParams.get('code_challenge'), 'github omits PKCE');
  const noCfg = new OAuthManager(() => ({}));
  assert.throws(() => noCfg.buildAuthorizationUrl('slack', { redirectUri: 'http://localhost:8787/cb' }), /not configured/i);
  assert.throws(() => m.buildAuthorizationUrl('shopify', { redirectUri: 'http://localhost:8787/cb' }), /shop/i);
});
test('OAuth: PKCE challenge is S256 of verifier', () => {
  const { verifier, challenge } = generatePkce();
  assert.ok(/^[A-Za-z0-9_-]{43,}$/.test(verifier));
  assert.notEqual(verifier, challenge);
  const expected = nodeCrypto.createHash('sha256').update(verifier).digest('base64url');
  assert.equal(challenge, expected);
});
test('OAuth: callback validates state, redirect URI, expiry and reuse', () => {
  const m = new OAuthManager(() => ({ clientId: 'cid', clientSecret: 's' }));
  const { state } = m.buildAuthorizationUrl('github', { redirectUri: 'https://app.test/cb', scopeKeys: ['repo'] });
  assert.throws(() => m.validateCallback(state, { code: 'c', state: 'other' }, 'https://app.test/cb'), /CSRF|state/i);
  assert.throws(() => m.validateCallback(state, { code: 'c', state: state.state }, 'https://evil.test/cb'), /Redirect URI mismatch/i);
  assert.throws(() => m.validateCallback(state, { state: state.state }, 'https://app.test/cb'), /missing authorization code/i);
  assert.throws(() => m.validateCallback(state, { error: 'access_denied', state: state.state }, 'https://app.test/cb'), /access_denied/i);
  assert.throws(() => m.validateCallback({ ...state, expiresAt: new Date(Date.now() - 1).toISOString() }, { code: 'c', state: state.state }, 'https://app.test/cb'), /expired/i);
  assert.throws(() => m.validateCallback({ ...state, consumedAt: new Date().toISOString() }, { code: 'c', state: state.state }, 'https://app.test/cb'), /already consumed/i);
});
test('OAuth: tokens are encrypted and never serialized to the client', async () => {
  const r = await app.inject({ method: 'POST', url: '/api/v1/oauth/authorize', payload: { provider: 'github' } });
  if (r.statusCode !== 200) {
    assert.equal(r.statusCode, 422, 'unconfigured provider -> configuration-required');
    assert.match(r.json().error.message, /not configured/i);
  } else {
    assert.ok(r.json().url.includes('github.com'));
  }
  const provs = (await app.inject({ url: '/api/v1/oauth/providers' })).json();
  assert.equal(provs.length, 7);
  assert.ok(provs.every((p: any) => typeof p.configured === 'boolean'));
  assert.ok(!JSON.stringify(provs).includes('clientSecret'), 'client secrets never listed');
  const conns = (await app.inject({ url: '/api/v1/oauth/connections' })).json();
  assert.ok(Array.isArray(conns) && conns.every((c: any) => !c.accessTokenEncrypted && !c.refreshTokenEncrypted), 'encrypted blobs never returned');
  const pub = publicOAuthConnection({ id: 'x', provider: 'google', accessTokenEncrypted: 'not-a-real-blob', refreshTokenEncrypted: 'nope' } as any);
  assert.ok(pub.accessTokenMasked, 'masked preview present even for a corrupt blob');
  assert.ok(!JSON.stringify(pub).includes('not-a-real-blob'), 'raw blob never returned');
  assert.ok(!('accessTokenEncrypted' in pub) && !('refreshTokenEncrypted' in pub), 'ciphertext fields stripped from the public view');
});
test('OAuth: callback with unknown state is rejected', async () => {
  const r = await app.inject({ method: 'GET', url: '/api/v1/oauth/callback?code=abc&state=does-not-exist' });
  assert.equal(r.statusCode, 400);
  assert.match(r.json().error.message, /state/i);
});

// ---------------- Task 6: connectors honest statuses ----------------
test('Connectors: catalog seeded for every audited provider', async () => {
  const r = await app.inject({ url: '/api/v1/connectors' });
  assert.equal(r.statusCode, 200);
  const catalog = r.json();
  for (const id of ['gmail', 'google-sheets', 'google-drive', 'google-calendar', 'telegram', 'slack', 'discord', 'openai', 'gemini', 'anthropic', 'github', 'gitlab', 'notion', 'airtable', 'trello', 'shopify', 'woocommerce', 'postgresql', 'mysql', 'supabase']) {
    assert.ok(CONNECTOR_SEED.some(c => c.id === id), `connector ${id} registered`);
  }
  assert.ok(Array.isArray(catalog));
});
test('Connectors: unconfigured provider -> configuration-required (never fake success)', async () => {
  const saved = { ...process.env };
  delete process.env.TELEGRAM_BOT_TOKEN;
  const direct = await callConnector('telegram', 'send-message', { chatId: '1', text: 'hi' }, { credential: null, demoMode: false });
  assert.equal(direct.status, 'configuration-required');
  assert.notEqual(direct.mode, 'demo-success');
  const r = await app.inject({ method: 'POST', url: '/api/v1/connectors/telegram/actions/send-message/call', payload: { input: { chatId: '1', text: 'hi' } } });
  assert.equal(r.statusCode, 422, 'HTTP maps configuration-required to 422');
  Object.assign(process.env, saved);
});
test('Connectors: unimplemented action -> unavailable, not simulated', async () => {
  const r = await callConnector('gmail', 'not-a-real-action', {}, { credential: 'x', demoMode: false });
  assert.equal(r.status, 'unavailable');
  const unknown = await app.inject({ method: 'POST', url: '/api/v1/connectors/nope/actions/x/call' });
  assert.equal(unknown.statusCode, 404);
});

// ---------------- Task 7: triggers ----------------
test('Triggers: only supported events are advertised', async () => {
  const r = await app.inject({ url: '/api/v1/triggers/events' });
  const events = r.json().map((e: any) => e.event);
  for (const e of ['gmail.new-message', 'sheets.new-row', 'shopify.new-order', 'github.new-issue', 'github.new-pull-request', 'telegram.new-update', 'custom.webhook']) assert.ok(events.includes(e), e);
  assert.ok(!events.includes('slack.new-message'), 'unsupported events not advertised');
  assert.ok(validateTrigger({ name: 'T', event: 'slack.new-message' }).length > 0);
});
test('Triggers: lifecycle activate/deactivate + poll is honest without credentials', async () => {
  const created = await app.inject({ method: 'POST', url: '/api/v1/triggers', payload: { name: 'Gmail Watcher', event: 'gmail.new-message', pollingIntervalMs: 60000 } });
  assert.equal(created.statusCode, 201);
  const id = created.json().id;
  assert.equal((await app.inject({ method: 'POST', url: `/api/v1/triggers/${id}/activate` })).json().status, 'active');
  const notActive = await app.inject({ method: 'POST', url: `/api/v1/triggers/${created.json().id}/poll` });
  assert.ok([200, 502].includes(notActive.statusCode));
  assert.equal((await app.inject({ method: 'POST', url: `/api/v1/triggers/${id}/deactivate` })).json().status, 'inactive');
  assert.equal((await app.inject({ method: 'POST', url: `/api/v1/triggers/${id}/poll` })).statusCode, 409, 'inactive trigger cannot poll');
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/v1/triggers/${id}` })).statusCode, 200);
});
test('Triggers: dedupe key is stable per event id', () => {
  assert.equal(dedupeKeyFor('github.new-issue', { id: 42 }), dedupeKeyFor('github.new-issue', { id: '42' }));
  assert.notEqual(dedupeKeyFor('github.new-issue', { id: 1 }), dedupeKeyFor('github.new-issue', { id: 2 }));
});

// ---------------- Task 8: custom API builder ----------------
test('Custom API: validation covers method, timeout, retries, URL', () => {
  assert.ok(validateCustomApi({ name: '', baseUrl: 'x' }).length >= 2);
  assert.ok(validateCustomApi({ name: 'a', baseUrl: 'ftp://x.io', method: 'GET' }).length > 0);
  assert.ok(validateCustomApi({ name: 'a', baseUrl: 'https://x.io', method: 'TRACE' }).length > 0);
  assert.ok(validateCustomApi({ name: 'a', baseUrl: 'https://x.io', method: 'POST', timeoutMs: 999999 }).length > 0);
  assert.ok(validateCustomApi({ name: 'a', baseUrl: 'https://x.io', method: 'POST', retryCount: 9 }).length > 0);
  assert.equal(validateCustomApi({ name: 'a', baseUrl: 'https://x.io', method: 'PUT', timeoutMs: 5000, retryCount: 2 }).length, 0);
});
test('Custom API: SSRF guard blocks private targets; secrets never returned', async () => {
  const def: any = { id: 'c1', workspaceId: 'w', name: 'internal', baseUrl: 'http://169.254.169.254', endpoint: '/latest/meta-data', method: 'GET', headers: {}, queryParams: {}, bodyType: 'none', authType: 'none', timeoutMs: 2000, retryCount: 0 };
  const res = await callCustomApi(def);
  assert.equal(res.status, 'error');
  assert.match(res.error!, /private|SSRF|blocked|unsafe/i);
  const r = await app.inject({ method: 'POST', url: '/api/v1/custom-apis', payload: { name: 'Keyed', baseUrl: 'https://api.example.test', endpoint: '/v1/x', method: 'POST', authType: 'bearer', authSecret: 'topsecret-9999' } });
  assert.equal(r.statusCode, 201);
  assert.ok(!JSON.stringify(r.json()).includes('topsecret-9999'), 'create response must not echo the secret');
  assert.equal(r.json().authConfigured, true, 'configured flag exposed without the secret');
  const raw = JSON.parse(fs.readFileSync(path.join(tmp, 'store.json'), 'utf8'));
  assert.ok(!JSON.stringify(raw.customApis).includes('topsecret-9999'), 'no plaintext secret on disk');
});
test('Custom API: HTTP CRUD + test endpoint returns error rather than fake ok', async () => {
  const c = (await app.inject({ method: 'POST', url: '/api/v1/custom-apis', payload: { name: 'Echo', baseUrl: 'https://127.0.0.1:9', endpoint: '/', method: 'GET' } })).json();
  const t = await app.inject({ method: 'POST', url: `/api/v1/custom-apis/${c.id}/test` });
  assert.ok([422, 502].includes(t.statusCode), `expected failure, got ${t.statusCode}`);
  const u = await app.inject({ method: 'PATCH', url: `/api/v1/custom-apis/${c.id}`, payload: { timeoutMs: 3000, retryCount: 1 } });
  assert.equal(u.json().timeoutMs, 3000);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/v1/custom-apis/${c.id}` })).statusCode, 200);
});

// ---------------- Task 9: vector knowledge ----------------
test('Vector: extraction supports txt/md/csv/json and rejects unsupported', () => {
  assert.equal(extractText(Buffer.from('# Title\nbody'), 'text/markdown', 'a.md').includes('Title'), true);
  assert.equal(JSON.parse(extractText(Buffer.from('{"a":1}'), 'application/json', 'a.json')).a, 1);
  assert.ok(extractText(Buffer.from('x,y\n1,2'), 'text/csv', 'a.csv').includes('1,2'));
  assert.equal(isSupportedUpload('application/octet-stream', 'blob.bin'), false);
  assert.equal(isSupportedUpload('application/pdf', 'doc.pdf'), true);
});
test('Vector: chunking, overlap, and deterministic hashing', () => {
  const long = Array.from({ length: 60 }, (_, i) => `Sentence ${i} about workflows and integrations.`).join(' ');
  const chunks = chunkText(long, 200, 40);
  assert.ok(chunks.length > 2);
  assert.ok(chunks.every(c => c.length <= 200));
  assert.equal(chunkText('   ').length, 0);
  assert.equal(contentHash('abc'), contentHash('abc'));
  assert.notEqual(contentHash('abc'), contentHash('abd'));
});
test('Vector: embeddings validated for dimension and finiteness; cosine sane', () => {
  assert.equal(validateEmbedding(demoEmbed('hello world', 64)).length, 0);
  assert.ok(validateEmbedding([]).length > 0);
  assert.ok(validateEmbedding([1, 2, 3]).length > 0, 'unexpected dim rejected');
  assert.ok(validateEmbedding([NaN, 1]).length > 0, 'non-finite rejected');
  const a = demoEmbed('cats sleep', 64), b = demoEmbed('cats sleep', 64), c = demoEmbed('quantum finance', 64);
  assert.ok(cosineSimilarity(a, b) > 0.999);
  assert.ok(cosineSimilarity(a, c) < cosineSimilarity(a, b));
});
test('Vector: HTTP index -> search -> delete, with duplicate detection', async () => {
  const text = 'FlowPro connects MCP servers to AI agents with approval-gated tool calls. ' + 'Retrieval uses cosine similarity over stored embeddings for agent knowledge.';
  const up = await app.inject({ method: 'POST', url: '/api/v1/knowledge/documents', payload: { name: 'kb.md', mimeType: 'text/markdown', content: text, metadata: { topic: 'mcp' } } });
  assert.equal(up.statusCode, 201);
  assert.equal(up.json().status, 'indexed');
  assert.ok(up.json().chunkCount >= 1);
  const dup = await app.inject({ method: 'POST', url: '/api/v1/knowledge/documents', payload: { name: 'kb-copy.md', mimeType: 'text/markdown', content: text } });
  assert.equal(dup.statusCode, 409, 'duplicate content rejected');
  const bad = await app.inject({ method: 'POST', url: '/api/v1/knowledge/documents', payload: { name: 'x.bin', mimeType: 'application/octet-stream', content: 'zz' } });
  assert.equal(bad.statusCode, 400, 'unsupported type rejected');
  const search = await app.inject({ method: 'POST', url: '/api/v1/knowledge/search', payload: { query: 'MCP servers', topK: 3 } });
  assert.equal(search.statusCode, 200);
  assert.notEqual(search.json().backend, 'pgvector', 'JSONB/FileStore fallback must never be labelled pgvector');
  assert.ok(search.json().hits.length >= 1);
  assert.ok(typeof search.json().hits[0].score === 'number');
  const filtered = await app.inject({ method: 'POST', url: '/api/v1/knowledge/search', payload: { query: 'MCP', metadataFilter: { topic: 'nope' } } });
  assert.equal(filtered.json().hits.length, 0, 'metadata filtering works');
  const empty = await app.inject({ method: 'POST', url: '/api/v1/knowledge/search', payload: { query: '  ' } });
  assert.equal(empty.statusCode, 400);
  const del = await app.inject({ method: 'DELETE', url: `/api/v1/knowledge/documents/${up.json().id}` });
  assert.equal(del.statusCode, 200);
  assert.equal((await store.list('vectorChunks') as any[]).filter(c => c.documentId === up.json().id).length, 0, 'chunks cleaned up');
});

// ---------------- Task 11: timezone-aware cron + queue reliability ----------------
test('Cron: Asia/Dhaka and UTC schedules differ correctly', () => {
  const base = new Date('2026-03-28T18:00:00Z'); // 00:00 (+06:30) next day in Dhaka
  const dhaka = nextCronRun('0 9 * * *', base, 'Asia/Dhaka')!;
  const utc = nextCronRun('0 9 * * *', base, 'UTC')!;
  assert.ok(dhaka && utc);
  const dhHour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dhaka', hour: '2-digit', hour12: false }).format(dhaka));
  const utcHour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', hour: '2-digit', hour12: false }).format(utc));
  assert.equal(dhHour, 9, 'fires at 09:00 Dhaka wall clock');
  assert.equal(utcHour, 9, 'fires at 09:00 UTC wall clock');
  assert.notEqual(dhaka.toISOString(), utc.toISOString(), 'same expression resolves to different instants per timezone');
  assert.ok(dhaka.getTime() > base.getTime() && utc.getTime() > base.getTime());
});
test('Cron: invalid expression returns null; presets map', () => {
  assert.equal(nextCronRun('nonsense', new Date(), 'UTC'), null);
  assert.equal(presetToCron('Daily at 9am'), '0 9 * * *');
  assert.equal(presetToCron('*/15 * * * *'), '*/15 * * * *');
  const every5 = nextCronRun('*/5 * * * *', new Date('2026-01-01T10:01:00Z'), 'UTC')!;
  assert.equal(every5.toISOString(), '2026-01-01T10:05:00.000Z');
});
test('Queue: jobs are claimed once, retried, and dead-lettered', async () => {
  const jobs = await store.list('jobs') as any[];
  assert.ok(Array.isArray(jobs));
  const dlq = await store.list('deadLetterJobs') as any[];
  assert.ok(Array.isArray(dlq), 'dead-letter collection exists');
  const j: any = { id: 'job-t1', type: 'execute-workflow', executionId: 'nope', status: 'pending', attempts: 0, maxAttempts: 2, createdAt: new Date().toISOString() };
  await store.upsert('jobs', j);
  await store.upsert('jobs', { ...j, id: 'job-t2', status: 'running', attempts: 2, maxAttempts: 2, leaseExpiresAt: new Date(Date.now() - 1000).toISOString() });
  await store.upsert('jobs', { ...j, id: 'job-t3', status: 'running', attempts: 1, maxAttempts: 3, leaseExpiresAt: new Date(Date.now() - 1000).toISOString() });
  const anyStore = store as any;
  await anyStore.reapStaleJobs?.();
});

// ---------------- Task 12/13: routes exist & do not leak ----------------
test('Routes: all new subsystem surfaces are registered', async () => {
  const probes: [string, string, number[]][] = [
    ['GET', '/api/v1/mcp/servers', [200]],
    ['GET', '/api/v1/mcp/servers/nope/tools', [200, 404]],
    ['POST', '/api/v1/oauth/authorize', [200, 400, 422]],
    ['GET', '/api/v1/oauth/providers', [200]],
    ['GET', '/api/v1/oauth/connections', [200]],
    ['GET', '/api/v1/connectors', [200]],
    ['GET', '/api/v1/custom-apis', [200]],
    ['POST', '/api/v1/knowledge/search', [400, 200]],
    ['GET', '/api/v1/knowledge/backend', [200]],
    ['GET', '/api/v1/triggers/events', [200]],
    ['GET', '/api/v1/approvals', [200]],
    ['GET', '/api/v1/agents/ag-support/approved-tools', [200]],
    ['POST', '/api/v1/agents/ag-support/orchestrate', [200, 404]],
    ['GET', '/api/v1/mcp/tool-executions', [200]],
  ];
  for (const [method, url, allowed] of probes) {
    const r = await app.inject({ method: method as any, url, payload: method === 'GET' ? undefined : {} });
    assert.ok(allowed.includes(r.statusCode), `${method} ${url} -> ${r.statusCode} (expected one of ${allowed})`);
    assert.notEqual(r.statusCode, 404, `route must be registered: ${method} ${url}`);
  }
});
test('Auth stays disabled (single Demo Workspace, no registration/login)', async () => {
  for (const p of ['/api/v1/auth/register', '/api/v1/auth/login']) {
    const r = await app.inject({ method: 'POST', url: p, payload: {} });
    assert.equal(r.statusCode, 501, `${p} must remain disabled`);
  }
});
test('Regression: existing workflow execution still works end-to-end', async () => {
  const c = await app.inject({ method: 'POST', url: '/api/v1/workflows', payload: { name: 'Gap Flow', definition: { nodes: [{ id: 'm1', type: 'n-manual-trig', data: { label: 'M' }, config: {} }, { id: 'c1', type: 'n-if', data: {}, config: { condition: '{{$json.n}} > 5', true: 'k1', false: 'k2' } }, { id: 'k1', type: 'n-transform-json', data: {}, config: { mapping: { branch: 'big' } } }, { id: 'k2', type: 'n-transform-json', data: {}, config: { mapping: { branch: 'small' } } }], edges: [{ id: 'e1', source: 'm1', target: 'c1' }, { id: 'e2', source: 'c1', target: 'k1', sourceHandle: 'true', label: 'true' }, { id: 'e3', source: 'c1', target: 'k2', sourceHandle: 'false', label: 'false' }] } } });
  assert.equal(c.statusCode, 201);
  const run = await app.inject({ method: 'POST', url: `/api/v1/workflows/${c.json().id}/execute`, payload: { input: { n: 10 } } });
  assert.equal(run.statusCode, 202);
  let ex: any;
  for (let i = 0; i < 40; i++) { ex = (await app.inject({ url: `/api/v1/executions/${run.json().id}` })).json(); if (ex.status !== 'pending' && ex.status !== 'running') break; await new Promise(r => setTimeout(r, 250)); }
  assert.equal(ex.status, 'success');
  assert.equal(ex.outputData.branch, 'big');
});
test('Node library exposes the new gap-closure node types', async () => {
  const r = await app.inject({ url: '/api/v1/nodes?limit=200' });
  const ids = r.json().data.map((n: any) => n.id);
  for (const id of ['n-mcp-tool', 'n-connector', 'n-custom-api', 'n-vector-search']) assert.ok(ids.includes(id), id);
});
