// Shared harness for the Control Center tests: real http on an ephemeral loopback port, real gateway on a real FileStore.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { startControlCenter } from '../../packages/control-center/index.mjs';
import { world, tmpDir } from '../gateway/helpers.mjs';
import { FileStore } from '../../packages/policy-gateway/index.mjs';

export const TOK = { viewer: 'viewer-token-0123456789', operator: 'operator-token-0123456789', approver: 'approver-token-0123456789', tenantB: 'tenantb-token-0123456789', self: 'self-token-0123456789' };
export const USERS = [
  { token: TOK.viewer, actorId: 'cc-viewer', role: 'viewer' },
  { token: TOK.operator, actorId: 'cc-operator', role: 'operator' },
  { token: TOK.approver, actorId: 'cc-approver', role: 'approver', gatewayRole: 'manager' },
  { token: TOK.tenantB, actorId: 'cc-b', role: 'approver', tenantId: 'tenant-b' },
  { token: TOK.self, actorId: 'agent-1', role: 'approver', gatewayRole: 'manager' }, // same actor id as the requesting agent: self-approval
];
const made = [];
process.on('exit', () => { for (const d of made) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* best effort */ } } });
export function tmpWorkspace() { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'eba-cc-')); made.push(d); return d; }

/** Raw http request so Host / Origin / Content-Type can be forged (fetch forbids that). */
export function req(cc, method, urlPath, { token, headers = {}, body, host } = {}) {
  return new Promise((resolve, reject) => {
    const h = { ...headers }; if (token) h.Authorization = `Bearer ${token}`;
    if (host) h.Host = host;
    let payload = body; if (body !== undefined && typeof body !== 'string') { payload = JSON.stringify(body); h['Content-Type'] ??= 'application/json'; }
    if (payload !== undefined) h['Content-Length'] = Buffer.byteLength(payload);
    const r = http.request({ host: '127.0.0.1', port: cc.port, method, path: urlPath, headers: h }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c));
      res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); let json = null; try { json = JSON.parse(text); } catch { /* not json */ } resolve({ status: res.statusCode, headers: res.headers, text, json }); });
    });
    r.on('error', reject); if (payload !== undefined) r.write(payload); r.end();
  });
}

/** Gateway world whose FileStore lives in <workspace>/.eba/state, plus a Control Center over it (gateway injected). */
export async function boot(o = {}) {
  const workspace = tmpWorkspace(); const stateDir = path.join(workspace, '.eba', 'state');
  const store = new FileStore({ dir: stateDir, fsync: false });
  const w = world({ store, gw: o.gw });
  const cc = await startControlCenter({ workspace, gateway: w.gw, users: USERS, now: () => w.clock.now(), pollMs: 40, ...(o.cc || {}) });
  const get = (p, who = 'viewer') => req(cc, 'GET', p, { token: TOK[who] });
  const post = (p, body, who = 'approver', extra = {}) => req(cc, 'POST', p, { token: TOK[who], body, ...extra });
  return { w, cc, workspace, stateDir, get, post, close: () => cc.close() };
}
export { tmpDir };
