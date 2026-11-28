// Security helpers for the Control Center: loopback enforcement, token auth, CSRF/DNS-rebinding checks, redaction, safe JSON.
import crypto from 'node:crypto';
import { redactString } from '../../policy-gateway/index.mjs';

export const sha256hex = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
export const hashToken = sha256hex;

/** Only literal loopback addresses (and the name localhost, resolved to 127.0.0.1) may be bound. */
export function assertLoopbackHost(host) {
  if (host === 'localhost') return '127.0.0.1';
  if (host === '127.0.0.1' || host === '::1') return host;
  throw new Error(`control center refuses to bind to non-loopback host "${host}" (127.0.0.1 or ::1 only)`);
}
export const isLoopbackAddress = (a) => typeof a === 'string' && (a === '::1' || a === '127.0.0.1' || a === '::ffff:127.0.0.1' || /^::ffff:127\./.test(a) || /^127\./.test(a));

export function allowedHosts(port) { return new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]); }

/** Constant-time compare of two secrets via their sha256 digests. */
export function safeEqualHash(aHex, bHex) {
  const a = Buffer.from(String(aHex), 'hex'); const b = Buffer.from(String(bHex), 'hex');
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
}

const SECRET_KEY_RE = /(secret|token|password|passwd|authorization|api[-_]?key|credential|cookie|bearer|private[-_]?key)/i;
const EXEMPT_KEYS = new Set(['tokensIn', 'tokensOut']); // usage counters, not secrets
/** Redaction on read: secret-looking keys and token/PII shapes in strings never leave the server. */
export function redactDeep(v, depth = 0) {
  if (depth > 40) return '[TRUNCATED]';
  if (typeof v === 'string') return redactString(v);
  if (Array.isArray(v)) return v.map((x) => redactDeep(x, depth + 1));
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) {
      if (typeof x === 'string' && /(digest|hash)$/i.test(k) && /^[0-9a-f]{64}$/.test(x)) o[k] = x;
      else if (!EXEMPT_KEYS.has(k) && SECRET_KEY_RE.test(k) && x !== null && x !== undefined) o[k] = '[REDACTED]';
      else o[k] = redactDeep(x, depth + 1);
    }
    return o;
  }
  return v;
}

/** JSON that stays inert even if a client sniffs it as HTML: < > & U+2028/9 are \u-escaped. */
export function safeJson(v) {
  return JSON.stringify(v).replace(/[<>&\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}

export const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
export const SECURITY_HEADERS = {
  'Content-Security-Policy': CSP,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

export const ROLE_RANK = { viewer: 1, operator: 2, approver: 3 };
export const hasRole = (user, min) => (ROLE_RANK[user.role] || 0) >= ROLE_RANK[min];
export const canSeeTenant = (user, tenantId) => user.tenantId === '*' || user.tenantId === tenantId;
