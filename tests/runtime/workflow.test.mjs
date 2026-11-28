// M05: executing workflows/*.yaml, approvals pinned to definitionVersion, retry classes + backoff, reconciliation, scheduler.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { backoffMs, classify, retryPolicyOf, ERROR_CLASSES, parseCron, nextFire, localDate, ICT, loadWorkflowDir, loadWorkflowFile, validateDefinition, definitionVersionOf, reconcileRun, requeueRun, requestCancel } from '../../packages/runtime/index.mjs';
import { mulberry32 } from '../../packages/policy-gateway/index.mjs';
import { ROOT } from '../../packages/runtime/src/world.mjs';
import { world, BOOK1, YES, guestEvent, activeFor } from './helpers.mjs';

const FEE_DAY = '2026-12-08T03:00:00.000Z';
const cancelFlow = async (w, conv = 'k1') => {
  w.clock.set(FEE_DAY);
  w.deliver(guestEvent(`${conv}-a`, { conversationExternalId: conv, from: 'G-A03', text: 'Mình muốn hủy đặt phòng RSV-A-0001' })); await w.runtime.runUntilIdle();
  w.deliver(guestEvent(`${conv}-b`, { conversationExternalId: conv, from: 'G-A03', text: 'Đồng ý hủy, chấp nhận phí' })); await w.runtime.runUntilIdle();
  return w.runtime.state.listRuns().find((r) => r.state === 'WAITING_APPROVAL');
};

test('all shipped workflow YAMLs load, validate against the tool manifests and get a content-addressed definitionVersion', () => {
  const w = world(); const specs = loadWorkflowDir(path.join(ROOT, 'workflows')); assert.ok(specs.length >= 7);
  for (const s of specs) { assert.deepEqual(validateDefinition(s, w.manifests), [], s.id); assert.match(definitionVersionOf(s), /^\d+\.\d+\.\d+\+[0-9a-f]{8}$/); }
  assert.deepEqual(validateDefinition({ id: 'x', version: '1', steps: [{ id: 'a', tool: 'nope.tool' }, { id: 'a' }] }, w.manifests).sort(), ['duplicate step id a', 'step a: unknown tool nope.tool']);
});

test('YAML retry block drives the policy (Workflow B: backoff 2s..60s, TRANSIENT x3, AUTH_REVOKED pause, UNKNOWN_OUTCOME reconcile)', () => {
  const p = retryPolicyOf(loadWorkflowFile(path.join(ROOT, 'workflows', 'hospitality-reception-booking.yaml')));
  assert.deepEqual(p.backoff, { baseMs: 2000, maxMs: 60000, jitter: true });
  assert.equal(p.byClass.TRANSIENT.maxAttempts, 3); assert.equal(p.byClass.RATE_LIMIT.action, 'retry_after'); assert.equal(p.byClass.AUTH_REVOKED.action, 'pause');
  assert.equal(p.byClass.POLICY_DENIED.action, 'stop'); assert.equal(p.byClass.UNKNOWN_OUTCOME.action, 'reconcile'); assert.equal(p.byClass.PERMANENT.action, 'handoff');
  for (const c of ERROR_CLASSES) assert.ok(p.byClass[c], c);
});

test('classify maps gateway/connector outcomes to the 7 error classes', () => {
  const c = (r, m) => classify(r, m).cls;
  assert.equal(c({ reasonCode: 'PROVIDER_UNAVAILABLE' }), 'TRANSIENT'); assert.equal(c({ reasonCode: 'CONNECTOR_TIMEOUT' }), 'UNKNOWN_OUTCOME');
  assert.equal(c({ reasonCode: 'CREDENTIAL_REVOKED' }), 'AUTH_REVOKED'); assert.equal(c({ reasonCode: 'SCHEMA_INVALID', decision: 'DENY' }), 'VALIDATION');
  assert.equal(c({ reasonCode: 'KILL_SWITCH_ACTIVE', decision: 'DENY' }), 'POLICY_DENIED'); assert.equal(c({ reasonCode: 'SOLD_OUT' }), 'PERMANENT');
  assert.equal(c({ reasonCode: 'BUDGET_EXCEEDED', decision: 'DENY', detail: 'rate_limit' }), 'RATE_LIMIT'); assert.equal(c({ reasonCode: 'BUDGET_EXCEEDED', decision: 'DENY' }), 'POLICY_DENIED');
  assert.equal(c({ reasonCode: 'NOT_FOUND' }, { NOT_FOUND: 'UNKNOWN_OUTCOME' }), 'UNKNOWN_OUTCOME');
  assert.equal(classify({ reasonCode: 'RATE_LIMITED', error: { code: 'RATE_LIMITED', details: { retryAfter: 7 } } }).retryAfterMs, 7000);
});

