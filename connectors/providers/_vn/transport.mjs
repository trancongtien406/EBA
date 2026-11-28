// Shared helpers for the Vietnam provider adapters (V0.9). No network: the only transport shipped here is a
// RECORDED one that replays hand-written fixtures. A live transport must implement the same
// `request(method, url, opts) -> {status, headers, body}` interface and is NOT provided (live_writes_locked).
import crypto from 'node:crypto';
import { ConnectorError } from '../../mock/common.mjs';

export { ConnectorError };

// ---------- redaction (no secrets in logs/audit) ----------
const SECRET_KEY_RE = /(token|secret|authorization|access[-_]?code|cookie|password|api[-_]?key|publicapikey|signature|hmac|code_verifier|^mac$|client_secret|x-sapo-access-token|x-haravan)/i;
export function redact(v, depth = 0) {
  if (v === null || v === undefined) return v;
  if (depth > 8) return '[depth]';
  if (typeof v === 'string') return v.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED]');
  if (Array.isArray(v)) return v.map((x) => redact(x, depth + 1));
  if (typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) o[k] = SECRET_KEY_RE.test(k) ? '[REDACTED]' : redact(x, depth + 1);
    return o;
  }
  return v;
}

// ---------- URL / body helpers ----------
export function buildUrl(base, path, query = {}) {
  const u = new URL(path, base);
  for (const k of Object.keys(query).sort()) if (query[k] !== undefined && query[k] !== null) u.searchParams.append(k, String(query[k]));
  return u.toString();
}
export const formEncode = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined)).toString();

// ---------- crypto helpers (webhook verification) ----------
export const hmacHex = (key, data, alg = 'sha256') => crypto.createHmac(alg, key).update(data).digest('hex');
export const hmacBase64 = (key, data, alg = 'sha256') => crypto.createHmac(alg, key).update(data).digest('base64');
export const sha256Hex = (data) => crypto.createHash('sha256').update(data).digest('hex');
export function safeEqual(a, b) {
  const x = Buffer.from(String(a ?? '')); const y = Buffer.from(String(b ?? ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// ---------- error taxonomy ----------
export const ERROR_CODES = ['AUTH_EXPIRED', 'FORBIDDEN_SCOPE', 'NOT_FOUND', 'INVALID_REQUEST', 'RATE_LIMITED', 'QUOTA_EXCEEDED', 'TIMEOUT', 'UNAVAILABLE',
  'RECIPIENT_UNAVAILABLE', 'POLICY_WINDOW_CLOSED', 'POLICY_WINDOW_UNKNOWN', 'CONSENT_REQUIRED', 'CONSENT_DENIED', 'PURPOSE_NOT_SUPPORTED',
  'LIVE_WRITES_LOCKED', 'NOT_IMPLEMENTED', 'WEBHOOK_SIGNATURE_INVALID', 'WEBHOOK_REPLAY', 'UNKNOWN'];

export function parseRetryAfterMs(headers = {}) {
  const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const v = h['retry-after'];
  if (v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, n * 1000) : null;
}

/** Generic HTTP status -> ConnectorError. Provider-specific body codes are mapped first by `bodyMapper`. */
export function mapHttpError(provider, res, bodyMapper) {
  const { status, headers = {}, body } = res;
  const viaBody = bodyMapper && status !== 429 ? bodyMapper(body, status) : null; // HTTP 429 always wins
  const retryAfterMs = parseRetryAfterMs(headers);
  const base = { provider, status, retryAfterMs };
  if (viaBody) return new ConnectorError(viaBody.code, viaBody.message, { ...base, providerCode: viaBody.providerCode, ...(viaBody.details || {}) });
  const msg = `${provider}: HTTP ${status}`;
  if (status === 401) return new ConnectorError('AUTH_EXPIRED', msg, base);
  if (status === 403) return new ConnectorError('FORBIDDEN_SCOPE', msg, base);
  if (status === 404) return new ConnectorError('NOT_FOUND', msg, base);
  if (status === 429) return new ConnectorError('RATE_LIMITED', msg, base);
  if (status === 408 || status === 504) return new ConnectorError('TIMEOUT', msg, base);
  if (status >= 500) return new ConnectorError('UNAVAILABLE', msg, base);
  if (status >= 400) return new ConnectorError('INVALID_REQUEST', msg, base);
  return new ConnectorError('UNKNOWN', msg, base);
}

// ---------- recorded transport ----------
/**
 * Replays fixtures: { source, interactions:[{id, request:{method,url,bodyIncludes?,headerIncludes?}, response:{status,headers,body}, sticky?}] }.
 * Each interaction is consumed once (in file order) unless `sticky`. Unmatched requests THROW (never silently succeed).
 * `calls` holds redacted request records for assertions.
 */
export function createRecordedTransport(fixture) {
  // request.url may be a full URL, or a base URL + `query` object (encoded + sorted exactly as adapters build it)
  const interactions = fixture.interactions.map((i) => ({ ...i, request: { ...i.request, url: i.request.query ? buildUrl(i.request.url, '', i.request.query) : i.request.url }, used: false }));
  const calls = [];
  return {
    isRecorded: true,
    calls,
    fixtureSource: fixture.source,
    async request(method, url, opts = {}) {
      const M = method.toUpperCase();
      const bodyStr = opts.body === undefined ? '' : (typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body));
      const hit = interactions.find((i) => (!i.used || i.sticky) && i.request.method === M && i.request.url === url
        && (!i.request.bodyIncludes || i.request.bodyIncludes.every((s) => bodyStr.includes(s)))
        && (!i.request.headerIncludes || Object.entries(i.request.headerIncludes).every(([k, v]) => String(lower(opts.headers)[k.toLowerCase()] ?? '') === v)));
      calls.push({ method: M, url, headers: redact(opts.headers || {}), body: redact(tryJson(bodyStr)), matched: hit ? hit.id : null });
      if (!hit) throw new Error(`NO_RECORDING for ${M} ${url}`);
      hit.used = true;
      return structuredClone(hit.response);
    },
    unusedInteractions() { return interactions.filter((i) => !i.used && !i.sticky).map((i) => i.id); },
  };
}
const lower = (h = {}) => Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));
const tryJson = (s) => {
  try { return JSON.parse(s); } catch { /* not JSON */ }
  if (/^[^=&\s]+=/.test(s || '')) return Object.fromEntries(new URLSearchParams(s)); // form body -> object so secrets get redacted by key
  return s || undefined;
};

