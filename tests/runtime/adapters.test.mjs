// M06: RuntimeAdapter contract (MockAdapter, CommandAdapter with a fake local binary), ToolBroker allowlist, limits, usage, model policy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { MockAdapter, CommandAdapter, ToolBroker, runWithLimits, ModelPolicy, validateRunRequest, RuntimeAdapter, RUN_EVENT_TYPES, inlineSkill, loadSkillBundle, buildPrompt, createAgentRunner, estimateTokens } from '../../packages/runtime/index.mjs';
import { ROOT } from '../../packages/runtime/src/world.mjs';
import { world, tmpDir, BOOK1 } from './helpers.mjs';

const READ = { arrivalDate: '2026-12-10', departureDate: '2026-12-11' };
const req = (o = {}) => ({ tenantId: 'tenant-a', agentId: 'reception', workflowId: 'wf', runId: 'run-1', correlationId: 'corr-1', modelPolicy: null, skillBundle: [], messages: [{ role: 'user', content: 'Còn phòng không?' }], toolAllowlist: ['pms.availability_search'], maxIterations: 4, maxCost: 100, deadline: null, ...o });
const broker = (w, o = {}) => new ToolBroker({ gateway: w.gateway, token: w.tokenFor('tenant-a', 'reception', { toolAllowlist: o.tokenAllow }), allowlist: o.allow ?? ['pms.availability_search'], tenantId: 'tenant-a', correlationId: 'corr-1', runId: 'run-1', maxCalls: o.maxCalls, isWrite: (t) => w.runtime.isWrite(t) });

test('interface: validateRunRequest, abstract base, event type list', async () => {
  assert.deepEqual(validateRunRequest(req()), []); assert.ok(validateRunRequest({}).length >= 5); assert.ok(validateRunRequest(req({ toolAllowlist: undefined })).some((e) => /toolAllowlist/.test(e)));
  assert.deepEqual(RUN_EVENT_TYPES, ['started', 'textDelta', 'toolRequested', 'toolResult', 'usage', 'checkpoint', 'completed', 'failed']);
  const a = new RuntimeAdapter(); await assert.rejects(a.cancel('x'), /not implemented/); assert.equal((await a.health()).ok, false);
});

test('MockAdapter passes the contract: events in order, tool call goes through the gateway, usage correlation', async () => {
  const w = world(); const a = new MockAdapter({ script: [{ say: 'Để mình kiểm tra.' }, { tool: { toolId: 'pms.availability_search', input: READ } }, { usage: { tokensIn: 120, tokensOut: 30, costMinor: 5, estimated: false } }, { final: 'Còn phòng.' }] });
  const r = await runWithLimits(a, req(), broker(w), { clock: w.clock });
  assert.equal(r.ok, true); assert.deepEqual(r.events.map((e) => e.type), ['started', 'textDelta', 'toolRequested', 'toolResult', 'usage', 'completed']);
  assert.equal(r.events[3].reasonCode, 'POLICY_ALLOW'); assert.equal(r.text, 'Để mình kiểm tra.');
  assert.deepEqual(r.usage, { estimated: false, tokensIn: 120, tokensOut: 30, costMinor: 5 }, 'adapter-reported real usage is kept and not marked estimated');
  const aud = w.gateway.audit.entries().find((e) => e.toolId === 'pms.availability_search'); assert.equal(aud.correlationId, 'corr-1', 'usage/tool audit correlate by correlationId');
  assert.equal(await a.health().then((h) => h.ok), true); assert.ok(a.capabilities().toolCalls);
});

test('usage is marked estimated when the adapter reports none (or only estimated numbers)', async () => {
  const w = world();
  const none = await runWithLimits(new MockAdapter({ script: [{ say: 'xin chào bạn' }, { final: 'xin chào bạn' }] }), req(), broker(w), { clock: w.clock });
  assert.equal(none.usage.estimated, true); assert.equal(none.usage.tokensIn, estimateTokens('Còn phòng không?')); assert.ok(none.usage.tokensOut > 0);
  const est = await runWithLimits(new MockAdapter({ script: [{ usage: { tokensIn: 1, tokensOut: 1 } }] }), req(), broker(w), { clock: w.clock });
  assert.equal(est.usage.estimated, true);
});

