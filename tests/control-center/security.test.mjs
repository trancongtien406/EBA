// Control Center security: auth, loopback-only, Host/Origin/Content-Type checks, RBAC, XSS inertness, no secrets, CSP.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startControlCenter, hashToken } from '../../packages/control-center/index.mjs';
import { boot, req, TOK, tmpWorkspace } from './helpers.mjs';
import { PUBLISH } from '../gateway/helpers.mjs';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'packages', 'control-center', 'web');

test('API requires a bearer token; static shell does not and carries a strict CSP', async () => {
  const b = await boot();
  try {
    for (const p of ['/api/overview', '/api/runs', '/api/approvals', '/api/audit', '/api/session']) {
      assert.equal((await req(b.cc, 'GET', p)).status, 401, p);
      assert.equal((await req(b.cc, 'GET', p, { token: 'wrong-token-0123456789' })).status, 401, p);
    }
    assert.equal((await req(b.cc, 'GET', '/api/session', { headers: { Authorization: 'Basic abc' } })).status, 401);
    const s = await b.get('/api/session'); assert.equal(s.status, 200); assert.equal(s.json.role, 'viewer');
    const page = await req(b.cc, 'GET', '/overview'); assert.equal(page.status, 200); assert.match(page.text, /EBA Control Center/);
    const csp = page.headers['content-security-policy'];
    assert.match(csp, /default-src 'none'/); assert.match(csp, /script-src 'self'/); assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|https?:/);
    assert.equal(page.headers['x-content-type-options'], 'nosniff');
    assert.equal((await b.get('/api/overview')).headers['content-security-policy'], csp, 'API responses carry it too');
    assert.equal(page.text.match(/<script[^>]*>/g).length, 1); assert.match(page.text, /<script type="module" src="\/static\/app\.js">/, 'no inline script');
  } finally { await b.close(); }
});

test('loopback only: refuses non-loopback bind, listens on 127.0.0.1, random token printed once (never stored)', async () => {
  const ws = tmpWorkspace();
  for (const host of ['0.0.0.0', '::', '192.168.1.10', 'example.com', '::ffff:0.0.0.0']) await assert.rejects(() => startControlCenter({ workspace: ws, host }), /loopback/i, `host "${host}"`);
  const cc = await startControlCenter({ workspace: ws, port: 0, env: {} });
  try {
    assert.equal(cc.server.address().address, '127.0.0.1');
    assert.match(cc.token, /^[A-Za-z0-9_-]{24,}$/);
    assert.equal((await req(cc, 'GET', '/api/session', { token: cc.token })).json.role, 'approver');
    assert.ok(!fs.existsSync(path.join(ws, '.eba', 'control-center.json')), 'token is not written to disk');
  } finally { await cc.close(); }
  const env = await startControlCenter({ workspace: ws, env: { EBA_CC_TOKEN: 'env-token-0123456789abc' } });
  try { assert.equal((await req(env, 'GET', '/api/session', { token: 'env-token-0123456789abc' })).status, 200); } finally { await env.close(); }
  await assert.rejects(() => startControlCenter({ workspace: ws, token: 'short' }), /at least 16/);
});

test('DNS rebinding: unknown Host header is refused on every route', async () => {
  const b = await boot();
  try {
    for (const host of ['evil.example.com', `evil.example.com:${b.cc.port}`, `127.0.0.1.evil.com:${b.cc.port}`, '127.0.0.1:1']) {
      assert.equal((await req(b.cc, 'GET', '/overview', { host })).status, 403, host);
      assert.equal((await req(b.cc, 'GET', '/api/session', { token: TOK.viewer, host })).status, 403, host);
    }
    assert.equal((await req(b.cc, 'GET', '/api/session', { token: TOK.viewer, host: `localhost:${b.cc.port}` })).status, 200);
  } finally { await b.close(); }
});