test('backoff: exponential, jittered within [exp/2, exp], never above max, deterministic for a seed', () => {
  const cfg = { baseMs: 2000, maxMs: 60000, jitter: true }; const rng = mulberry32(42);
  for (let attempt = 1; attempt <= 12; attempt++) {
    const exp = Math.min(60000, 2000 * 2 ** (attempt - 1));
    for (let i = 0; i < 200; i++) { const d = backoffMs(attempt, cfg, rng); assert.ok(d >= Math.floor(exp / 2) && d <= exp && d <= 60000, `attempt ${attempt}: ${d} not in [${exp / 2}, ${exp}]`); }
  }
  assert.equal(backoffMs(3, { ...cfg, jitter: false }, rng), 8000); assert.equal(backoffMs(20, { ...cfg, jitter: false }, rng), 60000);
  assert.equal(backoffMs(1, cfg, rng, 90000), 60000, 'retry-after is honoured but capped at max');
  assert.equal(backoffMs(1, cfg, rng, 5000), 5000);
  const a = mulberry32(7); const b = mulberry32(7); assert.deepEqual([1, 2, 3, 4].map((n) => backoffMs(n, cfg, a)), [1, 2, 3, 4].map((n) => backoffMs(n, cfg, b)));
});

test('TRANSIENT: retried with backoff on the injected clock, bounded by the YAML max_attempts, then dead-lettered', async () => {
  const w = world(); w.hub.pms.injectFault('pms.availability_search', 'unavailable', 2);
  w.deliver(BOOK1(1)); await w.runtime.runUntilIdle();
  let run = w.runtime.state.listRuns()[0]; assert.equal(run.state, 'QUEUED'); assert.equal(run.currentStep, 'check-availability');
  let t = w.runtime.state.tx.get('timers', run.runId); let delay = t.wakeAt - w.clock.now(); assert.ok(delay >= 1000 && delay <= 2000, `first retry delay ${delay}`);
  assert.equal(await w.runtime.tick(), false, 'nothing runs before the backoff elapsed');
  w.clock.advance(delay); await w.runtime.runUntilIdle();
  run = w.runtime.state.listRuns()[0]; t = w.runtime.state.tx.get('timers', run.runId); delay = t.wakeAt - w.clock.now(); assert.ok(delay >= 2000 && delay <= 4000, `second retry delay ${delay}`);
  w.clock.advance(delay); await w.runtime.runUntilIdle();
  run = w.runtime.state.listRuns()[0]; assert.equal(run.state, 'WAITING_EXTERNAL', 'third attempt succeeded and the run reached the customer wait');
  assert.equal(run.steps.find((s) => s.stepId === 'check-availability').attempt, 3);
  // exhausted
  const w2 = world(); w2.hub.pms.injectFault('pms.availability_search', 'unavailable', 10); w2.deliver(BOOK1(1)); await w2.runtime.runUntilIdle();
  for (let i = 0; i < 3; i++) { w2.clock.advanceSeconds(10); await w2.runtime.runUntilIdle(); }
  const r2 = w2.runtime.state.listRuns()[0]; assert.equal(r2.state, 'FAILED'); assert.equal(w2.hub.pms.calls.filter((c) => c.tool === 'pms.availability_search').length, 3, 'bounded: exactly max_attempts calls');
  assert.equal(r2.steps.find((s) => s.stepId === 'check-availability').errorCode, 'PROVIDER_UNAVAILABLE');
  const dl = w2.runtime.state.dlq(); assert.equal(dl.length, 1); assert.equal(dl[0].errorClass, 'TRANSIENT'); assert.match(dl[0].reason, /retries exhausted/);
  // operator retry: re-drives the failed step (fault budget is now spent)
  w2.hub.pms.faults.length = 0; requeueRun(w2.runtime.state, w2.clock, r2.runId); await w2.runtime.runUntilIdle();
  assert.equal(w2.runtime.state.listRuns()[0].state, 'WAITING_EXTERNAL'); assert.equal(w2.runtime.state.dlq()[0].state, 'retried');
});

