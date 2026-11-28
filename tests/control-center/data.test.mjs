// Control Center read models: empty-state honesty, seeded demo state, runs (latest wins), trace, pagination, SSE, audit verify, evals, CLI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { startControlCenter, seedDemo } from '../../packages/control-center/index.mjs';
import { COMMANDS } from '../../packages/cli/src/commands/index.mjs';
import { main } from '../../packages/cli/src/index.mjs';
import { boot, req, TOK, USERS, tmpWorkspace } from './helpers.mjs';
import { READ } from '../gateway/helpers.mjs';

const T = 'tenant-a';
const run = (i, o = {}) => ({ runId: `run-${String(i).padStart(4, '0')}`, tenantId: T, workflowId: 'wf.test', definitionVersion: '1', state: 'SUCCEEDED', currentStep: null, steps: [], correlationId: `corr-${i}`, updatedAt: `2026-12-01T03:${String(i % 60).padStart(2, '0')}:00.000Z`, cost: { minor: 10, currency: 'VND' }, usage: { estimated: true, tokensIn: 1, tokensOut: 1 }, ...o });
async function emptyCc(extra = {}) { const ws = tmpWorkspace(); const cc = await startControlCenter({ workspace: ws, users: USERS, ...extra }); return { ws, cc, get: (p, who = 'viewer') => req(cc, 'GET', p, { token: TOK[who] }) }; }

test('empty workspace: every number is null / "no data" or an explicit "not run" label, never a fabricated zero or sample', async () => {
  const { cc, get } = await emptyCc();
  try {
    const o = (await get('/api/overview')).json;
    assert.deepEqual(o.sources, { runs: false, approvals: false, invocations: false, audit: false, budget: false });
    for (const k of ['pendingApprovals', 'runsByState', 'runsTotal', 'invocations', 'blockedActions']) assert.equal(o[k], null, k);
    assert.equal(o.costLedger.runs, null); assert.equal(o.costLedger.gatewayBudgetSpentMinor, null);
    assert.equal(o.simulation, false); assert.equal(o.banner, null); assert.match(o.note, /no run data/);
    assert.ok(o.notTracked.includes('revenue') && o.notTracked.includes('bookings'), 'revenue/bookings are declared untracked, not invented');
    const runs = (await get('/api/runs')).json; assert.deepEqual([runs.items, runs.present, runs.nextCursor], [[], false, null]);
    assert.equal((await get('/api/approvals')).json.present, false);
    const audit = (await get('/api/audit')).json; assert.deepEqual([audit.items.length, audit.present], [0, false]);
    assert.deepEqual((await get('/api/audit/verify')).json.ok, null);
    const ev = (await get('/api/evals')).json; assert.equal(ev.ran, false); assert.match(ev.message, /not run/);
    assert.equal((await get('/api/runs/nope')).status, 404);
    const ui = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'packages', 'control-center', 'web', 'app.js'), 'utf8');
    assert.match(ui, /NO_DATA|không có dữ liệu/); assert.match(ui, /Không có dữ liệu giả lập/);
  } finally { await cc.close(); }
});

