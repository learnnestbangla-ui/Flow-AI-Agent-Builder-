import crypto from 'node:crypto';
import type { Store } from './store.js';
import { config } from './config.js';
import { decryptSecret, encryptSecret, hashApiKey, redactSecrets, safeFetch, timingSafeEqualStr } from './security.js';

const uid = (p: string) => `${p}-${crypto.randomUUID()}`;
const iso = () => new Date().toISOString();
const b64url = (buffer: Buffer) => buffer.toString('base64url');

interface ProviderDefinition {
  key: string; name: string; authorizationUrl: string; tokenUrl: string; revocationUrl?: string; userInfoUrl?: string;
  scopes: string[]; pkce: boolean; refresh: boolean; basicAuth?: boolean; requiresShop?: boolean; envPrefix: string;
}
const definitions: ProviderDefinition[] = [
  { key: 'google', name: 'Google', authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth', tokenUrl: 'https://oauth2.googleapis.com/token', revocationUrl: 'https://oauth2.googleapis.com/revoke', userInfoUrl: 'https://openidconnect.googleapis.com/v1/userinfo', scopes: ['openid', 'email', 'profile'], pkce: true, refresh: true, envPrefix: 'GOOGLE' },
  { key: 'github', name: 'GitHub', authorizationUrl: 'https://github.com/login/oauth/authorize', tokenUrl: 'https://github.com/login/oauth/access_token', userInfoUrl: 'https://api.github.com/user', scopes: ['read:user'], pkce: true, refresh: false, envPrefix: 'GITHUB' },
  { key: 'slack', name: 'Slack', authorizationUrl: 'https://slack.com/oauth/v2/authorize', tokenUrl: 'https://slack.com/api/oauth.v2.access', userInfoUrl: 'https://slack.com/api/auth.test', scopes: ['chat:write'], pkce: false, refresh: true, basicAuth: false, envPrefix: 'SLACK' },
  { key: 'discord', name: 'Discord', authorizationUrl: 'https://discord.com/oauth2/authorize', tokenUrl: 'https://discord.com/api/oauth2/token', userInfoUrl: 'https://discord.com/api/users/@me', scopes: ['identify'], pkce: true, refresh: true, envPrefix: 'DISCORD' },
  { key: 'notion', name: 'Notion', authorizationUrl: 'https://api.notion.com/v1/oauth/authorize', tokenUrl: 'https://api.notion.com/v1/oauth/token', userInfoUrl: 'https://api.notion.com/v1/users/me', scopes: [], pkce: false, refresh: false, basicAuth: true, envPrefix: 'NOTION' },
  { key: 'shopify', name: 'Shopify', authorizationUrl: '', tokenUrl: '', scopes: [], pkce: false, refresh: false, requiresShop: true, envPrefix: 'SHOPIFY' },
  { key: 'microsoft', name: 'Microsoft', authorizationUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize', tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token', userInfoUrl: 'https://graph.microsoft.com/v1.0/me', scopes: ['openid', 'email', 'profile'], pkce: true, refresh: true, envPrefix: 'MICROSOFT' },
];

function envValue(prefix: string, suffix: string): string | undefined { return process.env[`${prefix}_${suffix}`] || undefined; }
function providerUrls(def: ProviderDefinition, shop?: string): Pick<ProviderDefinition, 'authorizationUrl' | 'tokenUrl' | 'revocationUrl' | 'userInfoUrl'> {
  if (def.key === 'shopify') {
    if (!shop || !/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i.test(shop)) throw new Error('A valid Shopify shop domain is required');
    return { authorizationUrl: `https://${shop}/admin/oauth/authorize`, tokenUrl: `https://${shop}/admin/oauth/access_token`, revocationUrl: undefined, userInfoUrl: `https://${shop}/admin/api/2026-01/shop.json` };
  }
  return {
    authorizationUrl: envValue(def.envPrefix, 'AUTHORIZATION_URL') ?? def.authorizationUrl,
    tokenUrl: envValue(def.envPrefix, 'TOKEN_URL') ?? def.tokenUrl,
    revocationUrl: envValue(def.envPrefix, 'REVOCATION_URL') ?? def.revocationUrl,
    userInfoUrl: envValue(def.envPrefix, 'USER_INFO_URL') ?? def.userInfoUrl,
  };
}
function publicProvider(def: ProviderDefinition, configured: boolean) {
  return { id: def.key, key: def.key, name: def.name, scopes: def.scopes, pkce: def.pkce, supportsRefresh: def.refresh, requiresShop: Boolean(def.requiresShop), configured, status: configured ? 'configuration-complete' : 'configuration-required', mode: 'oauth' };
}
function parseTokenResponse(text: string, contentType: string): any {
  let data: any;
  try { data = JSON.parse(text); } catch { data = Object.fromEntries(new URLSearchParams(text)); }
  if (!data || typeof data !== 'object') throw new Error('OAuth provider returned an invalid token response');
  if (data.error) throw new Error(`OAuth authorization failed: ${data.error_description ?? data.error}`);
  if (data.ok === false) throw new Error(`OAuth authorization failed: ${data.error ?? 'provider rejected the request'}`);
  if (!data.access_token) throw new Error('OAuth provider did not return an access token');
  return data;
}
function safeError(error: unknown): string { return redactSecrets({ message: error instanceof Error ? error.message : String(error) }).message as string; }

export class OAuthManager {
  constructor(private store: Store) {}

  private async providerRecord(key: string): Promise<any | null> {
    return (await this.store.list<any>('oauthProviders')).find((p) => p.providerKey === key) ?? null;
  }
  private async provider(key: string, shop?: string): Promise<{ def: ProviderDefinition; record: any; clientId: string; clientSecret: string; urls: any }> {
    const def = definitions.find((d) => d.key === key);
    if (!def) throw new Error('Unsupported OAuth provider');
    const record = await this.providerRecord(key);
    const clientId = envValue(def.envPrefix, 'CLIENT_ID') ?? record?.clientId;
    const clientSecret = envValue(def.envPrefix, 'CLIENT_SECRET') ?? (record?.clientSecretEncrypted ? decryptSecret(record.clientSecretEncrypted) : '');
    if (!clientId || !clientSecret) throw new Error(`${def.name} OAuth is not configured. Set ${def.envPrefix}_CLIENT_ID and ${def.envPrefix}_CLIENT_SECRET on the server.`);
    const urls = providerUrls(def, shop ?? record?.payload?.shop);
    // Database-configured providers may use an OAuth-compatible endpoint.
    // providerUrls supplies environment/default values when no record endpoint exists.
    for (const key of ['authorizationUrl', 'tokenUrl', 'revocationUrl', 'userInfoUrl'] as const) {
      if (record?.[key]) urls[key] = record[key];
    }
    return { def, record, clientId, clientSecret, urls };
  }
  async listProviders(): Promise<any[]> {
    const records = await this.store.list<any>('oauthProviders');
    return definitions.map((def) => {
      const record = records.find((r) => r.providerKey === def.key);
      const configured = Boolean(envValue(def.envPrefix, 'CLIENT_ID') && envValue(def.envPrefix, 'CLIENT_SECRET')) || Boolean(record?.clientId && record?.clientSecretEncrypted);
      return publicProvider(def, configured);
    });
  }
  async registerProvider(input: any): Promise<any> {
    const def = definitions.find((d) => d.key === input.providerKey);
    if (!def) throw new Error('Unsupported OAuth provider');
    if (!input.clientId || !input.clientSecret) throw new Error('clientId and clientSecret are required');
    const existing = await this.providerRecord(def.key);
    const record = { id: existing?.id ?? uid('oauth-provider'), workspaceId: 'ws-demo', providerKey: def.key, name: def.name,
      authorizationUrl: input.authorizationUrl ?? def.authorizationUrl, tokenUrl: input.tokenUrl ?? def.tokenUrl,
      revocationUrl: input.revocationUrl ?? def.revocationUrl ?? null, scopes: input.scopes ?? def.scopes,
      clientId: String(input.clientId), clientSecretEncrypted: encryptSecret(String(input.clientSecret)), payload: input.shop ? { shop: input.shop } : {}, updatedAt: iso(), createdAt: existing?.createdAt ?? iso() };
    await this.store.upsert('oauthProviders', record);
    return publicProvider(def, true);
  }
  private redirectUris(): string[] {
    const configured = (process.env.OAUTH_REDIRECT_URIS ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    return configured.length ? configured : [`${config.publicBaseUrl}/api/v1/oauth/callback`];
  }
  private validateRedirectUri(uri: string): string {
    const allowed = this.redirectUris();
    if (!allowed.includes(uri)) throw new Error('Redirect URI is not in the OAuth allowlist');
    const url = new URL(uri);
    if (!['https:', 'http:'].includes(url.protocol) || (config.requirePostgres && url.protocol !== 'https:')) throw new Error('OAuth redirect URI must use HTTPS in production');
    return uri;
  }
  async startAuthorization(input: any): Promise<any> {
    const key = String(input.providerKey ?? input.provider ?? '');
    const def = definitions.find((d) => d.key === key);
    if (!def) throw new Error('Unsupported OAuth provider');
    const shop = def.requiresShop ? String(input.shop ?? '').toLowerCase() : undefined;
    const { def: provider, clientId, urls } = await this.provider(key, shop);
    const redirectUri = this.validateRedirectUri(String(input.redirectUri ?? this.redirectUris()[0]));
    const state = b64url(crypto.randomBytes(32));
    const verifier = b64url(crypto.randomBytes(48));
    const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
    const connectionId = uid('oauth-connection');
    const stateRecord = { id: uid('oauth-state'), workspaceId: 'ws-demo', stateHash: hashApiKey(state), connectionId, providerKey: key,
      verifierEncrypted: encryptSecret(verifier), redirectUri, expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(), payload: { shop }, createdAt: iso(), updatedAt: iso() };
    await this.store.upsert('oauthStates', stateRecord);
    await this.store.upsert('oauthConnections', { id: connectionId, workspaceId: 'ws-demo', providerId: (await this.providerRecord(key))?.id ?? key, integrationId: input.integrationId ?? null,
      accountLabel: shop ?? def.name, status: 'awaiting_authorization', payload: { providerKey: key, shop }, createdAt: iso(), updatedAt: iso() });
    const authorization = new URL(urls.authorizationUrl);
    authorization.searchParams.set('client_id', clientId);
    authorization.searchParams.set('redirect_uri', redirectUri);
    authorization.searchParams.set('response_type', 'code');
    authorization.searchParams.set('state', state);
    if (provider.scopes.length) authorization.searchParams.set('scope', provider.scopes.join(' '));
    if (provider.pkce) { authorization.searchParams.set('code_challenge', challenge); authorization.searchParams.set('code_challenge_method', 'S256'); }
    if (def.key === 'slack') authorization.searchParams.set('user_scope', '');
    return { authorizationUrl: authorization.toString(), state, connectionId, provider: publicProvider(provider, true), mode: 'authorization-required' };
  }
  async callback(input: any): Promise<any> {
    if (input.error) throw new Error(`OAuth authorization failed: ${input.error_description ?? input.error}`);
    const state = String(input.state ?? ''); const code = String(input.code ?? '');
    if (!state || !code) throw new Error('OAuth callback requires code and state');
    const stateHash = hashApiKey(state);
    const stateRecord = (await this.store.list<any>('oauthStates')).find((s) => s.stateHash === stateHash);
    if (!stateRecord) throw new Error('Invalid or already used OAuth state');
    if (Date.parse(stateRecord.expiresAt) < Date.now()) { await this.store.remove('oauthStates', stateRecord.id); throw new Error('OAuth state expired'); }
    const key = stateRecord.providerKey;
    const shop = stateRecord.payload?.shop;
    const { def, clientId, clientSecret, urls } = await this.provider(key, shop);
    const verifier = decryptSecret(stateRecord.verifierEncrypted);
    const body = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: stateRecord.redirectUri, client_id: clientId });
    if (def.pkce) body.set('code_verifier', verifier);
    if (def.key === 'shopify') body.set('client_secret', clientSecret);
    const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };
    if (def.basicAuth) headers.authorization = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
    else body.set('client_secret', clientSecret);
    let response: Response;
    try { response = await safeFetch(urls.tokenUrl, { method: 'POST', headers, body: body.toString(), timeoutMs: 20_000, maxResponseBytes: 128_000 }); }
    catch (error) { await this.store.remove('oauthStates', stateRecord.id); throw new Error(`OAuth token exchange failed: ${safeError(error)}`); }
    const tokenData = parseTokenResponse(await response.text(), response.headers.get('content-type') ?? '');
    if (!response.ok) throw new Error(`OAuth token exchange failed with HTTP ${response.status}`);
    // Consume state only after a valid token response; a failed callback can be retried safely.
    await this.store.remove('oauthStates', stateRecord.id);
    const connection = await this.store.get<any>('oauthConnections', stateRecord.connectionId) ?? { id: stateRecord.connectionId, workspaceId: 'ws-demo', providerId: key, status: 'disconnected' };
    const expiresAt = tokenData.expires_in ? new Date(Date.now() + Number(tokenData.expires_in) * 1000).toISOString() : null;
    const token = { id: uid('oauth-token'), workspaceId: 'ws-demo', connectionId: connection.id, accessTokenEncrypted: encryptSecret(String(tokenData.access_token)),
      refreshTokenEncrypted: tokenData.refresh_token ? encryptSecret(String(tokenData.refresh_token)) : null, tokenType: tokenData.token_type ?? 'Bearer', expiresAt,
      scope: tokenData.scope ?? def.scopes.join(' '), payload: { providerKey: key, shop, account: tokenData.account?.name ?? tokenData.workspace_name ?? null }, createdAt: iso(), updatedAt: iso() };
    await this.store.upsert('oauthTokens', token);
    Object.assign(connection, { status: 'connected', accountLabel: tokenData.workspace_name ?? tokenData.account?.name ?? shop ?? def.name, expiresAt, payload: { ...(connection.payload ?? {}), providerKey: key, shop }, updatedAt: iso() });
    await this.store.upsert('oauthConnections', connection);
    return { ok: true, connectionId: connection.id, provider: def.key, status: 'connected', verified: false, mode: 'live', note: 'Tokens are encrypted at rest. Call Test Connection to verify against the provider.' };
  }
  async listConnections(): Promise<any[]> {
    const connections = await this.store.list<any>('oauthConnections');
    const tokens = await this.store.list<any>('oauthTokens');
    return connections.map((c) => {
      const token = tokens.find((t) => t.connectionId === c.id);
      const expired = Boolean(token?.expiresAt && Date.parse(token.expiresAt) <= Date.now());
      return { id: c.id, providerId: c.providerId, providerKey: c.payload?.providerKey ?? c.providerId, integrationId: c.integrationId, accountLabel: c.accountLabel, status: token ? (expired ? 'reauthorization-required' : 'connected') : c.status,
        connected: Boolean(token && !expired), verified: Boolean(c.verified), expiresAt: token?.expiresAt ?? null, needsReauthorization: expired || !token, mode: token ? 'live' : 'configuration-required' };
    });
  }
  private async validToken(connectionId: string): Promise<{ token: any; provider: any; connection: any }> {
    const connection = await this.store.get<any>('oauthConnections', connectionId);
    if (!connection) throw new Error('OAuth connection not found');
    const token = (await this.store.list<any>('oauthTokens')).find((t) => t.connectionId === connectionId);
    if (!token) throw new Error('OAUTH_REAUTHORIZATION_REQUIRED');
    const providerKey = token.payload?.providerKey ?? connection.payload?.providerKey ?? connection.providerId;
    const { def, clientId, clientSecret, urls } = await this.provider(providerKey, connection.payload?.shop);
    if (token.expiresAt && Date.parse(token.expiresAt) <= Date.now() + 30_000) {
      if (!def.refresh || !token.refreshTokenEncrypted) throw new Error('OAUTH_REAUTHORIZATION_REQUIRED: access token expired and no refresh token is available');
      const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: decryptSecret(token.refreshTokenEncrypted), client_id: clientId, client_secret: clientSecret });
      const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };
      if (def.basicAuth) { headers.authorization = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`; body.delete('client_secret'); }
      const response = await safeFetch(urls.tokenUrl, { method: 'POST', headers, body: body.toString(), timeoutMs: 20_000 });
      const refreshed = parseTokenResponse(await response.text(), response.headers.get('content-type') ?? '');
      if (!response.ok) throw new Error(`OAuth refresh failed with HTTP ${response.status}`);
      token.accessTokenEncrypted = encryptSecret(String(refreshed.access_token));
      if (refreshed.refresh_token) token.refreshTokenEncrypted = encryptSecret(String(refreshed.refresh_token));
      token.expiresAt = refreshed.expires_in ? new Date(Date.now() + Number(refreshed.expires_in) * 1000).toISOString() : token.expiresAt;
      token.updatedAt = iso(); await this.store.upsert('oauthTokens', token);
    }
    return { token, provider: { def, urls }, connection };
  }
  async testConnection(connectionId: string): Promise<any> {
    try {
      const { token, provider, connection } = await this.validToken(connectionId);
      const url = provider.urls.userInfoUrl;
      if (!url) return { ok: true, live: true, verified: true, connectionId, detail: 'Token stored; provider has no connection-test endpoint' };
      const response = await safeFetch(url, { headers: { authorization: `Bearer ${decryptSecret(token.accessTokenEncrypted)}`, accept: 'application/json' }, timeoutMs: 20_000 });
      const text = await response.text(); let data: any; try { data = JSON.parse(text); } catch { data = text; }
      if (!response.ok || data?.ok === false || data?.error) throw new Error(data?.error ?? data?.error_description ?? `HTTP ${response.status}`);
      connection.verified = true; connection.lastTestedAt = iso(); await this.store.upsert('oauthConnections', connection);
      return { ok: true, live: true, verified: true, connectionId, detail: data?.login ?? data?.user?.name ?? data?.name ?? data?.email ?? 'Authorization verified' };
    } catch (error) { return { ok: false, live: false, verified: false, connectionId, error: safeError(error) }; }
  }
  async revoke(connectionId: string): Promise<any> {
    const connection = await this.store.get<any>('oauthConnections', connectionId);
    if (!connection) throw new Error('OAuth connection not found');
    const token = (await this.store.list<any>('oauthTokens')).find((t) => t.connectionId === connectionId);
    let revocationError: string | undefined;
    if (token) {
      try {
        const providerKey = token.payload?.providerKey ?? connection.payload?.providerKey ?? connection.providerId;
        const { def, urls } = await this.provider(providerKey, connection.payload?.shop);
        if (urls.revocationUrl) {
          const body = new URLSearchParams({ token: decryptSecret(token.accessTokenEncrypted) });
          const response = await safeFetch(urls.revocationUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString() });
          if (!response.ok) revocationError = `Provider revocation returned HTTP ${response.status}`;
        }
      } catch (error) { revocationError = safeError(error); }
      await this.store.remove('oauthTokens', token.id);
    }
    connection.status = 'disconnected'; connection.verified = false; connection.updatedAt = iso(); await this.store.upsert('oauthConnections', connection);
    return { ok: true, connectionId, disconnected: true, revocationError: revocationError ?? null, note: revocationError ? 'Local tokens were removed; provider revocation could not be completed.' : 'Tokens revoked and removed.' };
  }
  async getAccessToken(connectionId: string): Promise<string> { const { token } = await this.validToken(connectionId); return decryptSecret(token.accessTokenEncrypted); }
  async close() {}
}