test('POLICY_DENIED stops without retry or dead-letter; VALIDATION does not retry; AUTH_REVOKED pauses (no retry storm)', async () => {
  const a = world(); a.gateway.setKillSwitch('tool', 'pms.quote_get'); a.deliver(BOOK1(1)); await a.runtime.runUntilIdle();
  let r = a.runtime.state.listRuns()[0]; assert.equal(r.state, 'FAILED'); assert.equal(r.steps.at(-1).errorCode, 'KILL_SWITCH_ACTIVE'); assert.equal(a.runtime.state.dlq().length, 0);
  assert.throws(() => requeueRun(a.runtime.state, a.clock, r.runId), /policy/); // needs --force
  const b = world(); b.gateway.revokeToken(b.tokenFor('tenant-a', 'booking')); b.deliver(BOOK1(1)); await b.runtime.runUntilIdle();
  r = b.runtime.state.listRuns()[0]; assert.equal(r.state, 'WAITING_EXTERNAL'); assert.equal(b.runtime.state.ctx(r.runId).pending.kind, 'credential');
  assert.equal(b.runtime.state.events({ eventType: 'workflow.paused' }).length, 1);
  b.clock.advanceSeconds(600); await b.runtime.runUntilIdle(); assert.equal(b.runtime.state.listRuns()[0].state, 'WAITING_EXTERNAL', 'stays paused until a human restores access');
});

test('wait-approval resumes on the CORRECT definitionVersion even after a newer definition is registered', async () => {
  const w = world(); const v1 = w.definitionVersion;
  const run = await cancelFlow(w); assert.ok(run); assert.equal(run.definitionVersion, v1);
  // a new version of Workflow B lands while the run waits for approval: cancel-apply now points at a different tool and actor
  const v2spec = structuredClone(w.spec); v2spec.version = '0.2.0';
  const step = v2spec.steps.find((s) => s.id === 'cancel-apply'); step.tool = 'pms.change_apply'; step.actor = 'supervisor';
  const v2 = w.runtime.registerWorkflow({ spec: v2spec, bindings: w.runtime.workflows.get(w.spec.id).bindings, paths: { booking: [], cancel: ['cancel-preview', 'customer-confirmation', 'cancel-apply'] }, defaultPath: 'cancel' });
  assert.notEqual(v1, v2); assert.equal(w.runtime.latestVersion(w.spec.id), v2);
  const ap = w.gateway.listPending({ tenantId: 'tenant-a' })[0]; assert.equal(ap.toolId, 'pms.cancel_apply');
  assert.equal(w.gateway.approve(ap.id, w.operatorToken('tenant-a')).ok, true);
  await w.runtime.runUntilIdle();
  const done = w.runtime.state.latestRun(run.runId); assert.equal(done.state, 'SUCCEEDED'); assert.equal(done.definitionVersion, v1, 'still the pinned version');
  assert.equal(w.hub.pms.calls.filter((c) => c.tool === 'pms.cancel_apply').length, 1); assert.equal(w.hub.pms.calls.filter((c) => c.tool === 'pms.change_apply').length, 0);
  assert.equal(w.runtime.state.startRun === undefined, true); // (state object has no startRun; runtime does)
  const fresh = w.runtime.startRun({ workflowId: w.spec.id, tenantId: 'tenant-a', input: { x: 1 }, idempotencyKey: 'k', path: 'cancel' });
  assert.equal(w.runtime.state.ctx(fresh.runId).definitionVersion, v2, 'new runs use the new version');
});

