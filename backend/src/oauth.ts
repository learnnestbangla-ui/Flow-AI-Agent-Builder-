/**
 * OAuth 2.0 manager with provider-specific configuration profiles.
 *
 * Providers: Google, GitHub, Slack, Discord, Notion, Shopify, Microsoft.
 * Authorization Code Flow + PKCE (where supported), state validation, exact
 * redirect URI validation, secure token exchange, encrypted token storage,
 * automatic refresh, revocation, reauthorization, connection testing.
 *
 * Tokens are NEVER exposed to the browser. The OAuth callback is a secure
 * exception to global API auth but still validates short-lived state + exact
 * redirect configuration.
 */
import crypto from 'node:crypto';
import { encryptSecret, decryptSecret, maskSecret } from './security.js';
import { config } from './config.js';

export type OAuthProviderId = 'google' | 'github' | 'slack' | 'discord' | 'notion' | 'shopify' | 'microsoft';

export interface OAuthProviderProfile {
  id: OAuthProviderId;
  name: string;
  authorizationUrl: string;
  tokenUrl: string;
  revocationUrl?: string;
  userinfoUrl?: string;
  pkce: boolean;
  /** Provider-specific scope catalog: key -> scope string(s). Minimum necessary scopes per action. */
  scopes: Record<string, string>;
  defaultScopes: string[];
  /** Env vars holding client credentials (per workspace override stored encrypted). */
  clientIdEnv: string;
  clientSecretEnv: string;
  /** Shopify requires a shop subdomain; handled specially. */
  requiresShop?: boolean;
}

export const OAUTH_PROVIDERS: Record<OAuthProviderId, OAuthProviderProfile> = {
  google: {
    id: 'google', name: 'Google',
    authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    revocationUrl: 'https://oauth2.googleapis.com/revoke',
    userinfoUrl: 'https://openidconnect.googleapis.com/v1/userinfo',
    pkce: true,
    scopes: {
      'gmail.readonly': 'https://www.googleapis.com/auth/gmail.readonly',
      'gmail.send': 'https://www.googleapis.com/auth/gmail.send',
      'gmail.modify': 'https://www.googleapis.com/auth/gmail.modify',
      'sheets': 'https://www.googleapis.com/auth/spreadsheets',
      'drive': 'https://www.googleapis.com/auth/drive.file',
      'calendar': 'https://www.googleapis.com/auth/calendar',
      'openid': 'openid email profile',
    },
    defaultScopes: ['openid email profile'],
    clientIdEnv: 'GOOGLE_CLIENT_ID', clientSecretEnv: 'GOOGLE_CLIENT_SECRET',
  },
  github: {
    id: 'github', name: 'GitHub',
    authorizationUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    userinfoUrl: 'https://api.github.com/user',
    pkce: false,
    scopes: {
      'repo': 'repo', 'read:org': 'read:org', 'user': 'user', 'gist': 'gist', 'issues': 'repo',
    },
    defaultScopes: ['read:user'],
    clientIdEnv: 'GITHUB_CLIENT_ID', clientSecretEnv: 'GITHUB_CLIENT_SECRET',
  },
  slack: {
    id: 'slack', name: 'Slack',
    authorizationUrl: 'https://slack.com/oauth/v2/authorize',
    tokenUrl: 'https://slack.com/api/oauth.v2.access',
    revocationUrl: 'https://slack.com/api/auth.revoke',
    userinfoUrl: 'https://slack.com/api/users.identity',
    pkce: true,
    scopes: {
      'chat:write': 'chat:write', 'channels:history': 'channels:history', 'channels:read': 'channels:read',
      'users:read': 'users:read', 'commands': 'commands', 'files:write': 'files:write',
    },
    defaultScopes: ['chat:write', 'channels:history'],
    clientIdEnv: 'SLACK_CLIENT_ID', clientSecretEnv: 'SLACK_CLIENT_SECRET',
  },
  discord: {
    id: 'discord', name: 'Discord',
    authorizationUrl: 'https://discord.com/api/oauth2/authorize',
    tokenUrl: 'https://discord.com/api/oauth2/token',
    revocationUrl: 'https://discord.com/api/oauth2/token/revoke',
    userinfoUrl: 'https://discord.com/api/users/@me',
    pkce: true,
    scopes: {
      'identify': 'identify', 'guilds': 'guilds', 'bot': 'bot', 'webhook.incoming': 'webhook.incoming',
      'messages.read': 'messages.read', 'applications.commands': 'applications.commands',
    },
    defaultScopes: ['identify'],
    clientIdEnv: 'DISCORD_CLIENT_ID', clientSecretEnv: 'DISCORD_CLIENT_SECRET',
  },
  notion: {
    id: 'notion', name: 'Notion',
    authorizationUrl: 'https://api.notion.com/v1/oauth/authorize',
    tokenUrl: 'https://api.notion.com/v1/oauth/token',
    userinfoUrl: 'https://api.notion.com/v1/users/me',
    pkce: false,
    scopes: { 'read': 'read', 'write': 'write', 'insert': 'insert' },
    defaultScopes: ['read', 'write'],
    clientIdEnv: 'NOTION_CLIENT_ID', clientSecretEnv: 'NOTION_CLIENT_SECRET',
  },
  shopify: {
    id: 'shopify', name: 'Shopify',
    authorizationUrl: 'https://{shop}.myshopify.com/admin/oauth/authorize',
    tokenUrl: 'https://{shop}.myshopify.com/admin/oauth/access_token',
    pkce: false,
    requiresShop: true,
    scopes: {
      'read_orders': 'read_orders', 'write_orders': 'write_orders', 'read_products': 'read_products',
      'write_products': 'write_products', 'read_customers': 'read_customers', 'read_inventory': 'read_inventory',
    },
    defaultScopes: ['read_orders'],
    clientIdEnv: 'SHOPIFY_CLIENT_ID', clientSecretEnv: 'SHOPIFY_CLIENT_SECRET',
  },
  microsoft: {
    id: 'microsoft', name: 'Microsoft',
    authorizationUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    revocationUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/revoke',
    userinfoUrl: 'https://graph.microsoft.com/v1.0/me',
    pkce: true,
    scopes: {
      'openid': 'openid profile email', 'Mail.Read': 'Mail.Read', 'Mail.Send': 'Mail.Send',
      'Calendars.Read': 'Calendars.Read', 'Files.Read': 'Files.Read', 'User.Read': 'User.Read',
    },
    defaultScopes: ['openid profile email', 'User.Read'],
    clientIdEnv: 'MICROSOFT_CLIENT_ID', clientSecretEnv: 'MICROSOFT_CLIENT_SECRET',
  },
};

