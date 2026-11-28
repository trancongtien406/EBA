// Transport abstraction. request({method, path, query, headers, body, intent:'read'|'write', timeoutMs})
//   -> {status, headers, body}. Throws TransportTimeout / TransportNetworkError.
// RecordedTransport: replays hand-written fixtures, FAILS CLOSED on anything unrecorded.
// HttpTransport: real fetch, but refuses unless mode sandbox|live AND credential env var set AND EBA_ALLOW_NETWORK=1;
//                refuses every write while live_writes_locked.
//   Test-only exception `allowInsecureLoopbackForTests: true` (private-local-sandbox trials, docs/providers/chatwoot-live-trial.md): permits plain
//   http AND writes, but ONLY when mode === 'sandbox' and the host is literally 127.0.0.1, [::1] or localhost. Any other host => EGRESS_REFUSED
//   (checked at construction and again on every request). It never applies to mode 'live'. EBA_ALLOW_NETWORK=1 and the credential are still required.
import fs from 'node:fs';
import { ProviderError, TransportTimeout, TransportNetworkError } from './errors.mjs';
import { redactHeaders, registerSecret, redactText } from './redact.mjs';

const subset = (want, have) => {
  if (want === null || typeof want !== 'object') return want === have;
  if (have === null || typeof have !== 'object') return false;
  return Object.entries(want).every(([k, v]) => subset(v, have[k]));
};

export function loadFixtureFile(file) {
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!doc.source || !/@[0-9a-f]{7,40}$|@unverified$/.test(doc.source)) throw new Error(`fixture ${file}: "source" must look like <url>@<sha>`);
  if (!Array.isArray(doc.entries)) throw new Error(`fixture ${file}: entries[] required`);
  return doc;
}

export class RecordedTransport {
  /** @param {{entries:object[], source?:string}[]} fixtureDocs */
  constructor(fixtureDocs) {
    this.entries = fixtureDocs.flatMap((d) => d.entries.map((e) => ({ ...structuredClone(e), source: d.source, left: e.once ? 1 : Infinity })));
    this.injected = [];
    this.calls = [];
    this.kind = 'recorded';
  }
  /** Test hook: next `times` matching requests get `response` ({status,body,headers} or {fault:'timeout'|'network'}). */
  inject(match, response, times = 1) { this.injected.push({ match, response, left: times }); }
  get writeCalls() { return this.calls.filter((c) => c.intent === 'write'); }
  _find(list, req) {
    return list.find((e) => e.left > 0 && (e.match.method || 'GET') === req.method && e.match.path === req.path
      && Object.entries(e.match.query || {}).every(([k, v]) => String(req.query?.[k]) === String(v))
      && (!e.match.body || subset(e.match.body, req.body)));
  }
  async request(req) {
    this.calls.push({ method: req.method, path: req.path, query: req.query || {}, body: req.body, intent: req.intent, headers: redactHeaders(req.headers) });
    let hit = this._find(this.injected, req);
    const e = hit ?? this._find(this.entries, req);
    if (!e) throw new ProviderError('PERMANENT', 'UNRECORDED_REQUEST', `no recorded fixture for ${req.method} ${req.path}`);
    if (e.left !== Infinity) e.left -= 1;
    const r = e.response;
    if (r.fault === 'timeout') throw new TransportTimeout();
    if (r.fault === 'network') throw new TransportNetworkError();
    return { status: r.status, headers: { ...(r.headers || {}) }, body: structuredClone(r.body) };
  }
}

export const isLoopbackHost = (h) => h === '127.0.0.1' || h === '[::1]' || h === 'localhost';