test('wait-approval: approval is bound to the payload; reject / expiry end the run as POLICY_DENIED with audit intact', async () => {
  const w = world(); const run = await cancelFlow(w);
  const ap = w.gateway.listPending({ tenantId: 'tenant-a' })[0];
  assert.equal(w.gateway.reject(ap.id, w.operatorToken('tenant-a'), 'not within policy').ok, true);
  await w.runtime.runUntilIdle();
  const r = w.runtime.state.latestRun(run.runId); assert.equal(r.state, 'FAILED'); assert.equal(r.steps.find((s) => s.stepId === 'cancel-apply').errorCode, 'POLICY_DENIED');
  assert.equal(w.hub.pms.calls.filter((c) => c.tool === 'pms.cancel_apply').length, 0); assert.equal(w.hub.pms.snapshot('tenant-a').reservations.find((x) => x.reservationId === 'RSV-A-0001').status, 'confirmed');
  const w2 = world(); const run2 = await cancelFlow(w2, 'k2'); w2.clock.advanceSeconds(901); await w2.runtime.runUntilIdle(); w2.gateway.expireStale();
  await w2.runtime.runUntilIdle(); assert.equal(w2.runtime.state.latestRun(run2.runId).state, 'FAILED');
});

test('self-approval is impossible: an agent token cannot approve its own request', async () => {
  const w = world(); await cancelFlow(w); const ap = w.gateway.listPending({ tenantId: 'tenant-a' })[0];
  const r = w.gateway.approve(ap.id, w.tokenFor('tenant-a', 'manager')); // manager role but actor agent-manager != requester; scope ok -> allowed? requester is agent-booking
  assert.equal(r.ok, true); // a DIFFERENT principal with approval.grant is fine
  const w2 = world(); await cancelFlow(w2); const ap2 = w2.gateway.listPending({ tenantId: 'tenant-a' })[0];
  assert.equal(w2.gateway.approve(ap2.id, w2.tokenFor('tenant-a', 'booking')).ok, false, 'booking agent has no approval.grant');
});

test('quote expiry: confirmation after expiry triggers a re-quote and a NEW confirmation (no booking from a stale quote)', async () => {
  const w = world(); w.deliver(BOOK1(1)); await w.runtime.runUntilIdle();
  w.clock.advanceSeconds(16 * 60); // quote TTL is 900s
  w.deliver(YES(2, 'c-1')); await w.runtime.runUntilIdle();
  let run = w.runtime.state.listRuns()[0]; assert.equal(run.state, 'WAITING_EXTERNAL'); assert.equal(w.hub.pms.calls.filter((c) => c.tool === 'pms.reservation_create').length, 0);
  assert.equal(w.hub.inbox.outbox.length, 2, 'a fresh quote was sent');
  w.deliver(YES(3, 'c-1')); await w.runtime.runUntilIdle();
  run = w.runtime.state.listRuns()[0]; assert.equal(run.state, 'SUCCEEDED'); assert.equal(activeFor(w, 'G-A01').length, 1);
  assert.ok(run.steps.filter((s) => s.stepId === 'get-quote').length === 2);
});

test('confirmation wait times out per the YAML (900s) -> run CANCELLED, no booking; decline cancels at once', async () => {
  const w = world(); w.deliver(BOOK1(1)); await w.runtime.runUntilIdle();
  w.clock.advanceSeconds(901); await w.runtime.runUntilIdle();
  const r = w.runtime.state.listRuns()[0]; assert.equal(r.state, 'CANCELLED'); assert.equal(activeFor(w, 'G-A01').length, 0);
  const w2 = world(); w2.deliver(BOOK1(1)); await w2.runtime.runUntilIdle(); w2.deliver(guestEvent('d', { conversationExternalId: 'c-1', from: 'G-A01', text: 'Thôi không đặt nữa' })); await w2.runtime.runUntilIdle();
  assert.equal(w2.runtime.state.listRuns()[0].state, 'CANCELLED');
});