test('tool request OUTSIDE the allowlist is denied by the broker, never reaches the gateway or the provider', async () => {
  const w = world(); const before = w.gateway.audit.length;
  const a = new MockAdapter({ script: [{ tool: { toolId: 'pms.reservation_create', input: { requestId: 'r-0001', quoteId: 'Q', availabilityToken: 'x', roomType: 'STD', arrivalDate: '2026-12-10', departureDate: '2026-12-11', adults: 2, guestContactRef: 'G', expectedTotalMinor: 1 } } }, { tool: { toolId: 'shell.exec', input: { cmd: 'cat /etc/passwd' } } }, { tool: { toolId: 'db.query', input: { sql: 'select * from guests' } } }, { tool: { toolId: 'secrets.get', input: {} } }, { final: 'ok' }] });
  const b = broker(w); const r = await runWithLimits(a, req({ maxIterations: 10 }), b, { clock: w.clock });
  const results = r.events.filter((e) => e.type === 'toolResult'); assert.equal(results.length, 4);
  assert.ok(results.every((e) => e.ok === false && e.decision === 'DENY' && e.reasonCode === 'TOOL_NOT_ALLOWED'));
  assert.equal(w.gateway.audit.length, before, 'denied before the gateway: nothing executed, nothing charged');
  assert.equal(w.hub.pms.calls.length, 0); assert.equal(b.denied, 4); assert.equal(b.sideEffects, 0);
  assert.deepEqual(b.catalog(), ['pms.availability_search']);
});

test('defense in depth: even if the broker allowlist is widened, the run token allowlist makes the gateway deny (and audit) it', async () => {
  const w = world(); const b = broker(w, { allow: ['pms.availability_search', 'pms.quote_get'], tokenAllow: ['pms.availability_search'] });
  const ok = await b.request({ toolId: 'pms.availability_search', input: READ }); assert.equal(ok.ok, true);
  const no = await b.request({ toolId: 'pms.quote_get', input: { roomType: 'STD', arrivalDate: '2026-12-10', departureDate: '2026-12-11', adults: 2 } });
  assert.equal(no.reasonCode, 'TOOL_NOT_ALLOWED'); assert.equal(no.detail, 'not_in_actor_allowlist'); assert.ok(w.gateway.audit.entries().some((e) => e.toolId === 'pms.quote_get' && e.reasonCode === 'TOOL_NOT_ALLOWED'));
});

test('the broker never exposes the bearer token', async () => {
  const w = world(); const token = w.tokenFor('tenant-a', 'reception'); const b = new ToolBroker({ gateway: w.gateway, token, allowlist: [], tenantId: 'tenant-a', correlationId: 'c' });
  assert.ok(!JSON.stringify(b).includes(token)); assert.ok(!Object.values(b).some((v) => v === token)); assert.ok(!Object.getOwnPropertyNames(b).some((k) => b[k] === token));
});

test('timeout: a HUNG adapter is released by timeoutMs, cancel() is called, run fails with TIMEOUT', async () => {
  const w = world(); const a = new MockAdapter({ script: [{ say: 'start' }, { hang: true }, { final: 'never' }] });
  const t0 = Date.now(); const r = await runWithLimits(a, req({ timeoutMs: 40 }), broker(w), { clock: w.clock });
  assert.equal(r.ok, false); assert.equal(r.failure.code, 'TIMEOUT'); assert.ok(Date.now() - t0 < 2000); assert.ok(a.cancelled.has('run-1'));
  assert.equal(r.events.at(-1).type, 'failed');
});

