import crypto from 'node:crypto';
import net from 'node:net';
import dns from 'node:dns/promises';
import { Agent, fetch as undiciFetch } from 'undici';
import { encryptionKeyBuffer, config } from './config.js';

/** AES-256-GCM credential encryption. Format: v1.<iv>.<tag>.<ciphertext> (base64url) */
export function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKeyBuffer(), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${enc.toString('base64url')}`;
}
export function decryptSecret(payload: string): string {
  const [v, ivB, tagB, dataB] = payload.split('.');
  if (v !== 'v1' || !ivB || !tagB || !dataB) throw new Error('Unsupported credential format');
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKeyBuffer(), Buffer.from(ivB, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagB, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(dataB, 'base64url')), decipher.final()]).toString('utf8');
}
export function hashApiKey(raw: string): string { return crypto.createHash('sha256').update(raw).digest('hex'); }
export function maskSecret(s: string): string {
  if (!s) return '';
  const head = s.slice(0, 4), tail = s.slice(-4);
  return `${head}••••••••${tail}`;
}
export function timingSafeEqualStr(a: string, b: string): boolean {
  const ba = Buffer.from(a), bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}
export function signHmac(secret: string, body: string): string {
  return crypto.createHmac('sha256', secret).update(body).digest('hex');
}

/** Return true for addresses which must never be reachable from a hosted worker. */
export function isPrivateIp(address: string): boolean {
  let ip = address.toLowerCase().split('%')[0];
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (net.isIP(ip) === 4) {
    const p = ip.split('.').map(Number);
    return p[0] === 10 || p[0] === 127 || p[0] === 0 || p[0] >= 224 ||
      (p[0] === 169 && p[1] === 254) || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
      (p[0] === 192 && p[1] === 168) || (p[0] === 100 && p[1] >= 64 && p[1] <= 127) ||
      (p[0] === 192 && p[1] === 0 && p[2] === 0) || (p[0] === 198 && (p[1] === 18 || p[1] === 19));
  }
  if (net.isIP(ip) === 6) {
    return ip === '::' || ip === '::1' || ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb') ||
      ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('ff') || ip.includes('169.254.');
  }
  return true;
}

function hostnameWithoutBrackets(host: string): string { return host.replace(/^\[|\]$/g, '').toLowerCase(); }
function isMetadataHostname(host: string): boolean {
  return host === 'metadata.google.internal' || host === 'metadata' || host === '169.254.169.254';
}

async function resolveAddresses(host: string): Promise<string[]> {
  const clean = hostnameWithoutBrackets(host);
  if (net.isIP(clean)) return [clean];
  const records = await dns.lookup(clean, { all: true, verbatim: true });
  return records.map((r) => r.address);
}

/**
 * Validate a URL and every address DNS resolves to. The returned URL is only a
 * validation result; safeFetch pins the validated addresses for the actual socket.
 */
export async function assertSafeOutboundUrl(raw: string): Promise<URL> {
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error('Invalid URL'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only http/https URLs are allowed');
  if (url.username || url.password) throw new Error('URLs containing embedded credentials are not allowed');
  const host = hostnameWithoutBrackets(url.hostname);
  if (isMetadataHostname(host)) throw new Error('Blocked metadata endpoint');
  if (!config.allowPrivateHttp) {
    let addresses: string[];
    try { addresses = await resolveAddresses(host); } catch { throw new Error(`Unable to resolve host: ${host}`); }
    if (!addresses.length || addresses.some(isPrivateIp)) throw new Error('Private, local, or non-public network URLs are blocked (SSRF protection).');
  } else if (isMetadataHostname(host)) {
    throw new Error('Blocked metadata endpoint');
  }
  return url;
}

export interface SafeFetchOptions extends RequestInit {
  timeoutMs?: number;
  maxResponseBytes?: number;
  maxRedirects?: number;
  redirectPolicy?: 'follow' | 'same-origin' | 'error';
  /** Used internally by the MCP transport to keep streaming responses open. */
  stream?: boolean;
}

function publicUrl(url: URL): string {
  const copy = new URL(url);
  copy.username = ''; copy.password = '';
  return copy.toString();
}

/**
 * Fetch with DNS pinning and manual redirect handling. Each redirect is
 * re-validated, credentials are stripped on cross-origin redirects, and response
 * bytes are capped. The optional streaming mode is intended for MCP transports.
 */
export async function safeFetch(raw: string, init: SafeFetchOptions = {}): Promise<Response> {
  const {
    timeoutMs = 15_000, maxResponseBytes = 1_048_576, maxRedirects = 3, redirectPolicy = 'follow', stream = false,
    ...requestInit
  } = init;
  let current = await assertSafeOutboundUrl(raw);
  const originalOrigin = current.origin;
  let method = String(requestInit.method ?? 'GET').toUpperCase();
  let headers = new Headers(requestInit.headers ?? {});
  let body = requestInit.body;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  timeout.unref?.();
  const onAbort = () => controller.abort();
  requestInit.signal?.addEventListener?.('abort', onAbort, { once: true });

  try {
    for (let redirect = 0; redirect <= maxRedirects; redirect++) {
      const addresses = await resolveAddresses(hostnameWithoutBrackets(current.hostname));
      if (!addresses.length) throw new Error('DNS resolution returned no addresses');
      if (!config.allowPrivateHttp && addresses.some(isPrivateIp)) throw new Error('Blocked private network address');
      const lookup = (hostname: string, options: any, callback: any) => {
        const wanted = hostnameWithoutBrackets(hostname);
        const candidates = wanted === hostnameWithoutBrackets(current.hostname) ? addresses : [hostnameWithoutBrackets(wanted)];
        const safe = candidates.filter((a) => config.allowPrivateHttp || !isPrivateIp(a));
        if (!safe.length) { callback(new Error('Blocked DNS address'), null); return; }
        if (options?.all) callback(null, safe.map((address) => ({ address, family: net.isIP(address) === 6 ? 6 : 4 })));
        else callback(null, safe[0], net.isIP(safe[0]) === 6 ? 6 : 4);
      };
      const agent = new Agent({ connect: { lookup }, maxResponseSize: maxResponseBytes } as any);
      try {
        const response: any = await undiciFetch(current, {
          ...requestInit, method, headers, body, signal: controller.signal,
          dispatcher: agent, redirect: 'manual',
        } as any);
        if ([301, 302, 303, 307, 308].includes(response.status) && response.headers.get('location')) {
          const next = new URL(response.headers.get('location')!, current);
          await response.body?.cancel().catch(() => {});
          await agent.close().catch(() => {});
          if (redirect >= maxRedirects) throw new Error('Too many redirects');
          if (redirectPolicy === 'error') throw new Error('Redirects are disabled for this request');
          if (redirectPolicy === 'same-origin' && next.origin !== originalOrigin) throw new Error('Cross-origin redirect is not allowed');
          current = await assertSafeOutboundUrl(next.toString());
          const crossOrigin = current.origin !== originalOrigin;
          if (crossOrigin) { headers.delete('authorization'); headers.delete('cookie'); headers.delete('x-api-key'); }
          if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === 'POST')) { method = 'GET'; body = undefined; headers.delete('content-type'); headers.delete('content-length'); }
          continue;
        }
        const responseHeaders = new Headers(response.headers);
        if (!stream) {
          const buffer = Buffer.from(await response.arrayBuffer());
          await agent.close().catch(() => {});
          if (buffer.byteLength > maxResponseBytes) throw new Error('Response exceeds configured size limit');
          return new Response(buffer.byteLength ? buffer : null, { status: response.status, statusText: response.statusText, headers: responseHeaders });
        }
        if (!response.body) { await agent.close().catch(() => {}); return new Response(null, { status: response.status, headers: responseHeaders }); }
        let received = 0;
        const closeAgent = () => { void agent.close().catch(() => {}); };
        const bodyStream = response.body.pipeThrough(new TransformStream({
          transform(chunk: any, sink: any) {
            received += chunk?.byteLength ?? 0;
            if (received > maxResponseBytes) { closeAgent(); sink.error(new Error('Response exceeds configured size limit')); return; }
            sink.enqueue(chunk);
          },
          flush() { closeAgent(); },
          cancel() { closeAgent(); },
        } as any));
        return new Response(bodyStream, { status: response.status, statusText: response.statusText, headers: responseHeaders });
      } catch (error) {
        await agent.close().catch(() => {});
        throw error;
      }
    }
    throw new Error('Too many redirects');
  } finally {
    clearTimeout(timeout);
    requestInit.signal?.removeEventListener?.('abort', onAbort);
  }
}

/** Remove common credential values before logs or errors are persisted. */
export function redactSecrets(value: unknown, secrets: Array<string | undefined> = []): any {
  const hidden = secrets.filter((s): s is string => Boolean(s && s.length >= 3));
  const visit = (input: any): any => {
    if (typeof input === 'string') {
      let out = input.replace(/((?:authorization|api[-_]?key|token|secret|password|credential)\s*[:=]\s*)(["']?)[^\s,"'}]+/gi, '$1$2••••••••');
      for (const secret of hidden) out = out.split(secret).join('••••••••');
      return out;
    }
    if (Array.isArray(input)) return input.map(visit);
    if (input && typeof input === 'object') return Object.fromEntries(Object.entries(input).map(([k, v]) => [k, /key|token|secret|password|credential|authorization/i.test(k) ? '••••••••' : visit(v)]));
    return input;
  };
  return visit(value);
}

/** Template interpolation {{ $json.path }} and {{$json.path}} — no eval, path-only access. */
export function interpolate(template: string, ctx: Record<string, unknown>): string {
  return template.replace(/\{\{\s*\$json(?:\.([A-Za-z0-9_.]+))?\s*\}\}/g, (_m, p: string | undefined) => {
    if (!p) return JSON.stringify(ctx);
    const val = p.split('.').reduce<unknown>((acc, k) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[k] : undefined), ctx);
    return val === undefined ? '' : typeof val === 'string' ? val : JSON.stringify(val);
  });
}
/** Safe condition subset: `$json.field == value`, `!=`, `>`, `<`, `>=`, `<=`, bare truthy path. No eval. */
export function evalCondition(expr: string, ctx: Record<string, unknown>): boolean {
  const trimmed = expr.trim().replace(/^\{\{/, '').replace(/\}\}$/, '').trim();
  const m = trimmed.match(/^\$json\.([A-Za-z0-9_.]+)\s*(==|!=|>=|<=|>|<)?\s*(.*)$/);
  if (!m) return false;
  const pathKey = m[1], op = m[2];
  const left: unknown = pathKey.split('.').reduce<unknown>((a, k) => (a && typeof a === 'object' ? (a as Record<string, unknown>)[k] : undefined), ctx);
  if (!op) return Boolean(left);
  let right: unknown = (m[3] ?? '').trim();
  if (/^".*"$/.test(right as string) || /^'.*'$/.test(right as string)) right = (right as string).slice(1, -1);
  else if (right === 'true') right = true; else if (right === 'false') right = false;
  else if (right !== '' && !Number.isNaN(Number(right))) right = Number(right);
  switch (op) {
    case '==': return left == right; // eslint-disable-line eqeqeq
    case '!=': return left != right; // eslint-disable-line eqeqeq
    case '>': return (left as number) > (right as number);
    case '<': return (left as number) < (right as number);
    case '>=': return (left as number) >= (right as number);
    case '<=': return (left as number) <= (right as number);
    default: return false;
  }
}
