import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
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

function blockedIpv4(address: string): boolean {
  const octets = address.split('.').map(Number);
  if (octets.length !== 4 || octets.some((part) => part < 0 || part > 255)) return true;
  const [a, b, c] = octets;
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || (b === 0 && c === 0) || (b === 0 && c === 2) || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113);
}

export function isBlockedAddress(address: string): boolean {
  const value = address.toLowerCase().replace(/^\[|\]$/g, '');
  const family = isIP(value);
  if (family === 4) return blockedIpv4(value);
  if (family !== 6) return true;
  if (value.startsWith('::ffff:')) {
    const mapped = value.slice(7);
    if (isIP(mapped) === 4) return blockedIpv4(mapped);
    const words = mapped.split(':');
    if (words.length === 2 && words.every((word) => /^[0-9a-f]{1,4}$/.test(word))) {
      const high = Number.parseInt(words[0], 16), low = Number.parseInt(words[1], 16);
      return blockedIpv4(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`);
    }
    return true;
  }
  const firstWord = Number.parseInt(value.split(':')[0] || '0', 16);
  return value === '::' || value === '::1' || value.startsWith('fc') ||
    value.startsWith('fd') || /^fe[89ab]/.test(value) || value.startsWith('ff') ||
    firstWord < 0x2000 || firstWord > 0x3fff ||
    value.startsWith('2001:0:') || value.startsWith('2001:10:') ||
    value.startsWith('2001:20:') || value.startsWith('2001:db8:');
}

async function resolveOutboundAddresses(host: string): Promise<string[]> {
  const normalized = host.replace(/^\[|\]$/g, '');
  if (isIP(normalized)) return [normalized];
  const records = await dns.lookup(normalized, { all: true, verbatim: true });
  if (!records.length) throw new Error('Outbound host did not resolve to an address.');
  const addresses = [...new Set(records.map((record) => record.address))];
  if (!config.allowPrivateHttp && addresses.some(isBlockedAddress)) {
    throw new Error('Outbound host resolves to a private, reserved, or otherwise blocked address.');
  }
  return addresses;
}

/** SSRF guard: validate DNS answers and pin each outbound connection to a checked address. */
export async function assertSafeOutboundUrl(raw: string): Promise<URL> {
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error('Invalid URL'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only http/https URLs are allowed');
  if (url.username || url.password) throw new Error('Credentials in outbound URLs are not allowed.');
  const host = url.hostname.toLowerCase();
  if (!config.allowPrivateHttp && (host === 'localhost' || host.endsWith('.localhost') || host === 'metadata.google.internal')) {
    throw new Error('Private/localhost URLs are blocked (SSRF protection).');
  }
  const addresses = await resolveOutboundAddresses(host);
  if (!config.allowPrivateHttp && addresses.some(isBlockedAddress)) throw new Error('Private/localhost URLs are blocked (SSRF protection).');
  return url;
}

export interface SafeRequestOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxResponseBytes?: number;
  maxRedirects?: number;
}

export interface SafeResponse {
  status: number;
  ok: boolean;
  headers: Record<string, string>;
  text: string;
}

/** Makes bounded HTTP requests with DNS pinning and destination validation on every redirect. */
export async function safeHttpRequest(rawUrl: string | URL, options: SafeRequestOptions = {}): Promise<SafeResponse> {
  let url = await assertSafeOutboundUrl(String(rawUrl));
  let method = (options.method ?? 'GET').toUpperCase();
  let body = options.body;
  let headers = { ...(options.headers ?? {}) };
  const timeoutMs = Math.max(1, Math.min(options.timeoutMs ?? 15_000, 60_000));
  const maxBytes = Math.max(1, Math.min(options.maxResponseBytes ?? 1_048_576, 10_485_760));
  const maxRedirects = Math.max(0, Math.min(options.maxRedirects ?? 3, 5));

  for (let redirectCount = 0; ; redirectCount++) {
    const addresses = await resolveOutboundAddresses(url.hostname);
    if (!config.allowPrivateHttp && addresses.some(isBlockedAddress)) throw new Error('Outbound host resolves to a blocked address.');
    const address = addresses[0];
    const transport = url.protocol === 'https:' ? https : http;
    const response = await new Promise<SafeResponse>((resolve, reject) => {
      const request = transport.request({
        protocol: url.protocol,
        hostname: address,
        family: isIP(address),
        port: url.port ? Number(url.port) : undefined,
        path: `${url.pathname}${url.search}`,
        method,
        headers: { ...headers, host: url.host },
        servername: url.protocol === 'https:' && !isIP(url.hostname.replace(/^\[|\]$/g, '')) ? url.hostname : undefined,
      }, (res) => {
        const chunks: Buffer[] = [];
        let length = 0;
        res.on('data', (chunk: Buffer) => {
          length += chunk.length;
          if (length > maxBytes) {
            request.destroy(new Error(`Outbound response exceeded ${maxBytes} bytes.`));
            return;
          }
          chunks.push(chunk);
        });
        res.on('error', reject);
        res.on('end', () => resolve({
          status: res.statusCode ?? 0,
          ok: (res.statusCode ?? 500) >= 200 && (res.statusCode ?? 500) < 300,
          headers: Object.fromEntries(Object.entries(res.headers).map(([key, value]) => [key, Array.isArray(value) ? value.join(', ') : value ?? ''])),
          text: Buffer.concat(chunks).toString('utf8'),
        }));
      });
      request.setTimeout(timeoutMs, () => request.destroy(new Error(`Outbound request timed out after ${timeoutMs}ms.`)));
      request.on('error', reject);
      if (body !== undefined) request.write(body);
      request.end();
    });

    const location = response.headers.location;
    if (![301, 302, 303, 307, 308].includes(response.status) || !location) return response;
    if (redirectCount >= maxRedirects) throw new Error('Outbound request exceeded the redirect limit.');
    const nextUrl = await assertSafeOutboundUrl(new URL(location, url).toString());
    if (nextUrl.origin !== url.origin) {
      headers = Object.fromEntries(Object.entries(headers).filter(([key]) => !['authorization', 'cookie', 'proxy-authorization'].includes(key.toLowerCase())));
    }
    if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === 'POST')) {
      method = 'GET';
      body = undefined;
      headers = Object.fromEntries(Object.entries(headers).filter(([key]) => !['content-length', 'content-type'].includes(key.toLowerCase())));
    }
    url = nextUrl;
  }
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