test('abort: an external AbortSignal cancels the run promptly (CANCELLED)', async () => {
  const w = world(); const a = new MockAdapter({ script: [{ hang: true }] }); const ac = new AbortController();
  const p = runWithLimits(a, req(), broker(w), { clock: w.clock, signal: ac.signal }); setTimeout(() => ac.abort('user'), 20);
  const r = await p; assert.equal(r.failure.code, 'CANCELLED'); assert.ok(a.cancelled.has('run-1'));
  const pre = new AbortController(); pre.abort(); assert.equal((await runWithLimits(new MockAdapter({ script: [{ hang: true }] }), req(), broker(w), { clock: w.clock, signal: pre.signal })).failure.code, 'CANCELLED');
});

test('limits: maxIterations, maxCost and deadline are enforced', async () => {
  const w = world(); const t = { tool: { toolId: 'pms.availability_search', input: READ } };
  const it = await runWithLimits(new MockAdapter({ script: [t, t, t, { final: 'x' }] }), req({ maxIterations: 2 }), broker(w), { clock: w.clock });
  assert.equal(it.failure.code, 'MAX_ITERATIONS'); assert.equal(w.hub.pms.calls.length, 2, 'the third request never executed');
  const w2 = world(); const brk = broker(w2, { maxCalls: 1 }); await brk.request({ toolId: 'pms.availability_search', input: READ });
  assert.equal((await brk.request({ toolId: 'pms.availability_search', input: READ })).detail, 'max_iterations', 'broker enforces independently of the event stream');
  const cost = await runWithLimits(new MockAdapter({ script: [{ usage: { costMinor: 60, estimated: false } }, { usage: { costMinor: 60, estimated: false } }, { final: 'x' }] }), req({ maxCost: 100 }), broker(w), { clock: w.clock });
  assert.equal(cost.failure.code, 'MAX_COST'); assert.equal(cost.usage.costMinor, 120);
  const dl = await runWithLimits(new MockAdapter({ script: [{ say: 'a' }, { say: 'b' }] }), req({ deadline: w.clock.now() - 1 }), broker(w), { clock: w.clock });
  assert.equal(dl.failure.code, 'DEADLINE_EXCEEDED');
  assert.throws(() => { throw new Error(validateRunRequest(req({ maxIterations: -1 })).join()); }, /maxIterations/);
  await assert.rejects(runWithLimits(new MockAdapter(), { ...req(), maxCost: undefined }, broker(w), { clock: w.clock }), /invalid RunRequest/);
});

// ---- CommandAdapter with a fake local script (NO real codex/claude is ever invoked) --------------------------------------------
function fakeAgent(dir, body) { const f = path.join(dir, 'fake-agent.mjs'); fs.writeFileSync(f, `import readline from 'node:readline';\nconst rl = readline.createInterface({ input: process.stdin });\nconst lines = rl[Symbol.asyncIterator]();\nconst send = (o) => process.stdout.write(JSON.stringify(o) + '\\n');\n${body}\n`); return f; }
const cmd = (file, o = {}) => new CommandAdapter({ command: process.execPath, args: [file], allowedCommands: [process.execPath], ...o });

test('CommandAdapter: only allow-listed executables, no shell', () => {
  assert.throws(() => new CommandAdapter({ command: '/bin/sh', args: ['-c', 'echo hi'] }), /not in allowedCommands/);
  assert.doesNotThrow(() => new CommandAdapter({ command: 'claude', args: ['-p'] })); assert.doesNotThrow(() => new CommandAdapter({ command: '/usr/local/bin/codex', args: ['exec'] }));
});