test('seeded demo: labelled SIMULATION, real counts computed from the files, runs latest-per-id, trace by correlationId', async () => {
  const ws = tmpWorkspace(); const seed = await seedDemo({ workspace: ws });
  const cc = await startControlCenter({ workspace: ws, users: USERS }); const get = (p, who = 'viewer') => req(cc, 'GET', p, { token: TOK[who] });
  try {
    const o = (await get('/api/overview')).json;
    assert.equal(o.simulation, true); assert.match(o.banner, /SIMULATION/); assert.equal((await get('/api/session')).json.simulation, true);
    assert.equal(o.pendingApprovals, seed.approvals.pending.length); assert.ok(o.pendingApprovals >= 2);
    assert.equal(o.runsTotal, 5); assert.equal(o.runsByState.SUCCEEDED, 2, 'run-d001 appears twice in the file; the latest line wins');
    assert.equal(o.runsByState.RUNNING, 0); assert.equal(o.runsByState.WAITING_APPROVAL, 1);
    assert.deepEqual(o.costLedger.runs.byCurrency, { VND: 4200 + 1800 + 2100 + 900 });
    assert.ok(o.blockedActions.byReason.KILL_SWITCH_ACTIVE >= 1 && o.blockedActions.byReason.UNTRUSTED_INSTRUCTION >= 1);
    assert.ok(o.invocations.total >= 3);
    const runs = (await get('/api/runs?state=FAILED')).json; assert.deepEqual(runs.items.map((r) => [r.runId, r.retries]), [['run-d004', 2]]);
    const d = (await get('/api/runs/run-d001')).json;
    assert.equal(d.run.state, 'SUCCEEDED'); assert.equal(d.run.retries, 1); assert.equal(d.run.traceId, `trace-${seed.correlationId}`); assert.equal(d.run.usage.estimated, true);
    const reserve = d.run.steps.find((s) => s.stepId === 'reserve'); assert.equal(reserve.toolResult.toolId, 'pms.reservation_create'); assert.match(reserve.toolResult.resultDigest, /^[0-9a-f]{64}$/);
    assert.ok(!('result' in reserve.toolResult), 'tool results are shown as digests only');
    assert.ok(d.events.some((e) => e.type === 'step.retry'));
    const t = (await get(`/api/trace/${seed.correlationId}`)).json;
    assert.ok(t.runs.length >= 2 && t.auditCount >= 3); assert.deepEqual(t.timeline.map((x) => x.kind).filter((k, i, a) => a.indexOf(k) === i).sort(), ['audit', 'event', 'run']);
    assert.ok(t.timeline.some((x) => x.kind === 'audit' && /pms\.reservation_create/.test(x.label)), 'lead -> booking tool action is traceable');
    const ks = (await get('/api/killswitch')).json; assert.deepEqual(ks.kill.map((k) => `${k.scope}:${k.id}`), ['agent:loyalty']);
    const ag = (await get('/api/agents')).json.items; const loyalty = ag.find((a) => a.id === 'loyalty'); const booking = ag.find((a) => a.id === 'booking');
    assert.equal(loyalty.paused, true); assert.equal(booking.paused, false); assert.ok(booking.toolAllowlist.includes('pms.reservation_create')); assert.ok(booking.skills.length >= 3 && booking.skills[0].status);
    const ev = (await get('/api/evals')).json; assert.deepEqual([ev.ran, ev.simulated, ev.critical.gate, ev.critical.total], [true, true, 'PASS', 1]);
    assert.equal((await get('/api/audit/verify')).json.ok, true);
  } finally { await cc.close(); }
  await assert.rejects(() => seedDemo({ workspace: (() => { const w = tmpWorkspace(); fs.mkdirSync(path.join(w, '.eba', 'state'), { recursive: true }); fs.writeFileSync(path.join(w, '.eba', 'state', 'precious.jsonl'), '{}\n'); return w; })() }), /refusing/);
});

test('skills registry and connector health come from the repo files; every provider is live_writes_locked and unprobed', async () => {
  const { cc, get } = await emptyCc();
  try {
    const sk = (await get('/api/skills?limit=5')).json; assert.equal(sk.items.length, 5); assert.ok(sk.total > 5 && sk.nextCursor);
    for (const s of sk.items) assert.ok(s.id && s.version && s.status && s.provenance.kind && 'license' in s.provenance && Array.isArray(s.evalSuite));
    const all = []; let c = null; do { const r = (await get(`/api/skills?limit=40${c ? `&cursor=${c}` : ''}`)).json; all.push(...r.items); c = r.nextCursor; } while (c);
    assert.equal(new Set(all.map((s) => s.id)).size, sk.total, 'cursor pagination covers every skill exactly once');
    const co = (await get('/api/connectors')).json.items; assert.ok(co.length >= 5);
    for (const x of co) { assert.equal(x.live_writes_locked, true, x.id); assert.equal(x.health.probed, false); }
    const kamra = co.find((x) => x.id === 'kamra'); assert.equal(kamra.mode, 'recorded'); assert.equal(kamra.evidence, 'E2'); assert.ok(kamra.checklist.length >= 10 && kamra.checklistTally.done >= 1); assert.ok(kamra.requiredScopes.length);
  } finally { await cc.close(); }
});

test('cursor pagination: runs and audit pages are disjoint, ordered, complete; bad cursor is 400; limit is capped', async () => {
  const b = await boot();
  try {
    for (let i = 1; i <= 25; i++) fs.appendFileSync(path.join(b.stateDir, 'runs.jsonl'), JSON.stringify(run(i)) + '\n');
    const ids = []; let cur = null; let pages = 0;
    do { const r = (await b.get(`/api/runs?limit=10${cur ? `&cursor=${cur}` : ''}`)).json; ids.push(...r.items.map((x) => x.runId)); cur = r.nextCursor; pages++; assert.equal(r.total, 25); } while (cur);
    assert.equal(pages, 3); assert.equal(new Set(ids).size, 25); assert.deepEqual(ids, [...ids].sort().reverse(), 'newest first');
    for (let i = 0; i < 60; i++) await b.w.call('agent', 'pms.availability_search', READ);
    const seqs = []; cur = null;
    do { const r = (await b.get(`/api/audit?limit=25${cur ? `&cursor=${cur}` : ''}`)).json; seqs.push(...r.items.map((x) => x.seq)); cur = r.nextCursor; } while (cur);
    assert.equal(seqs.length, b.w.gw.audit.length); assert.deepEqual(seqs, [...seqs].sort((x, y) => y - x)); assert.equal(new Set(seqs).size, seqs.length);
    assert.equal((await b.get('/api/audit?limit=100000')).json.items.length, Math.min(200, b.w.gw.audit.length));
    assert.equal((await b.get('/api/runs?cursor=%00%00')).status, 400); assert.equal((await b.get('/api/runs?cursor=bm90LWEta2V5')).status, 200);
    const filtered = (await b.get('/api/audit?actor=agent-1&decision=ALLOW&resource=pms.availability')).json; assert.equal(filtered.total, 60);
    assert.equal((await b.get('/api/audit?actor=nobody')).json.total, 0);
  } finally { await b.close(); }
});