export class HttpTransport {
  /**
   * @param {{baseUrl:string, mode:string, credentialRef:string, authHeader:(secret:string)=>object, liveWritesLocked?:boolean,
   *          env?:object, fetchImpl?:Function, timeoutMs?:number, defaultHeaders?:object}} o
   */
  constructor(o) {
    this.o = { liveWritesLocked: true, env: process.env, fetchImpl: undefined, timeoutMs: 8000, defaultHeaders: {}, ...o };
    if (this.o.liveWritesLocked !== true) throw new ProviderError('POLICY_DENIED', 'LIVE_WRITES_LOCKED', 'live_writes_locked must stay true');
    this.kind = 'http';
    if (this.o.allowInsecureLoopbackForTests === true) {
      let host; try { host = new URL(this.o.baseUrl).hostname; } catch { host = ''; }
      if (this.o.mode !== 'sandbox') throw new ProviderError('POLICY_DENIED', 'EGRESS_REFUSED', 'allowInsecureLoopbackForTests is only valid with mode "sandbox"');
      if (!isLoopbackHost(host)) throw new ProviderError('POLICY_DENIED', 'EGRESS_REFUSED', `allowInsecureLoopbackForTests refuses non-loopback host ${host || '(invalid)'}`);
    }
  }
  _gate(intent, loopbackTest = false) {
    const { mode, credentialRef, env } = this.o;
    if (mode !== 'sandbox' && mode !== 'live') throw new ProviderError('POLICY_DENIED', 'NETWORK_REFUSED_MODE', `mode "${mode}" never touches the network`);
    if (env.EBA_ALLOW_NETWORK !== '1') throw new ProviderError('POLICY_DENIED', 'NETWORK_REFUSED_FLAG', 'EBA_ALLOW_NETWORK=1 is required');
    const secret = credentialRef ? env[credentialRef] : undefined;
    if (!secret) throw new ProviderError('AUTH_REVOKED', 'CREDENTIAL_MISSING', `credentialRef ${credentialRef || '(none)'} is not set`);
    if (intent !== 'read' && !loopbackTest) throw new ProviderError('POLICY_DENIED', 'LIVE_WRITES_LOCKED', 'writes are locked (live_writes_locked: true)');
    registerSecret(secret);
    return secret;
  }
  async request(req) {
    const f = this.o.fetchImpl ?? globalThis.fetch;
    const loopbackTest = this.o.allowInsecureLoopbackForTests === true && this.o.mode === 'sandbox';
    if (loopbackTest && !String(req.path).startsWith('/')) throw new ProviderError('POLICY_DENIED', 'EGRESS_REFUSED', 'loopback test option requires an absolute path');
    const url = new URL(this.o.baseUrl.replace(/\/$/, '') + req.path);
    if (loopbackTest && (!isLoopbackHost(url.hostname) || (url.protocol !== 'http:' && url.protocol !== 'https:'))) throw new ProviderError('POLICY_DENIED', 'EGRESS_REFUSED', `loopback test option refuses host ${url.hostname}`);
    const secret = this._gate(req.intent, loopbackTest);
    // Runtime egress guard (security scan R-02): https only (plain http only for the loopback test option), no userinfo, optional host allowlist.
    if ((url.protocol !== 'https:' && !loopbackTest) || url.username || url.password) throw new ProviderError('POLICY_DENIED', 'EGRESS_REFUSED', 'only https URLs without userinfo are allowed');
    if (Array.isArray(this.o.allowedHosts) && !this.o.allowedHosts.some((h) => url.hostname === h || url.hostname.endsWith('.' + h))) throw new ProviderError('POLICY_DENIED', 'EGRESS_REFUSED', `host ${url.hostname} is not in allowedHosts`);
    for (const [k, v] of Object.entries(req.query || {})) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), req.timeoutMs ?? this.o.timeoutMs);
    try {
      const res = await f(url, {
        method: req.method, signal: ac.signal, redirect: 'manual',
        headers: { accept: 'application/json', ...(req.body !== undefined ? { 'content-type': 'application/json' } : {}), ...this.o.defaultHeaders, ...(req.headers || {}), ...this.o.authHeader(secret) },
        body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
      });
      const text = await res.text();
      let body; try { body = text ? JSON.parse(text) : null; } catch { body = { raw: redactText(text).slice(0, 500) }; }
      const headers = {}; res.headers?.forEach?.((v, k) => { headers[k.toLowerCase()] = v; });
      return { status: res.status, headers, body };
    } catch (e) {
      if (e?.name === 'AbortError') throw new TransportTimeout();
      if (e instanceof ProviderError) throw e;
      throw new TransportNetworkError(redactText(e?.message || 'network error'));
    } finally { clearTimeout(timer); }
  }
}