export interface OAuthConnection {
  id: string;
  workspaceId: string;
  provider: OAuthProviderId;
  status: 'pending' | 'connected' | 'expired' | 'revoked' | 'error';
  scopes: string[];
  shop?: string; // Shopify subdomain
  accessTokenEncrypted?: string;
  refreshTokenEncrypted?: string;
  expiresAt?: string;
  accountLabel?: string;
  lastRefreshedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface OAuthState {
  id: string;
  state: string;
  provider: OAuthProviderId;
  codeVerifier?: string;
  redirectUri: string;
  scopes: string[];
  shop?: string;
  expiresAt: string;
  consumedAt?: string;
  createdAt: string;
}

export function publicOAuthConnection(c: OAuthConnection): Record<string, unknown> {
  const { accessTokenEncrypted, refreshTokenEncrypted, ...rest } = c as any;
  return {
    ...rest,
    accessTokenMasked: safeMask(accessTokenEncrypted),
    hasRefreshToken: Boolean(refreshTokenEncrypted),
  };
}

/** Mask a stored token without ever throwing on a corrupt/legacy blob. */
function safeMask(enc?: string): string | undefined {
  if (!enc) return undefined;
  try { return maskSecret(decryptSecret(enc)); } catch { return '••••(unreadable)'; }
}

const b64url = (b: Buffer) => b.toString('base64url');
export function generatePkce(): { verifier: string; challenge: string } {
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}
export function generateState(): string { return b64url(crypto.randomBytes(24)); }

function resolveScopes(profile: OAuthProviderProfile, keys: string[]): string[] {
  const out = new Set<string>();
  for (const k of keys) {
    const s = profile.scopes[k];
    if (s) s.split(' ').forEach(x => out.add(x));
    else out.add(k); // allow raw scope strings
  }
  return [...out];
}

function providerUrls(profile: OAuthProviderProfile, shop?: string) {
  const fill = (u: string) => u.replace('{shop}', shop ?? '');
  return { authorizationUrl: fill(profile.authorizationUrl), tokenUrl: fill(profile.tokenUrl), revocationUrl: profile.revocationUrl ? fill(profile.revocationUrl) : undefined, userinfoUrl: profile.userinfoUrl ? fill(profile.userinfoUrl) : undefined };
}

export class OAuthManager {
  constructor(
    private getClientCreds: (provider: OAuthProviderId) => { clientId?: string; clientSecret?: string },
  ) {}