test('audit verify detects tampering with the stored chain', async () => {
  const b = await boot();
  try {
    await b.w.call('agent', 'pms.availability_search', READ); await b.w.call('agent', 'pms.availability_search', READ);
    assert.deepEqual([(await b.get('/api/audit/verify')).json.ok, (await b.get('/api/audit/verify')).json.entries], [true, 2]);
    const f = path.join(b.stateDir, 'audit.jsonl'); const lines = fs.readFileSync(f, 'utf8').split('\n'); lines[0] = lines[0].replace('"ALLOW"', '"DENY"'); fs.writeFileSync(f, lines.join('\n'));
    const v = (await b.get('/api/audit/verify')).json; assert.deepEqual([v.ok, v.firstInvalid], [false, 1]);
  } finally { await b.close(); }
});

test('SSE: new/changed runs in runs.jsonl are pushed to authenticated clients (tenant filtered)', async () => {
  const b = await boot();
  try {
    assert.equal((await req(b.cc, 'GET', '/api/stream')).status, 401);
    const events = []; let raw = '';
    const r = http.get({ host: '127.0.0.1', port: b.cc.port, path: '/api/stream', headers: { Authorization: `Bearer ${TOK.viewer}` } });
    const got = new Promise((resolve, reject) => { r.on('response', (res) => { assert.match(res.headers['content-type'], /text\/event-stream/); res.setEncoding('utf8'); res.on('data', (d) => { raw += d; if (/event: run/.test(raw)) resolve(); }); }); r.on('error', reject); setTimeout(() => reject(new Error('no SSE run event: ' + raw)), 5000).unref(); });
    await new Promise((res) => setTimeout(res, 120));
    fs.appendFileSync(path.join(b.stateDir, 'runs.jsonl'), JSON.stringify(run(7, { state: 'RUNNING', currentStep: 'a' })) + '\n');
    await got; r.destroy();
    assert.match(raw, /event: hello/); const m = /event: run\ndata: (.*)\n/.exec(raw); events.push(JSON.parse(m[1])); assert.deepEqual([events[0].runId, events[0].state], ['run-0007', 'RUNNING']);
  } finally { await b.close(); }
});

test('eval dashboard reads .eba/state/eval-results.json; a failing critical case fails the gate', async () => {
  const { ws, cc, get } = await emptyCc();
  try {
    fs.mkdirSync(path.join(ws, '.eba', 'state'), { recursive: true });
    fs.writeFileSync(path.join(ws, '.eba', 'state', 'eval-results.json'), JSON.stringify({ pack: 'hospitality', fixture: 'v1', results: [{ id: 'T01', critical: true, passed: true }, { id: 'T02', critical: true, passed: false }, { id: 'T20', critical: false, passed: true }], gate: { passed: false } }));
    const ev = (await get('/api/evals')).json; assert.deepEqual([ev.ran, ev.critical.passed, ev.critical.total, ev.critical.gate, ev.passed, ev.total], [true, 1, 2, 'FAIL', 2, 3]);
    fs.writeFileSync(path.join(ws, '.eba', 'state', 'eval-results.json'), '{broken'); assert.equal((await get('/api/evals')).json.ran, false);
  } finally { await cc.close(); }
});

test('CLI: `eba control-center` is registered, starts on loopback, prints the token once, stops on abort; bad --port is a validation error', async () => {
  const cmd = COMMANDS.find((c) => c.name === 'control-center'); assert.ok(cmd); assert.match(cmd.usage, /--workspace/); assert.match(cmd.usage, /--port/);
  const ws = tmpWorkspace(); const lines = []; const ac = new AbortController();
  const out = { line: (s) => lines.push(s), warn() {}, table() {}, result() {}, json: false };
  const p = cmd.run({ opts: { workspace: ws, port: '0' }, args: [], out, ws, signal: ac.signal });
  await new Promise((r) => setTimeout(r, 300));
  const url = /listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(lines.join('\n'))?.[1]; assert.ok(url, lines.join('\n'));
  const token = /access token \(shown once\): (\S+)/.exec(lines.join('\n'))?.[1]; assert.ok(token);
  const res = await fetch(`${url}/api/session`, { headers: { Authorization: `Bearer ${token}` } }); assert.equal(res.status, 200);
  ac.abort(); const result = await p; assert.equal(result.exitCode, 0);
  await assert.rejects(() => fetch(`${url}/api/session`), 'server is stopped');
  const errs = []; const code = await main(['control-center', '--port', 'abc'], { stdout: { write() {} }, stderr: { write: (s) => errs.push(s) } });
  assert.equal(code, 1); assert.match(errs.join(''), /invalid --port/);
});
