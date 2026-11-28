// EBA Control Center server (V0.7). Dependency-free node:http, loopback only, bearer-token auth, server-side RBAC.
// Reads workspace state files (data.mjs); every state change goes through the policy gateway (approve/reject/kill switch).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { createGateway, FileStore, ConnectorRegistry } from '../../policy-gateway/index.mjs';
import { Workspace, fileSig, overview, listRuns, runDetail, trace, listApprovals, approvalDetail, listAudit, agents, skills, connectors, evals, runSummary } from './data.mjs';
import { assertLoopbackHost, isLoopbackAddress, allowedHosts, hashToken, safeEqualHash, safeJson, redactDeep, SECURITY_HEADERS, hasRole, canSeeTenant } from './security.mjs';

export { assertLoopbackHost, hashToken };
const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(HERE, '..', 'web');
const REPO_ROOT = path.resolve(HERE, '..', '..', '..');
const PAGES = new Set(['/', '/overview', '/runs', '/approvals', '/agents', '/skills', '/connectors', '/audit', '/killswitch', '/evals']);
const STATIC = { '/static/app.js': ['app.js', 'text/javascript; charset=utf-8'], '/static/style.css': ['style.css', 'text/css; charset=utf-8'], '/static/state.mjs': ['state.mjs', 'text/javascript; charset=utf-8'] };
const GW_FILES = ['audit', 'approvals', 'invocations', 'controls', 'budget'];
const ROLES = new Set(['viewer', 'operator', 'approver']);
const MAX_BODY = 64 * 1024;

class HttpError extends Error { constructor(status, code, message) { super(message || code); this.status = status; this.code = code; } }

export function loadManifests(root) {
  const dir = path.join(root, 'connectors', 'manifests'); const m = new Map();
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.yaml')).sort()) { const x = YAML.parse(fs.readFileSync(path.join(dir, f), 'utf8')); m.set(x.id, x); }
  return m;
}
export function loadPolicies(root) {
  const dir = path.join(root, 'policies'); const out = {};
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.yaml')).sort()) out[path.basename(f, '.yaml')] = YAML.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  return out;
}

/** Users: bootstrap token (random / EBA_CC_TOKEN / option) + `<workspace>/.eba/control-center.json` {users:[{actorId, role, tenantId, tokenSha256, gatewayRole?}]}. */
function loadUsers({ workspace, token, users, env }) {
  const list = []; const issued = {};
  const add = (u) => {
    if (!ROLES.has(u.role)) throw new Error(`control center user "${u.actorId}": role must be viewer|operator|approver`);
    if (!u.actorId || !/^[0-9a-f]{64}$/.test(u.tokenSha256 || '')) throw new Error('control center user needs actorId and tokenSha256 (64 hex)');
    list.push({ actorId: String(u.actorId), role: u.role, tenantId: u.tenantId || '*', gatewayRole: u.gatewayRole || 'manager', tokenSha256: u.tokenSha256 });
  };
  let bootstrap = true;
  const cfgFile = path.join(workspace, '.eba', 'control-center.json');
  if (fs.existsSync(cfgFile)) {
    const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
    if (cfg.bootstrap === false) bootstrap = false;
    for (const u of cfg.users || []) { if (u.token) throw new Error('control-center.json must hold tokenSha256, never a plain token'); add(u); }
  }
  for (const u of users || []) add({ ...u, tokenSha256: u.tokenSha256 || hashToken(u.token) });
  if (bootstrap) {
    const t = token || env.EBA_CC_TOKEN || crypto.randomBytes(24).toString('base64url');
    if (t.length < 16) throw new Error('control center token must be at least 16 characters');
    add({ actorId: 'local-admin', role: 'approver', tenantId: '*', tokenSha256: hashToken(t) }); issued.token = t;
  }
  if (!list.length) throw new Error('no control center users configured');
  return { list, issued };
}

/**
 * @param {{now?:()=>number, workspace:string, port?:number, host?:string, token?:string, users?:object[], gateway?:object, root?:string, pollMs?:number, env?:object}} o
 */