  /** Build the authorization URL + persist short-lived state (PKCE where supported). */
  buildAuthorizationUrl(providerId: OAuthProviderId, opts: { redirectUri: string; scopeKeys?: string[]; shop?: string }): { url: string; state: OAuthState } {
    const profile = OAUTH_PROVIDERS[providerId];
    if (!profile) throw new Error(`Unknown OAuth provider: ${providerId}`);
    if (profile.requiresShop && !opts.shop) throw new Error('Shopify requires a shop subdomain (e.g. mystore).');
    const { clientId } = this.getClientCreds(providerId);
    if (!clientId) throw new Error(`${profile.name} OAuth is not configured (missing ${profile.clientIdEnv}).`);
    const scopes = resolveScopes(profile, opts.scopeKeys?.length ? opts.scopeKeys : profile.defaultScopes);
    const state = generateState();
    const pkce = profile.pkce ? generatePkce() : undefined;
    const { authorizationUrl } = providerUrls(profile, opts.shop);
    const params = new URLSearchParams({
      client_id: clientId, redirect_uri: opts.redirectUri, response_type: 'code', state, scope: scopes.join(' '),
    });
    if (pkce) { params.set('code_challenge', pkce.challenge); params.set('code_challenge_method', 'S256'); }
    if (providerId === 'google') params.set('access_type', 'offline'); // refresh token
    if (providerId === 'microsoft') params.set('response_mode', 'query');
    const rec: OAuthState = {
      id: `ost-${crypto.randomUUID().slice(0, 8)}`, state, provider: providerId,
      codeVerifier: pkce?.verifier, redirectUri: opts.redirectUri, scopes, shop: opts.shop,
      expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(), createdAt: new Date().toISOString(),
    };
    return { url: `${authorizationUrl}?${params.toString()}`, state: rec };
  }

  /** Validate callback state: exact redirect URI, expiry, single consumption. */
  validateCallback(stateRec: OAuthState, query: { code?: string; state?: string; error?: string; error_description?: string }, redirectUri: string): void {
    if (query.error) throw new Error(`OAuth error: ${query.error}${query.error_description ? ` — ${query.error_description}` : ''}`);
    if (!query.code) throw new Error('OAuth callback missing authorization code.');
    if (!query.state || query.state !== stateRec.state) throw new Error('Invalid OAuth state (possible CSRF).');
    if (Date.parse(stateRec.expiresAt) < Date.now()) throw new Error('OAuth state expired. Please restart the connection flow.');
    if (stateRec.consumedAt) throw new Error('OAuth state already consumed (replay prevented).');
    if (redirectUri !== stateRec.redirectUri) throw new Error('Redirect URI mismatch.');
  }

  async exchangeCode(stateRec: OAuthState, code: string): Promise<{ accessToken: string; refreshToken?: string; expiresIn?: number; scope?: string }> {
    const profile = OAUTH_PROVIDERS[stateRec.provider];
    const { clientId, clientSecret } = this.getClientCreds(stateRec.provider);
    if (!clientId || !clientSecret) throw new Error(`${profile.name} OAuth client credentials are not configured.`);
    const { tokenUrl } = providerUrls(profile, stateRec.shop);
    const body = new URLSearchParams({
      grant_type: 'authorization_code', code, redirect_uri: stateRec.redirectUri,
      client_id: clientId, client_secret: clientSecret,
    });
    if (stateRec.codeVerifier) body.set('code_verifier', stateRec.codeVerifier);
    const r = await fetch(tokenUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: body.toString() });
    const d: any = await r.json().catch(() => ({}));
    if (!r.ok || d.error) throw new Error(`Token exchange failed: ${d.error_description ?? d.error ?? `HTTP ${r.status}`}`);
    const accessToken = d.access_token ?? d.accessToken;
    if (!accessToken) throw new Error('Token exchange returned no access token.');
    return { accessToken, refreshToken: d.refresh_token ?? d.refreshToken, expiresIn: d.expires_in ?? d.expiresIn, scope: d.scope };
  }