test('CommandAdapter: prompt is built from the PINNED skill bundle + allowlist; JSONL protocol with a tool call through the broker', async () => {
  const w = world(); const dir = tmpDir('cmd');
  const f = fakeAgent(dir, `const first = JSON.parse((await lines.next()).value); // the prompt arrives as one JSONL line
send({ type: 'text', text: first.type === 'prompt' && first.text.startsWith('You are an EBA') ? 'got-prompt ' : 'bad-prompt ' });
send({ type: 'tool_request', id: '1', toolId: 'pms.availability_search', input: ${JSON.stringify(READ)} });
const res = JSON.parse((await lines.next()).value); send({ type: 'text', text: 'tool-ok=' + res.ok });
send({ type: 'tool_request', id: '2', toolId: 'pms.reservation_create', input: {} });
const denied = JSON.parse((await lines.next()).value); send({ type: 'usage', tokensIn: 11, tokensOut: 7, costMinor: 0, estimated: false });
send({ type: 'final', text: 'denied=' + denied.reasonCode });`);
  const bundle = [inlineSkill('hospitality.availability-check', '0.1.0', '## When to use\nKiểm tra phòng trống qua PMS.')];
  const p = buildPrompt(req({ skillBundle: bundle })); assert.match(p, /SKILL hospitality\.availability-check@0\.1\.0 \(digest sha256:/); assert.match(p, /- pms\.availability_search/); assert.match(p, /Kiểm tra phòng trống/);
  const r = await runWithLimits(cmd(f, { promptVia: 'jsonl' }), req({ skillBundle: bundle, timeoutMs: 15000 }), broker(w), { clock: w.clock });
  assert.equal(r.ok, true, JSON.stringify(r.failure)); assert.match(r.text, /got-prompt tool-ok=true/);
  assert.equal(r.events.find((e) => e.type === 'completed').text, 'denied=TOOL_NOT_ALLOWED');
  assert.deepEqual(r.usage, { estimated: false, tokensIn: 11, tokensOut: 7, costMinor: 0 });
  assert.equal(w.hub.pms.calls.length, 1, 'only the allowed read reached the provider');
  assert.equal(r.events.find((e) => e.type === 'started').skills[0], 'hospitality.availability-check@0.1.0');
});

test('CommandAdapter: plain text mode, non-zero exit, and stderr is redacted', async () => {
  const w = world(); const dir = tmpDir('cmd2');
  const ok = await runWithLimits(cmd(fakeAgent(dir, "console.log('Xin chào, đây là câu trả lời thuần văn bản.'); process.exit(0);")), req({ timeoutMs: 15000, toolAllowlist: [] }), broker(w), { clock: w.clock });
  assert.equal(ok.ok, true); assert.match(ok.text, /câu trả lời thuần văn bản/); assert.equal(ok.usage.estimated, true);
  const bad = await runWithLimits(cmd(fakeAgent(dir, "console.error('fatal: api_key=sk-ABCDEFGHIJKLMNOPQRSTUVWXYZ'); process.exit(3);")), req({ timeoutMs: 15000, toolAllowlist: [] }), broker(w), { clock: w.clock });
  assert.equal(bad.failure.code, 'COMMAND_FAILED'); assert.ok(!bad.failure.message.includes('sk-ABCDEFGHIJKLMNOP')); assert.match(bad.failure.message, /exit 3/);
  const spawnFail = await runWithLimits(new CommandAdapter({ command: '/nonexistent/codex', allowedCommands: ['codex'] }), req({ timeoutMs: 5000, toolAllowlist: [] }), broker(w), { clock: w.clock });
  assert.equal(spawnFail.failure.code, 'SPAWN_FAILED');
});

test('CommandAdapter: child gets a scrubbed environment (no inherited secrets) and a private cwd', async () => {
  const w = world(); const dir = tmpDir('cmd3'); process.env.EBA_TEST_FAKE_SECRET = 'should-not-leak'; process.env.EBA_TEST_ALLOWED = 'visible';
  try {
    const f = fakeAgent(dir, "console.log(JSON.stringify({ keys: Object.keys(process.env).sort(), cwd: process.cwd() })); process.exit(0);");
    const r = await runWithLimits(cmd(f, { inheritEnv: ['EBA_TEST_ALLOWED'] }), req({ timeoutMs: 15000, toolAllowlist: [] }), broker(w), { clock: w.clock });
    assert.equal(r.ok, true); const seen = JSON.parse(r.text.trim().split('\n')[0]);
    assert.ok(!seen.keys.includes('EBA_TEST_FAKE_SECRET')); assert.ok(seen.keys.includes('EBA_TEST_ALLOWED')); assert.ok(!seen.keys.includes('HOME'));
    assert.ok(seen.cwd.includes('eba-cmd-'), 'runs in a private temp dir');
    assert.equal(fs.existsSync(seen.cwd), false, 'temp dir is removed afterwards');
  } finally { delete process.env.EBA_TEST_FAKE_SECRET; delete process.env.EBA_TEST_ALLOWED; }
});

test('CommandAdapter: timeout and abort kill the child process', async () => {
  const w = world(); const dir = tmpDir('cmd4'); const f = fakeAgent(dir, "send({ type: 'text', text: 'pid=' + process.pid + '\\n' }); setInterval(() => {}, 1000);");
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const a = cmd(f, { killGraceMs: 50 }); const r = await runWithLimits(a, req({ timeoutMs: 400, toolAllowlist: [] }), broker(w), { clock: w.clock });
  assert.equal(r.failure.code, 'TIMEOUT'); const pid = Number(/pid=(\d+)/.exec(r.text)[1]); await new Promise((res) => setTimeout(res, 300)); assert.equal(alive(pid), false, 'child killed after timeout');
  const ac = new AbortController(); const a2 = cmd(f, { killGraceMs: 50 }); const p = runWithLimits(a2, req({ runId: 'run-2', toolAllowlist: [] }), broker(w), { clock: w.clock, signal: ac.signal });
  setTimeout(() => ac.abort('stop'), 400); const r2 = await p; assert.equal(r2.failure.code, 'CANCELLED'); const pid2 = Number(/pid=(\d+)/.exec(r2.text)[1]); await new Promise((res) => setTimeout(res, 300)); assert.equal(alive(pid2), false, 'child killed after abort');
});

test('CommandAdapter: oversized output is cut off', async () => {
  const w = world(); const dir = tmpDir('cmd5'); const f = fakeAgent(dir, "for (let i = 0; i < 200; i++) console.log('x'.repeat(1000)); setInterval(() => {}, 1000);");
  const r = await runWithLimits(cmd(f, { maxOutputBytes: 20000, killGraceMs: 50 }), req({ timeoutMs: 15000, toolAllowlist: [] }), broker(w), { clock: w.clock });
  assert.equal(r.failure.code, 'OUTPUT_TOO_LARGE');
});

test('skill bundle pins id/version/digest from the generated registry; unknown skill fails loudly', () => {
  const b = loadSkillBundle(ROOT, ['hospitality.availability-check']); assert.equal(b[0].id, 'hospitality.availability-check'); assert.match(b[0].digest, /^sha256:/); assert.ok(b[0].text.includes('## When to use'));
  assert.throws(() => loadSkillBundle(ROOT, ['nope.nothing']), /not in registry/);
});

test('model policy: model by intent/risk; fallback only before side effects or with a checkpoint', () => {
  const p = new ModelPolicy();
  assert.equal(p.select({ intent: 'cancel', risk: 'R3' }).tier, 'strong'); assert.equal(p.select({ intent: 'faq', risk: 'R1' }).tier, 'fast'); assert.equal(p.select({ intent: 'booking', risk: 'R2' }).tier, 'balanced');
  assert.equal(p.fallback({ current: 'model:strong', state: { sideEffects: 0, checkpoint: null } }).model, 'model:balanced');
  const blocked = p.fallback({ current: 'model:strong', state: { sideEffects: 1, checkpoint: null } }); assert.equal(blocked.allowed, false); assert.match(blocked.reason, /reconcile/);
  assert.equal(p.fallback({ current: 'model:strong', state: { sideEffects: 1, checkpoint: { step: 3 } } }).allowed, true);
  assert.equal(p.fallback({ current: 'model:fast', state: { sideEffects: 0 } }).model, 'model:balanced');
  assert.equal(p.fallback({ current: 'model:fast', tried: ['model:fast', 'model:balanced', 'model:strong'], state: { sideEffects: 0 } }).allowed, false);
});

// ---- adapter inside the durable engine ---------------------------------------------------------------------------------------------
const agentSpec = { id: 'test.agent-flow', version: '0.0.1', steps: [{ id: 'agent-step', actor: 'reception', capability: 'meta.eba-router', approval: 'none' }, { id: 'after', actor: 'reception', approval: 'none' }], retry: { backoff: { base_seconds: 1, max_seconds: 4 }, by_error_class: { TRANSIENT: { action: 'retry', max_attempts: 2 } } } };
function agentWorld(adapter, extra = {}) {
  const w = world({ runtimeOptions: { agentRunner: createAgentRunner({ adapter, modelPolicy: new ModelPolicy(), ...extra }), costs: {} } });
  w.runtime.registerWorkflow({ spec: agentSpec, bindings: { 'agent-step': { agent: { intent: 'faq', risk: 'R1', toolAllowlist: ['pms.availability_search', 'crm.contact_upsert'], messages: () => [{ role: 'user', content: 'Còn phòng 10/12?' }] } } } });
  return w;
}
test('engine agent step: adapter output becomes a step result; usage is aggregated and marked estimated; denied tool does not fail the run', async () => {
  const a = new MockAdapter({ script: [{ tool: { toolId: 'pms.availability_search', input: READ } }, { tool: { toolId: 'pms.reservation_create', input: {} } }, { final: 'Còn 3 phòng' }] });
  const w = agentWorld(a); const { runId } = w.runtime.startRun({ workflowId: 'test.agent-flow', tenantId: 'tenant-a', idempotencyKey: 'a1' }); await w.runtime.runUntilIdle();
  const r = w.runtime.state.latestRun(runId); assert.equal(r.state, 'SUCCEEDED'); assert.equal(r.usage.estimated, true); assert.ok(r.usage.tokensIn > 0 && r.usage.tokensOut > 0);
  assert.equal(w.runtime.state.result(r.steps[0].resultRef).toolCalls, 2); assert.equal(w.hub.pms.calls.length, 1);
});
test('engine agent step: model error BEFORE side effects falls back to the next model; after a write without checkpoint it does NOT retry (NEEDS_RECONCILIATION)', async () => {
  const flaky = new MockAdapter({ script: (rq) => (rq.modelPolicy.model === 'model:fast' ? [{ fail: 'model overloaded' }] : [{ final: `ok via ${rq.modelPolicy.model}` }]) });
  const w = agentWorld(flaky); const { runId } = w.runtime.startRun({ workflowId: 'test.agent-flow', tenantId: 'tenant-a', idempotencyKey: 'a2' }); await w.runtime.runUntilIdle();
  const r = w.runtime.state.latestRun(runId); assert.equal(r.state, 'SUCCEEDED'); assert.equal(w.runtime.state.result(r.steps[0].resultRef).model, 'model:balanced', 'fast failed, fell back one tier');
  const wrote = new MockAdapter({ script: [{ tool: { toolId: 'crm.contact_upsert', input: { requestId: 'r-crm-1', externalRef: 'G-A01' } } }, { fail: 'model crashed after the write' }] });
  const w2 = agentWorld(wrote); const s = w2.runtime.startRun({ workflowId: 'test.agent-flow', tenantId: 'tenant-a', idempotencyKey: 'a3' }); await w2.runtime.runUntilIdle();
  const r2 = w2.runtime.state.latestRun(s.runId); assert.equal(r2.state, 'NEEDS_RECONCILIATION'); assert.equal(wrote.executions, 1, 'the conversation was NOT replayed on another model');
  assert.equal(w2.hub.crm.calls.filter((c) => c.tool === 'crm.contact_upsert').length, 1);
  const cp = new MockAdapter({ script: (rq) => (rq.modelPolicy.model === 'model:fast' ? [{ tool: { toolId: 'crm.contact_upsert', input: { requestId: 'r-crm-2', externalRef: 'G-A02' } } }, { checkpoint: { step: 'crm-done' } }, { fail: 'boom' }] : [{ final: 'resumed' }]) });
  const w3 = agentWorld(cp); const s3 = w3.runtime.startRun({ workflowId: 'test.agent-flow', tenantId: 'tenant-a', idempotencyKey: 'a4' }); await w3.runtime.runUntilIdle();
  assert.equal(w3.runtime.state.latestRun(s3.runId).state, 'SUCCEEDED', 'a checkpoint makes the fallback safe');
});
void BOOK1;