test('UNKNOWN_OUTCOME that cannot be resolved -> NEEDS_RECONCILIATION + dead letter; manual reconcile (not-found) resumes without a duplicate', async () => {
  const w = world(); w.hub.pms.injectFault('pms.reservation_create', 'timeout_before_write', 2);
  w.deliver(BOOK1(1)); await w.runtime.runUntilIdle(); w.deliver(YES(2, 'c-1')); await w.runtime.runUntilIdle();
  const run = w.runtime.state.listRuns()[0]; assert.equal(run.state, 'NEEDS_RECONCILIATION'); assert.equal(run.currentStep, 'create-reservation');
  assert.equal(activeFor(w, 'G-A01').length, 0); assert.equal(w.runtime.state.dlq()[0].errorClass, 'UNKNOWN_OUTCOME');
  assert.throws(() => reconcileRun(w.runtime.state, w.clock, run.runId, { outcome: 'found' }), /result/);
  reconcileRun(w.runtime.state, w.clock, run.runId, { outcome: 'not-found' });
  await w.runtime.runUntilIdle();
  assert.equal(w.runtime.state.listRuns()[0].state, 'SUCCEEDED'); assert.equal(activeFor(w, 'G-A01').length, 1); assert.equal(w.runtime.state.dlq()[0].state, 'resolved');
});

test('manual reconcile "found": the operator-supplied provider result replaces the call and downstream steps use it; "abandon" ends the run', async () => {
  const mk = async () => { const w = world(); w.hub.pms.injectFault('pms.reservation_create', 'timeout_before_write', 2); w.deliver(BOOK1(1)); await w.runtime.runUntilIdle(); w.deliver(YES(2, 'c-1')); await w.runtime.runUntilIdle(); return w; };
  const w = await mk(); const run = w.runtime.state.listRuns()[0];
  // an operator verified in the PMS that RSV-A-0001's twin exists: supply it (here a seeded reservation, verify step compares totals to the quote and will fail)
  reconcileRun(w.runtime.state, w.clock, run.runId, { outcome: 'found', result: { reservationId: 'RSV-A-0001', status: 'confirmed', totalMinor: 2592000, currency: 'VND' } });
  await w.runtime.runUntilIdle();
  const done = w.runtime.state.listRuns()[0]; assert.equal(done.steps.find((s) => s.stepId === 'create-reservation').status, 'SUCCEEDED');
  assert.equal(w.runtime.state.ctx(done.runId).vars.reservationId, 'RSV-A-0001'); assert.equal(w.hub.pms.calls.filter((c) => c.tool === 'pms.reservation_create').length, 2, 'no further create call');
  const w2 = await mk(); const r2 = w2.runtime.state.listRuns()[0]; reconcileRun(w2.runtime.state, w2.clock, r2.runId, { outcome: 'abandon' });
  assert.equal(w2.runtime.state.listRuns()[0].state, 'FAILED'); assert.equal(requestCancel(w2.runtime.state, w2.clock, r2.runId).changed, false);
});

test('verify step: reservation missing at the PMS -> NEEDS_RECONCILIATION and NO confirmation message is sent', async () => {
  const w = world(); const orig = w.hub.pms.reservation_get.bind(w.hub.pms);
  w.hub.pms.reservation_get = async (ctx, input) => { if (input.reservationId) { const { ConnectorError } = await import('../../connectors/mock/common.mjs'); throw new ConnectorError('NOT_FOUND', 'gone'); } return orig(ctx, input); };
  w.deliver(BOOK1(1)); await w.runtime.runUntilIdle(); w.deliver(YES(2, 'c-1')); await w.runtime.runUntilIdle();
  const run = w.runtime.state.listRuns()[0]; assert.equal(run.state, 'NEEDS_RECONCILIATION'); assert.equal(run.currentStep, 'verify-reservation');
  assert.equal(w.hub.inbox.outbox.filter((o) => o.purpose === 'transactional').length, 0, 'no booking confirmation before verification');
});