  async refreshAccessToken(providerId: OAuthProviderId, refreshToken: string, shop?: string): Promise<{ accessToken: string; refreshToken?: string; expiresIn?: number }> {
    const profile = OAUTH_PROVIDERS[providerId];
    const { clientId, clientSecret } = this.getClientCreds(providerId);
    if (!clientId || !clientSecret) throw new Error(`${profile.name} OAuth client credentials are not configured.`);
    const { tokenUrl } = providerUrls(profile, shop);
    const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret });
    const r = await fetch(tokenUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: body.toString() });
    const d: any = await r.json().catch(() => ({}));
    if (!r.ok || d.error) throw new Error(`Token refresh failed: ${d.error_description ?? d.error ?? `HTTP ${r.status}`}`);
    return { accessToken: d.access_token ?? d.accessToken, refreshToken: d.refresh_token ?? d.refreshToken, expiresIn: d.expires_in ?? d.expiresIn };
  }

  async revoke(providerId: OAuthProviderId, token: string, shop?: string): Promise<void> {
    const profile = OAUTH_PROVIDERS[providerId];
    if (!profile.revocationUrl) throw new Error(`${profile.name} does not expose a revocation endpoint.`);
    const { clientId, clientSecret } = this.getClientCreds(providerId);
    const { revocationUrl } = providerUrls(profile, shop);
    const body = new URLSearchParams({ token, token_type_hint: 'access_token' });
    if (clientId && clientSecret) { body.set('client_id', clientId); body.set('client_secret', clientSecret); }
    const r = await fetch(revocationUrl!, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body.toString() });
    if (!r.ok) throw new Error(`Revocation failed: HTTP ${r.status}`);
  }

  async testConnection(providerId: OAuthProviderId, accessToken: string, shop?: string): Promise<{ ok: boolean; detail: string }> {
    const profile = OAUTH_PROVIDERS[providerId];
    if (!profile.userinfoUrl) return { ok: true, detail: 'No userinfo endpoint; token accepted.' };
    const { userinfoUrl } = providerUrls(profile, shop);
    const r = await fetch(userinfoUrl!, { headers: { authorization: `Bearer ${accessToken}` } });
    const d: any = await r.json().catch(() => ({}));
    if (!r.ok) return { ok: false, detail: `Userinfo HTTP ${r.status}` };
    const label = d.email ?? d.login ?? d.name ?? d.sub ?? d.id ?? 'connected account';
    return { ok: true, detail: String(label) };
  }

  encryptTokens(conn: OAuthConnection, accessToken: string, refreshToken?: string, expiresIn?: number): OAuthConnection {
    conn.accessTokenEncrypted = encryptSecret(accessToken);
    if (refreshToken) conn.refreshTokenEncrypted = encryptSecret(refreshToken);
    if (expiresIn) conn.expiresAt = new Date(Date.now() + expiresIn * 1000).toISOString();
    conn.lastRefreshedAt = new Date().toISOString();
    conn.updatedAt = new Date().toISOString();
    return conn;
  }
  decryptAccessToken(conn: OAuthConnection): string | null {
    return conn.accessTokenEncrypted ? decryptSecret(conn.accessTokenEncrypted) : null;
  }
  decryptRefreshToken(conn: OAuthConnection): string | null {
    return conn.refreshTokenEncrypted ? decryptSecret(conn.refreshTokenEncrypted) : null;
  }
}

export function defaultRedirectUri(): string {
  return `${config.publicBaseUrl}/api/v1/oauth/callback`;
}