export async function startControlCenter(o = {}) {
  const host = assertLoopbackHost(o.host || '127.0.0.1');
  const workspace = path.resolve(o.workspace || process.cwd());
  const root = path.resolve(o.root || REPO_ROOT);
  const stateDir = path.resolve(o.stateDir || path.join(workspace, '.eba', 'state'));
  const ws = new Workspace({ workspace, stateDir, root, now: o.now });
  const { list: users, issued } = loadUsers({ workspace, token: o.token, users: o.users, env: o.env || process.env });
  const pollMs = o.pollMs ?? 1000;
  let port = 0;
  let hosts = new Set();

  // ---- gateway (injected for tests; otherwise opened lazily on the shared FileStore and reopened when files change under it)
  let gw = o.gateway || null; let gwStore = null; let gwSig = '';
  const ownGateway = !o.gateway;
  const gwTokens = new Map();
  function ensureGateway() {
    const sig = fileSig(stateDir, GW_FILES);
    if (gw && (!ownGateway || sig === gwSig)) return gw;
    if (gwStore) { try { gwStore.close(); } catch { /* closed */ } }
    gwTokens.clear();
    try {
      gwStore = new FileStore({ dir: stateDir });
      gw = createGateway({ manifests: loadManifests(root), policies: loadPolicies(root), connectors: new ConnectorRegistry(), store: gwStore });
    } catch (e) { gw = null; throw new HttpError(503, 'GATEWAY_UNAVAILABLE', `policy gateway could not open the state store: ${e.message}`); }
    gwSig = fileSig(stateDir, GW_FILES); return gw;
  }
  const afterGatewayWrite = () => { if (ownGateway) gwSig = fileSig(stateDir, GW_FILES); };
  /** Gateway principal for a CC user, minted per (actor, tenant) and never sent to the client. */
  function approverToken(user, tenantId) {
    const k = `${user.actorId}|${tenantId}`;
    if (!gwTokens.has(k)) gwTokens.set(k, ensureGateway().issueToken({ tenantId, actorId: user.actorId, role: user.gatewayRole, scopes: ['approval.grant'] }));
    return gwTokens.get(k);
  }

  // ---- helpers
  const send = (res, status, body, extra = {}) => {
    const text = safeJson(redactDeep(body));
    res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(text), ...extra }); res.end(text);
  };
  const sendText = (res, status, type, text) => { res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': type, 'Content-Length': Buffer.byteLength(text) }); res.end(text); };
  const authenticate = (req) => {
    const h = req.headers.authorization || ''; const m = /^Bearer ([A-Za-z0-9._~+/=-]{8,512})$/.exec(h);
    if (!m) return null; const hh = hashToken(m[1]);
    for (const u of users) if (safeEqualHash(u.tokenSha256, hh)) return u; // no early exit on a match order leak: all hashes are same length
    return null;
  };
  const need = (user, role) => { if (!hasRole(user, role)) throw new HttpError(403, 'FORBIDDEN', `role ${role} required (you are ${user.role})`); };
  const readBody = (req) => new Promise((resolve, reject) => {
    let n = 0; const chunks = [];
    req.on('data', (c) => { n += c.length; if (n > MAX_BODY) { reject(new HttpError(413, 'BODY_TOO_LARGE')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { const j = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}; if (!j || typeof j !== 'object' || Array.isArray(j)) throw 0; resolve(j); } catch { reject(new HttpError(400, 'BAD_JSON', 'body must be a JSON object')); } });
    req.on('error', reject);
  });
  const csrf = (req) => {
    const ct = String(req.headers['content-type'] || '').toLowerCase().replace(/\s/g, '');
    if (ct !== 'application/json' && ct !== 'application/json;charset=utf-8') throw new HttpError(415, 'CONTENT_TYPE', 'Content-Type must be application/json');
    const origin = req.headers.origin;
    if (origin !== undefined && ![...hosts].some((h) => origin === `http://${h}`)) throw new HttpError(403, 'ORIGIN', 'cross-origin request refused');
    const site = req.headers['sec-fetch-site'];
    if (site !== undefined && site !== 'same-origin' && site !== 'none') throw new HttpError(403, 'ORIGIN', 'cross-site request refused');
  };
  const q = (url) => Object.fromEntries(url.searchParams);
  const mapGatewayError = (r) => {
    const d = r.detail || r.reasonCode;
    const status = d === 'self_approval' || r.reasonCode === 'SCOPE_MISSING' ? 403 : d === 'not_found_for_tenant' ? 404 : r.reasonCode === 'CREDENTIAL_REVOKED' ? 401 : 409;
    return new HttpError(status, r.reasonCode || 'DENIED', `gateway refused: ${r.reasonCode}${r.detail ? ` (${r.detail})` : ''}`);
  };

  // ---- route handlers
  async function decide(user, id, approve, body) {
    need(user, 'approver');
    const a = ws.approvals().list.find((x) => x.id === id);
    if (!a || !canSeeTenant(user, a.tenantId)) throw new HttpError(404, 'NOT_FOUND');
    if (!/^[0-9a-f]{64}$/.test(String(body.expectedActionHash || ''))) throw new HttpError(400, 'HASH_REQUIRED', 'expectedActionHash (the hash shown on screen) is required');
    if (!approve && String(body.reason ?? '').trim().length < 3) throw new HttpError(400, 'REASON_REQUIRED', 'a reject reason of at least 3 characters is required (it is written to the audit log)');
    if (body.expectedActionHash !== a.actionHash) throw new HttpError(409, 'HASH_MISMATCH', 'the approval payload changed since you reviewed it; reload and review again');
    const g = ensureGateway(); const tok = approverToken(user, a.tenantId);
    const r = approve ? g.approve(id, tok) : g.reject(id, tok, String(body.reason || '').slice(0, 500));
    afterGatewayWrite();
    if (!r.ok) throw mapGatewayError(r);
    return { ok: true, id, state: approve ? 'approved' : 'rejected', decidedBy: user.actorId, reasonCode: r.reasonCode, auditCorrelationId: r.correlationId };
  }
  function killSwitch(user, body) {
    const scope = body.scope; const id = String(body.id ?? '');
    if (!['tenant', 'agent', 'tool'].includes(scope) || !/^[A-Za-z0-9._:-]{1,100}$/.test(id)) throw new HttpError(400, 'BAD_REQUEST', 'scope (tenant|agent|tool) and id are required');
    if (typeof body.on !== 'boolean') throw new HttpError(400, 'BAD_REQUEST', 'on must be true or false');
    if (body.confirm !== `${scope}:${id}`) throw new HttpError(400, 'CONFIRMATION_REQUIRED', `type the confirmation "${scope}:${id}"`);
    need(user, body.on ? 'operator' : 'approver'); // switching ON is easy, switching OFF needs an approver
    if (user.tenantId !== '*' && !(scope === 'tenant' && id === user.tenantId)) throw new HttpError(403, 'FORBIDDEN', 'tenant-scoped users may only switch their own tenant; agent and tool switches are global');
    const g = ensureGateway();
    if (body.on) g.setKillSwitch(scope, id); else g.clearKillSwitch(scope, id);
    afterGatewayWrite();
    return { ok: true, scope, id, on: body.on, by: user.actorId };
  }

  async function route(req, res, url, user) {
    const p = url.pathname; const m = req.method;
    let mm;
    if (m === 'GET') {
      if (p === '/api/session') return send(res, 200, { actorId: user.actorId, role: user.role, tenantId: user.tenantId, simulation: ws.simulation, workspace: path.basename(workspace) });
      if (p === '/api/overview') return send(res, 200, overview(ws, user));
      if (p === '/api/runs') return send(res, 200, listRuns(ws, user, q(url)));
      if ((mm = /^\/api\/runs\/([^/]+)$/.exec(p))) { const d = runDetail(ws, user, decodeURIComponent(mm[1])); return d ? send(res, 200, d) : send(res, 404, { error: 'NOT_FOUND' }); }
      if ((mm = /^\/api\/trace\/([^/]+)$/.exec(p))) { const d = trace(ws, user, decodeURIComponent(mm[1])); return d ? send(res, 200, d) : send(res, 404, { error: 'NOT_FOUND' }); }
      if (p === '/api/approvals') return send(res, 200, listApprovals(ws, user, q(url)));
      if ((mm = /^\/api\/approvals\/([^/]+)$/.exec(p))) { const d = approvalDetail(ws, user, decodeURIComponent(mm[1])); return d ? send(res, 200, d) : send(res, 404, { error: 'NOT_FOUND' }); }
      if (p === '/api/agents') return send(res, 200, agents(ws, user));
      if (p === '/api/skills') return send(res, 200, skills(ws, q(url)));
      if (p === '/api/connectors') return send(res, 200, connectors(ws, user));
      if (p === '/api/audit') return send(res, 200, listAudit(ws, user, q(url)));
      if (p === '/api/audit/verify') return send(res, 200, ws.verifyAudit());
      if (p === '/api/killswitch') { const c = ws.controls(); return send(res, 200, { present: c.present, kill: c.kill.filter((k) => user.tenantId === '*' || (k.scope === 'tenant' && k.id === user.tenantId)), suspended: c.suspended.filter((s) => canSeeTenant(user, s.tenantId)) }); }
      if (p === '/api/evals') return send(res, 200, evals(ws));
      if (p === '/api/stream') return stream(req, res, user);
      return send(res, 404, { error: 'NOT_FOUND' });
    }
    if (m === 'POST') {
      csrf(req); const body = await readBody(req);
      if ((mm = /^\/api\/approvals\/([^/]+)\/(approve|reject)$/.exec(p))) return send(res, 200, await decide(user, decodeURIComponent(mm[1]), mm[2] === 'approve', body));
      if (p === '/api/killswitch') return send(res, 200, killSwitch(user, body));
      if ((mm = /^\/api\/agents\/([^/]+)\/(pause|resume)$/.exec(p))) {
        const id = decodeURIComponent(mm[1]); const on = mm[2] === 'pause';
        return send(res, 200, killSwitch(user, { scope: 'agent', id, on, confirm: body.confirm }));
      }
      return send(res, 404, { error: 'NOT_FOUND' });
    }
    return send(res, 405, { error: 'METHOD_NOT_ALLOWED' }, { Allow: 'GET, POST' });
  }

  // ---- SSE (polls the runs file; no websockets, no timers per client)
  const clients = new Set(); let snapshot = new Map();
  const snap = () => new Map(ws.runs().runs.map((r) => [r.runId, `${r.state}|${r.updatedAt}|${r.currentStep}`]));
  function stream(req, res, user) {
    if (clients.size >= 20) throw new HttpError(429, 'TOO_MANY_STREAMS');
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/event-stream; charset=utf-8', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write(`retry: 3000\nevent: hello\ndata: ${safeJson({ simulation: ws.simulation, runs: snapshot.size })}\n\n`);
    const c = { res, user }; clients.add(c); req.on('close', () => clients.delete(c));
  }
  snapshot = snap();
  let tick = 0;
  const timer = setInterval(() => {
    if (!clients.size) { snapshot = snap(); return; }
    tick++; const next = snap(); const changed = [];
    for (const [id, sig] of next) if (snapshot.get(id) !== sig) changed.push(id);
    snapshot = next;
    const runs = changed.length ? ws.runs().runs.filter((r) => changed.includes(r.runId)) : [];
    for (const c of clients) {
      const vis = runs.filter((r) => canSeeTenant(c.user, r.tenantId));
      if (vis.length) for (const r of vis) c.res.write(`event: run\ndata: ${safeJson(redactDeep(runSummary(r)))}\n\n`);
      else if (tick % 15 === 0) c.res.write(': keepalive\n\n');
    }
  }, pollMs);
  timer.unref();

  // ---- the server
  const server = http.createServer(async (req, res) => {
    try {
      if (!isLoopbackAddress(req.socket.remoteAddress)) throw new HttpError(403, 'NOT_LOOPBACK');
      if (!hosts.has(String(req.headers.host || '').toLowerCase())) throw new HttpError(403, 'BAD_HOST', 'Host header refused (DNS rebinding protection)');
      const url = new URL(req.url, `http://${req.headers.host}`);
      if (!url.pathname.startsWith('/api/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'METHOD_NOT_ALLOWED');
        if (STATIC[url.pathname]) { const [f, type] = STATIC[url.pathname]; return sendText(res, 200, type, fs.readFileSync(path.join(WEB, f), 'utf8')); }
        if (PAGES.has(url.pathname) || /^\/runs\/[^/]+$/.test(url.pathname)) return sendText(res, 200, 'text/html; charset=utf-8', fs.readFileSync(path.join(WEB, 'index.html'), 'utf8'));
        throw new HttpError(404, 'NOT_FOUND');
      }
      const user = authenticate(req);
      if (!user) return send(res, 401, { error: 'UNAUTHENTICATED', message: 'send Authorization: Bearer <token>' }, { 'WWW-Authenticate': 'Bearer' });
      await route(req, res, url, user);
    } catch (e) {
      if (e && e.status === 400 && !(e instanceof HttpError)) e = new HttpError(400, 'BAD_REQUEST', e.message);
      const status = e instanceof HttpError ? e.status : 500;
      if (res.headersSent) { try { res.end(); } catch { /* gone */ } return; }
      send(res, status, { error: e instanceof HttpError ? e.code : 'INTERNAL', message: e instanceof HttpError ? e.message : 'internal error' });
    }
  });
  server.on('clientError', (_e, socket) => { try { socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); } catch { /* gone */ } });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(o.port ?? 0, host, resolve); });
  port = server.address().port; hosts = allowedHosts(port);
  const display = host === '::1' ? `[::1]:${port}` : `${host}:${port}`;
  return {
    server, port, host, url: `http://${display}`, token: issued.token || null, users: users.map((u) => ({ actorId: u.actorId, role: u.role, tenantId: u.tenantId })),
    async close() { clearInterval(timer); for (const c of clients) { try { c.res.end(); } catch { /* gone */ } } clients.clear(); server.closeAllConnections?.(); await new Promise((r) => server.close(r)); if (gwStore) { try { gwStore.close(); } catch { /* closed */ } } },
  };
}