// ---------- retry (injected sleep: no real timers in tests) ----------
/**
 * mode 'read': retry 429 (honour Retry-After) and 5xx/timeouts. mode 'write': retry ONLY on 429 (request not processed);
 * 5xx on a write has unknown outcome -> surfaces UNAVAILABLE, the caller must reconcile via idempotency key.
 */
export async function requestWithRetry(transport, method, url, opts = {}, { provider = 'vn', mapper, maxAttempts = 3, sleep = async () => {}, mode = 'read', maxWaitMs = 60000, onRetry } = {}) {
  let attempt = 0; let last;
  while (attempt < maxAttempts) {
    attempt += 1;
    let res;
    try { res = await transport.request(method, url, opts); } catch (e) {
      if (e.message?.startsWith('NO_RECORDING')) throw e;
      last = new ConnectorError('TIMEOUT', `${provider}: transport error`, { provider }); if (mode === 'write') throw last;
      if (attempt >= maxAttempts) throw last; await sleep(backoff(attempt)); continue;
    }
    const err = (res.status >= 400 || (mapper?.isError && mapper.isError(res.body))) ? mapHttpError(provider, res, mapper?.body) : null;
    if (!err) return res;
    last = err;
    const retriable = err.code === 'RATE_LIMITED' || (mode === 'read' && (err.code === 'UNAVAILABLE' || err.code === 'TIMEOUT'));
    if (!retriable || attempt >= maxAttempts) throw err;
    const wait = Math.min(err.details.retryAfterMs ?? backoff(attempt), maxWaitMs);
    onRetry?.({ attempt, code: err.code, waitMs: wait });
    await sleep(wait);
  }
  throw last;
}
const backoff = (n) => 500 * 2 ** (n - 1);

// ---------- token manager ----------
/**
 * Single-flight token refresh with skew. `refresh(current) -> {accessToken, refreshToken?, expiresInSec}`.
 * Stores nothing outside `state` (caller persists via onUpdate). Tokens never logged.
 */
export class TokenManager {
  constructor({ provider, clock, state = {}, refresh, skewMs = 60000, onUpdate }) {
    this.provider = provider; this.clock = clock; this.state = { ...state }; this._refresh = refresh; this.skewMs = skewMs; this.onUpdate = onUpdate; this.refreshCount = 0; this._inflight = null;
  }
  expired() { return !this.state.accessToken || (this.state.expiresAt != null && this.clock.now() >= this.state.expiresAt - this.skewMs); }
  async get() { if (this.expired()) await this.refresh(); return this.state.accessToken; }
  invalidate() { this.state.expiresAt = 0; }
  async refresh() {
    if (!this._refresh) throw new ConnectorError('AUTH_EXPIRED', `${this.provider}: token expired and no refresh flow`, { provider: this.provider });
    if (!this._inflight) {
      this._inflight = (async () => {
        const r = await this._refresh(this.state);
        this.state = { ...this.state, accessToken: r.accessToken, refreshToken: r.refreshToken ?? this.state.refreshToken, expiresAt: this.clock.now() + Number(r.expiresInSec) * 1000 };
        this.refreshCount += 1; this.onUpdate?.({ provider: this.provider, expiresAt: this.state.expiresAt });
      })().finally(() => { this._inflight = null; });
    }
    return this._inflight;
  }
}

// ---------- guards ----------
export function assertNotLive(mode, provider) {
  if (mode === 'live') throw new ConnectorError('LIVE_WRITES_LOCKED', `${provider}: live mode is locked in V0.x`, { provider });
}
export function notImplemented(provider, what, why) {
  return () => { throw new ConnectorError('NOT_IMPLEMENTED', `${provider}: ${what} ${why || 'is locked/not implemented'}`, { provider }); };
}
export function makeAudit(sink = []) {
  const events = sink;
  const fn = (e) => events.push(redact({ ...e }));
  fn.events = events; return fn;
}