test('scheduler: daily 23:00 Asia/Ho_Chi_Minh fires exactly at 16:00Z (fake clock), once per slot, coalesces missed slots', async () => {
  const w = world(); const rt = w.runtime;
  rt.registerWorkflow({ spec: loadWorkflowFile(path.join(ROOT, 'workflows', 'hospitality-manager-daily.yaml')), paths: { report: ['define-period', 'read-pms-metrics'] }, defaultPath: 'report', bindings: { 'read-pms-metrics': { input: (api) => ({ date: api.input.date }) } } });
  rt.scheduler.add({ id: 'manager-daily', tenantId: 'tenant-a', workflowId: 'hospitality.manager-daily', cron: 'daily@23:00', tz: ICT, path: 'report' });
  assert.equal(w.clock.iso(), '2026-12-01T03:00:00.000Z'); // 10:00 ICT
  await rt.tick(); assert.equal(rt.state.listRuns().length, 0);
  w.clock.set('2026-12-01T15:59:59.000Z'); await rt.runUntilIdle(); assert.equal(rt.state.listRuns().length, 0, '22:59:59 ICT: not yet');
  w.clock.set('2026-12-01T16:00:00.000Z'); await rt.runUntilIdle();
  let runs = rt.state.listRuns(); assert.equal(runs.length, 1); assert.equal(runs[0].state, 'SUCCEEDED'); assert.equal(rt.state.ctx(runs[0].runId).input.date, '2026-12-01');
  assert.equal(rt.state.ctx(runs[0].runId).input.slot, '2026-12-01T16:00:00.000Z');
  await rt.runUntilIdle(); w.clock.advanceSeconds(30); await rt.runUntilIdle(); assert.equal(rt.state.listRuns().length, 1, 'no double fire in the same slot');
  w.clock.set('2026-12-02T16:00:00.000Z'); await rt.runUntilIdle(); assert.equal(rt.state.listRuns().length, 2);
  w.clock.set('2026-12-06T17:00:00.000Z'); await rt.runUntilIdle(); runs = rt.state.listRuns(); assert.equal(runs.length, 3, 'three missed days coalesce into the latest slot');
  assert.equal(rt.state.events({ eventType: 'schedule.fired' }).length, 3);
  // the same slot fired by a restarted process / second worker does not create a second run
  const before = rt.state.listRuns().length; rt.startRun({ workflowId: 'hospitality.manager-daily', tenantId: 'tenant-a', input: {}, idempotencyKey: 'sched:manager-daily:2026-12-06T16:00:00.000Z', path: 'report' });
  assert.equal(rt.state.listRuns().length, before);
});

test('cron parsing and next-fire in a timezone', () => {
  assert.equal(new Date(nextFire('0 23 * * *', Date.parse('2026-12-01T03:00:00Z'))).toISOString(), '2026-12-01T16:00:00.000Z');
  assert.equal(new Date(nextFire('0 23 * * *', Date.parse('2026-12-01T03:00:00Z'), 'UTC')).toISOString(), '2026-12-01T23:00:00.000Z');
  assert.equal(new Date(nextFire('*/15 9-17 * * 1-5', Date.parse('2026-12-05T03:00:00Z'))).toISOString(), '2026-12-07T02:00:00.000Z', 'Saturday -> Monday 09:00 ICT');
  assert.equal(new Date(nextFire('30 6 1 * *', Date.parse('2026-12-02T00:00:00Z'))).toISOString(), '2026-12-31T23:30:00.000Z', 'day-of-month 1 in ICT is Dec 31 in UTC... of the next month');
  assert.equal(localDate(Date.parse('2026-12-01T17:30:00Z')), '2026-12-02');
  for (const bad of ['', '* * * *', '61 * * * *', '* 24 * * *', 'a b c d e', '*/0 * * * *']) assert.throws(() => parseCron(bad), /cron/, bad);
});
