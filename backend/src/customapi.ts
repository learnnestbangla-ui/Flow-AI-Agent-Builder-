/**
 * Custom API Builder: reusable, user-defined HTTP integrations.
 *
 * Supports: base URL, endpoint, GET/POST/PUT/PATCH/DELETE, headers, query
 * params, JSON body, raw body, API key / Bearer / Basic auth, timeout,
 * retry count, response mapping, connection test.
 *
 * Credentials are encrypted at rest. Safe URL validation + SSRF protection.
 * Redirects to private networks are blocked (redirect: 'error' + re-validate).
 */
import { encryptSecret, decryptSecret, maskSecret, assertSafeOutboundUrl, interpolate } from './security.js';

export type CustomApiAuthType = 'none' | 'apikey' | 'bearer' | 'basic';
export type CustomApiMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface CustomApiDef {
  id: string;
  workspaceId: string;
  name: string;
  description?: string;
  baseUrl: string;
  endpoint: string;
  method: CustomApiMethod;
  headers: Record<string, string>;
  queryParams: Record<string, string>;
  bodyType: 'json' | 'raw' | 'none';
  body?: string;
  authType: CustomApiAuthType;
  authKeyName?: string; // header name for apikey
  authEncrypted?: string; // encrypted credential (never returned)
  timeoutMs: number;
  retryCount: number;
  responseMapping?: Record<string, string>; // output key -> $json.path
  createdAt: string;
  updatedAt: string;
}

export function publicCustomApi(d: CustomApiDef): Record<string, unknown> {
  const { authEncrypted, ...rest } = d as any;
  return { ...rest, authConfigured: Boolean(authEncrypted), authMasked: authEncrypted ? maskSecret(decryptSecret(authEncrypted)) : undefined };
}

export function validateCustomApi(input: Partial<CustomApiDef>): string[] {
  const errs: string[] = [];
  if (!input.name || !String(input.name).trim()) errs.push('Name is required.');
  if (!input.baseUrl) errs.push('Base URL is required.');
  else {
    try { const u = new URL(input.baseUrl); if (!['http:', 'https:'].includes(u.protocol)) errs.push('Base URL must be http or https.'); }
    catch { errs.push('Base URL is invalid.'); }
  }
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(String(input.method ?? 'GET').toUpperCase())) errs.push('Method must be GET, POST, PUT, PATCH, or DELETE.');
  if (input.timeoutMs !== undefined && (input.timeoutMs < 100 || input.timeoutMs > 60000)) errs.push('Timeout must be between 100ms and 60000ms.');
  if (input.retryCount !== undefined && (input.retryCount < 0 || input.retryCount > 5)) errs.push('Retry count must be between 0 and 5.');
  return errs;
}

export interface CustomApiCallResult {
  status: 'ok' | 'error';
  mode: 'live';
  statusCode?: number;
  data?: unknown;
  mapped?: Record<string, unknown>;
  error?: string;
  retryable?: boolean;
}

/** Execute a custom API definition against the real endpoint. */
export async function callCustomApi(def: CustomApiDef, input: Record<string, unknown> = {}): Promise<CustomApiCallResult> {
  const errs = validateCustomApi(def);
  if (errs.length) return { status: 'error', mode: 'live', error: errs.join(' ') };
  const method = def.method.toUpperCase() as CustomApiMethod;
  const endpoint = interpolate(def.endpoint ?? '', input);
  const fullUrl = `${def.baseUrl.replace(/\/$/, '')}/${endpoint.replace(/^\//, '')}`;
  let url: URL;
  try { url = await assertSafeOutboundUrl(fullUrl); } catch (e: any) { return { status: 'error', mode: 'live', error: e.message }; }
  for (const [k, v] of Object.entries(def.queryParams ?? {})) url.searchParams.set(k, interpolate(String(v), input));

  const headers: Record<string, string> = { ...(def.headers ?? {}) };
  for (const k of Object.keys(headers)) headers[k] = interpolate(headers[k], input);
  // Auth
  if (def.authEncrypted) {
    const secret = decryptSecret(def.authEncrypted);
    if (def.authType === 'bearer') headers['authorization'] = `Bearer ${secret}`;
    else if (def.authType === 'apikey') headers[def.authKeyName ?? 'x-api-key'] = secret;
    else if (def.authType === 'basic') {
      const [u, p] = secret.split(':');
      headers['authorization'] = `Basic ${Buffer.from(`${u ?? ''}:${p ?? ''}`).toString('base64')}`;
    }
  }
  let body: string | undefined;
  if (!['GET', 'DELETE'].includes(method) && def.bodyType !== 'none') {
    if (def.bodyType === 'json') {
      headers['content-type'] = 'application/json';
      body = interpolate(def.body ?? '{}', input);
      try { JSON.parse(body); } catch { return { status: 'error', mode: 'live', error: 'JSON body is invalid after interpolation.' }; }
    } else {
      body = interpolate(def.body ?? '', input);
    }
  }
  const maxRetries = Math.min(def.retryCount ?? 0, 5);
  let lastErr: Error | null = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), def.timeoutMs ?? 15000);
    try {
      // redirect: 'error' blocks redirects to private networks (SSRF via redirect).
      const res = await fetch(url, { method, headers, body, signal: ctrl.signal, redirect: 'error' });
      clearTimeout(t);
      const text = await res.text();
      let data: unknown; try { data = JSON.parse(text); } catch { data = text; }
      if (!res.ok) {
        const err: any = new Error(`Custom API HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }
      const mapped = def.responseMapping ? mapResponse(data, def.responseMapping) : undefined;
      return { status: 'ok', mode: 'live', statusCode: res.status, data, mapped };
    } catch (e: any) {
      clearTimeout(t);
      lastErr = e;
      const retryable = e.status === 429 || (e.status ?? 0) >= 500 || e.name === 'AbortError';
      if (!retryable || attempt === maxRetries) {
        return { status: 'error', mode: 'live', error: e.name === 'AbortError' ? `Request timed out after ${def.timeoutMs}ms.` : e.message, retryable };
      }
      await new Promise(r => setTimeout(r, Math.min(500 * 2 ** attempt, 4000)));
    }
  }
  return { status: 'error', mode: 'live', error: lastErr?.message ?? 'Unknown error', retryable: true };
}

function mapResponse(data: unknown, mapping: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, path] of Object.entries(mapping)) {
    const clean = path.replace(/^\$json\.?/, '');
    out[k] = clean.split('.').reduce<unknown>((acc, p) => (acc && typeof acc === 'object' ? (acc as any)[p] : undefined), data);
  }
  return out;
}

export function encryptCustomApiAuth(def: CustomApiDef, secret: string): CustomApiDef {
  return { ...def, authEncrypted: encryptSecret(secret) };
}