test('CSRF: state changes need the token header, application/json and a same-origin Origin', async () => {
  const b = await boot();
  try {
    const call = await b.w.call('agent', 'social.post_publish', PUBLISH(1)); const id = call.approval.id;
    const body = { expectedActionHash: call.approval.actionHash };
    const url = `/api/approvals/${id}/approve`;
    assert.equal((await req(b.cc, 'POST', url, { body })).status, 401, 'no token');
    assert.equal((await req(b.cc, 'POST', url, { token: TOK.approver, body: JSON.stringify(body), headers: { 'Content-Type': 'text/plain' } })).status, 415, 'simple-request content type');
    assert.equal((await req(b.cc, 'POST', url, { token: TOK.approver, body: JSON.stringify(body), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } })).status, 415);
    assert.equal((await req(b.cc, 'POST', url, { token: TOK.approver, body, headers: { Origin: 'http://evil.example.com' } })).status, 403, 'cross origin');
    assert.equal((await req(b.cc, 'POST', url, { token: TOK.approver, body, headers: { Origin: 'null' } })).status, 403);
    assert.equal((await req(b.cc, 'POST', url, { token: TOK.approver, body, headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
    assert.equal((await req(b.cc, 'POST', url, { token: TOK.approver, body: '{not json', headers: { 'Content-Type': 'application/json' } })).status, 400);
    assert.equal(b.w.gw.getApproval(id).state, 'pending', 'nothing above changed state');
    const ok = await req(b.cc, 'POST', url, { token: TOK.approver, body, headers: { Origin: `http://127.0.0.1:${b.cc.port}` } });
    assert.equal(ok.status, 200); assert.equal(b.w.gw.getApproval(id).state, 'approved');
  } finally { await b.close(); }
});

test('RBAC is server-side: viewer cannot approve or switch, operator cannot approve or clear', async () => {
  const b = await boot();
  try {
    const call = await b.w.call('agent', 'social.post_publish', PUBLISH(1)); const id = call.approval.id; const hash = call.approval.actionHash;
    for (const who of ['viewer', 'operator']) {
      const r = await b.post(`/api/approvals/${id}/approve`, { expectedActionHash: hash }, who); assert.equal(r.status, 403, who);
      assert.equal((await b.post(`/api/approvals/${id}/reject`, { expectedActionHash: hash }, who)).status, 403, who);
    }
    assert.equal(b.w.gw.getApproval(id).state, 'pending');
    const kill = { scope: 'tool', id: 'pms.availability_search', on: true, confirm: 'tool:pms.availability_search' };
    assert.equal((await b.post('/api/killswitch', kill, 'viewer')).status, 403);
    assert.equal((await b.post('/api/agents/booking/pause', { confirm: 'agent:booking' }, 'viewer')).status, 403);
    assert.equal((await b.post('/api/killswitch', kill, 'operator')).status, 200, 'operator can switch ON');
    assert.equal((await b.post('/api/killswitch', { ...kill, on: false }, 'operator')).status, 403, 'operator cannot switch OFF');
    assert.equal((await b.post('/api/killswitch', { ...kill, on: false }, 'approver')).status, 200);
    assert.equal((await b.post('/api/killswitch', { scope: 'agent', id: 'x', on: true, confirm: 'agent:x' }, 'tenantB')).status, 403, 'tenant-scoped users cannot flip global switches');
  } finally { await b.close(); }
});

test('XSS payloads in audit/approval data are inert: JSON is \\u-escaped, CSP forbids inline script, UI never uses HTML insertion', async () => {
  const b = await boot();
  try {
    const evil = '<script>alert(1)</script><img src=x onerror=alert(2)>"&';
    const call = await b.w.call('agent', 'social.post_publish', PUBLISH(1, { caption: evil }));
    assert.equal(call.decision, 'REQUIRE_APPROVAL');
    for (const p of ['/api/audit', '/api/approvals', `/api/approvals/${call.approval.id}`, '/api/overview']) {
      const r = await b.get(p);
      assert.equal(r.status, 200, p);
      assert.doesNotMatch(r.text, /<script|<img|onerror=alert\(2\)>/i, `${p} raw body has no markup`);
      assert.match(r.headers['content-type'], /^application\/json/); assert.equal(r.headers['x-content-type-options'], 'nosniff');
    }
    const a = (await b.get(`/api/approvals/${call.approval.id}`)).json;
    assert.equal(a.payloadRedacted.caption, evil, 'data is preserved exactly (escaped on the wire, rendered with textContent)');
    assert.match((await b.get('/api/audit')).text, /\\u003cscript\\u003e/);
    const js = fs.readFileSync(path.join(WEB, 'app.js'), 'utf8') + fs.readFileSync(path.join(WEB, 'state.mjs'), 'utf8'); const html = fs.readFileSync(path.join(WEB, 'index.html'), 'utf8');
    assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function|createContextualFragment/);
    assert.doesNotMatch(js + html, /https?:\/\/|<link[^>]+href="https?/, 'no external requests');
    assert.doesNotMatch(html, /\son\w+=|style=/i);
    assert.match((await req(b.cc, 'GET', '/static/app.js')).headers['content-type'], /javascript/);
  } finally { await b.close(); }
});

test('no secrets in responses: tokens, secret-keyed fields and token-shaped strings are redacted on read', async () => {
  const b = await boot();
  try {
    await b.w.call('agent', 'social.post_publish', PUBLISH(1, { caption: 'contact a.b@example.com key FAKE-SECRET-abc123 Bearer abc.def.ghi' }));
    fs.appendFileSync(path.join(b.stateDir, 'runs.jsonl'), JSON.stringify({ runId: 'run-s1', tenantId: 'tenant-a', workflowId: 'wf', definitionVersion: '1', state: 'FAILED', currentStep: 's', steps: [{ stepId: 's', status: 'FAILED', attempt: 1, errorCode: 'FAKE-SECRET-leak-9 password=hunter2', resultRef: 'eba_tok_tenant-a_agent-1_1' }], correlationId: 'corr-s', updatedAt: '2026-12-01T03:00:00.000Z', cost: { minor: 1, currency: 'VND' }, usage: { estimated: true, tokensIn: 5, tokensOut: 6 }, apiKey: 'sk-live-should-never-show' }) + '\n');
    fs.appendFileSync(path.join(b.stateDir, 'events.jsonl'), JSON.stringify({ runId: 'run-s1', ts: '2026-12-01T03:00:01.000Z', type: 'x', data: { authorization: 'Bearer zzz', note: 'FAKE-SECRET-ev-1' } }) + '\n');
    const paths = ['/api/overview', '/api/runs', '/api/runs/run-s1', '/api/trace/corr-s', '/api/approvals', '/api/audit', '/api/agents', '/api/skills', '/api/connectors', '/api/killswitch', '/api/evals', '/api/audit/verify', '/api/session'];
    const bodies = []; for (const p of paths) { const r = await b.get(p); assert.ok([200, 404].includes(r.status), `${p} ${r.status}`); bodies.push(r.text); }
    const all = bodies.join('\n');
    for (const needle of ['FAKE-SECRET', 'hunter2', 'sk-live', 'eba_tok_', 'Bearer abc', 'Bearer zzz', 'a.b@example.com', ...Object.values(TOK)]) assert.ok(!all.includes(needle), `leaked: ${needle}`);
    const d = (await b.get('/api/runs/run-s1')).json; assert.equal(d.run.usage.tokensIn, 5, 'usage counters are not mistaken for secrets');
  } finally { await b.close(); }
});

test('config file users carry tokenSha256 only; plain tokens in the file are refused', async () => {
  const ws = tmpWorkspace(); fs.mkdirSync(path.join(ws, '.eba'));
  const cfg = path.join(ws, '.eba', 'control-center.json');
  fs.writeFileSync(cfg, JSON.stringify({ bootstrap: false, users: [{ actorId: 'ops-1', role: 'viewer', tenantId: 'tenant-a', tokenSha256: hashToken('config-token-0123456789') }] }));
  const cc = await startControlCenter({ workspace: ws });
  try {
    assert.equal(cc.token, null);
    const s = await req(cc, 'GET', '/api/session', { token: 'config-token-0123456789' }); assert.deepEqual([s.status, s.json.role, s.json.tenantId], [200, 'viewer', 'tenant-a']);
    assert.equal((await req(cc, 'GET', '/api/session', { token: 'nope-nope-nope-nope-nope' })).status, 401);
  } finally { await cc.close(); }
  fs.writeFileSync(cfg, JSON.stringify({ users: [{ actorId: 'x', role: 'viewer', token: 'plain-plain-plain-plain' }] }));
  await assert.rejects(() => startControlCenter({ workspace: ws }), /tokenSha256/);
  fs.writeFileSync(cfg, JSON.stringify({ users: [{ actorId: 'x', role: 'god', tokenSha256: hashToken('x'.repeat(20)) }] }));
  await assert.rejects(() => startControlCenter({ workspace: ws }), /role/);
});
