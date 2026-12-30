import crypto from 'node:crypto';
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

/** SSRF guard: block cloud metadata + private ranges unless explicitly allowed for local dev. */
const PRIVATE = [/^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^127\./, /^::1$/, /^fe80:/i, /^169\.254\./];
export async function assertSafeOutboundUrl(raw: string): Promise<URL> {
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error('Invalid URL'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only http/https URLs are allowed');
  const host = url.hostname.toLowerCase();
  if (host === 'metadata.google.internal' || host === '169.254.169.254') throw new Error('Blocked metadata endpoint');
  const isPrivateName = host === 'localhost' || PRIVATE.some((r) => r.test(host));
  if (isPrivateName && !config.allowPrivateHttp) throw new Error('Private/localhost URLs are blocked (SSRF protection). Set ALLOW_PRIVATE_HTTP=true for local development.');
  return url;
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
/** Compare with numeric coercion so "10" > 5 behaves as a number test. */
function compare(left: unknown, right: unknown, op: '>' | '<' | '>=' | '<='): boolean {
  const ln = typeof left === 'number' ? left : (typeof left === 'string' && left.trim() !== '' && !Number.isNaN(Number(left)) ? Number(left) : undefined);
  const rn = typeof right === 'number' ? right : (typeof right === 'string' && right.trim() !== '' && !Number.isNaN(Number(right)) ? Number(right) : undefined);
  const a = ln !== undefined ? ln : left as any;
  const b = rn !== undefined ? rn : right as any;
  if (typeof a !== 'number' || typeof b !== 'number') return false; // non-numeric ordering is not supported
  switch (op) { case '>': return a > b; case '<': return a < b; case '>=': return a >= b; case '<=': return a <= b; }
}

export function evalCondition(expr: string, ctx: Record<string, unknown>): boolean {
  // Normalise both accepted forms:
  //   "$json.priority == \"high\""  and  "{{$json.priority}} == \"high\""
  // (the latter is what the workflow UI writes into node config).
  const unwrapped = expr.trim().replace(/^\{\{\s*(.+?)\s*\}\}$/s, '$1');
  const templated = unwrapped.replace(/\{\{\s*(\$json\.[A-Za-z0-9_.]+)\s*\}\}/g, '$1');
  const trimmed = templated.replace(/===/g, '==').replace(/!==/g, '!='.trim()).trim();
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
    case '>': return compare(left, right, '>');
    case '<': return compare(left, right, '<');
    case '>=': return compare(left, right, '>=');
    case '<=': return compare(left, right, '<=');
    default: return false;
  }
}
