// M05 DoD: crash between tool write and commit creates no duplicate; lease expiry + fencing; cancel keeps audit; torn writes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { LeaseManager, FencedError, TxStore, SimulatedCrash } from '../../packages/runtime/index.mjs';
import { MemoryStore } from '../../packages/policy-gateway/index.mjs';
import { FakeClock } from '../../connectors/mock/common.mjs';
import { world, ev, BOOK1, YES, tmpDir, readJsonl, activeFor, secondWorker, createHotelWorld } from './helpers.mjs';

const mkLeases = () => { const clock = new FakeClock('2026-12-01T03:00:00.000Z'); const tx = new TxStore(new MemoryStore().collection('t')); return { clock, tx, leases: new LeaseManager({ tx, clock }) }; };

test('lease: exclusive until expiry, fence strictly increases, stale holder is fenced out', () => {
  const { clock, leases } = mkLeases();
  const a = leases.claim('run:1', 'w1', 1000); assert.equal(a.fence, 1);
  assert.equal(leases.claim('run:1', 'w2', 1000), null, 'live lease blocks other workers');
  assert.equal(leases.claim('run:1', 'w1', 1000).fence, 1, 'same holder re-claims without a new fence');
  clock.advance(1001);
  const b = leases.claim('run:1', 'w2', 1000); assert.equal(b.fence, 2);
  assert.throws(() => leases.assert(a), FencedError);
  assert.throws(() => leases.renew(a, 1000), FencedError);
  assert.doesNotThrow(() => leases.assert(b));
  leases.release(b); const c = leases.claim('run:1', 'w1', 1000); assert.equal(c.fence, 3, 'fence is monotonic across release');
  assert.equal(leases.claim('run:2', 'w1', 1000).fence, 1, 'fences are per key');
});

test('zombie worker: lease expires mid-step, a second worker finishes the run, the first is fenced and cannot overwrite', async () => {
  let w2 = null; let fired = false;
  const w = world({ faults: async (point, info) => { if (point === 'step.before' && info.stepId === 'get-quote' && !fired) { fired = true; w.clock.advanceSeconds(31); await w2.advance(info.runId); } } });
  w2 = secondWorker(w);
  w.deliver(BOOK1(1)); await w.runtime.runUntilIdle();
  const run = w.runtime.state.listRuns()[0];
  assert.equal(w.runtime.state.events({ eventType: 'run.fenced' }).length, 1, 'worker 1 was fenced');
  assert.equal(run.state, 'WAITING_EXTERNAL'); assert.equal(run.currentStep, 'customer-confirmation');
  const sends = w.hub.inbox.outbox.length; assert.equal(sends, 1, 'the quote message was sent once, by the new lease holder');
  assert.equal(run.steps.filter((s) => s.stepId === 'send-quote').length, 1);
  assert.ok(w.runtime.leases.current(`run:${run.runId}`).fence >= 2);
});

test('crash AFTER the PMS write and gateway success but BEFORE the step checkpoint -> resume replays idempotently, no duplicate reservation', async () => {
  const dir = tmpDir('crash-a'); let crash = true;
  const w = world({ stateDir: dir, faults: async (point, info) => { if (point === 'step.after_effect' && info.stepId === 'create-reservation' && crash) { crash = false; throw new SimulatedCrash(point); } } });
  w.deliver(BOOK1(1)); await w.runtime.runUntilIdle(); w.deliver(YES(2, 'c-1'));
  await assert.rejects(() => w.runtime.runUntilIdle(), SimulatedCrash);
  assert.equal(activeFor(w, 'G-A01').length, 1, 'the write happened');
  // process restart: new gateway/runtime over the same files; the mock PMS is the external system and survives
  w.clock.advanceSeconds(31);
  const w2 = world({ stateDir: dir, clock: w.clock, hub: w.hub });
  await w2.runtime.runUntilIdle();
  const run = w2.runtime.state.listRuns()[0]; assert.equal(run.state, 'SUCCEEDED');
  assert.equal(activeFor(w2, 'G-A01').length, 1, 'still exactly one reservation');
  assert.equal(w2.hub.pms.calls.filter((c) => c.tool === 'pms.reservation_create').length, 1, 'the provider was called once');
  assert.equal(w2.runtime.state.events({ eventType: 'run.recovered' }).length, 1);
  assert.ok(w2.gateway.audit.entries().some((e) => e.reasonCode === 'IDEMPOTENT_REPLAY'));
  assert.equal(w2.gateway.audit.verifyChain(), true);
});

test('crash WHILE the PMS write is in flight (no gateway bookkeeping) -> UNKNOWN_OUTCOME is reconciled by idempotency key, not re-executed', async () => {
  const dir = tmpDir('crash-b');
  const w = world({ stateDir: dir, gatewayOptions: { enforceTimeout: false } });
  let reached; const hit = new Promise((r) => { reached = r; });
  const orig = w.hub.pms.reservation_create.bind(w.hub.pms);
  w.hub.pms.reservation_create = async (ctx, input) => { await orig(ctx, input); reached(); return new Promise(() => {}); }; // wrote, then the process "dies" before answering
  w.deliver(BOOK1(1)); await w.runtime.runUntilIdle(); w.deliver(YES(2, 'c-1'));
  void w.runtime.runUntilIdle(); // never settles: that is the crash
  await hit;
  assert.equal(activeFor(w, 'G-A01').length, 1);
  w.hub.pms.reservation_create = orig; w.clock.advanceSeconds(31);
  const w2 = world({ stateDir: dir, clock: w.clock, hub: w.hub, gatewayOptions: { enforceTimeout: false } });
  assert.ok(w2.gateway.audit.entries().some((e) => e.eventType === 'recovery.marked_unknown'), 'gateway marked the in-flight call unknown');
  await w2.runtime.runUntilIdle();
  assert.equal(w2.runtime.state.listRuns()[0].state, 'SUCCEEDED');
  assert.equal(activeFor(w2, 'G-A01').length, 1);
  assert.equal(w2.hub.pms.calls.filter((c) => c.tool === 'pms.reservation_create').length, 1, 'reconciled by lookup; create was not called a second time');
  assert.ok(w2.gateway.audit.entries().some((e) => e.eventType === 'reconcile.lookup' && e.outcome === 'found'));
  assert.ok(w2.gateway.audit.entries().some((e) => e.reasonCode === 'RECONCILED'));
});

test('crash after the outbox handler created the run but before the message was marked done -> redelivery still yields ONE run', async () => {
  const dir = tmpDir('crash-c'); let crash = true;
  const w = world({ stateDir: dir, faults: async (point) => { if (point === 'outbox.after_handler' && crash) { crash = false; throw new SimulatedCrash(point); } } });
  w.deliver(BOOK1(1));
  await assert.rejects(() => w.runtime.tick(), SimulatedCrash);
  assert.equal(w.runtime.state.tx.values('outbox')[0].state, 'pending');
  w.clock.advanceSeconds(31);
  const w2 = world({ stateDir: dir, clock: w.clock, hub: w.hub });
  await w2.runtime.runUntilIdle();
  assert.equal(w2.runtime.state.listRuns().length, 1);
  assert.equal(w2.runtime.state.tx.values('outbox')[0].state, 'done');
});

test('torn write in runs.jsonl (killed mid-append) is truncated on open and the run resumes', async () => {
  const dir = tmpDir('torn');
  const w = world({ stateDir: dir }); w.deliver(BOOK1(1)); await w.runtime.runUntilIdle();
  fs.appendFileSync(path.join(dir, 'runs.jsonl'), '{"runId":"run-partial","tenantId":"tenant-a","stat'); // no newline: never acknowledged
  const w2 = world({ stateDir: dir, clock: w.clock, hub: w.hub });
  assert.equal(w2.runtime.state.listRuns().length, 1);
  assert.ok(w2.gateway.audit.entries().some((e) => e.eventType === 'store.recovered_torn_write'));
  w2.deliver(YES(2, 'c-1')); await w2.runtime.runUntilIdle();
  assert.equal(w2.runtime.state.listRuns()[0].state, 'SUCCEEDED');
  for (const l of fs.readFileSync(path.join(dir, 'runs.jsonl'), 'utf8').split('\n').filter(Boolean)) JSON.parse(l);
});

test('reproject: a context committed without its runs.jsonl line (crash between the two writes) is re-projected on open', async () => {
  const dir = tmpDir('proj'); const w = world({ stateDir: dir }); w.deliver(BOOK1(1)); await w.runtime.runUntilIdle();
  const f = path.join(dir, 'runs.jsonl'); const lines = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
  fs.writeFileSync(f, `${lines.slice(0, -2).join('\n')}\n`); // lose the last two projections
  const w2 = world({ stateDir: dir, clock: w.clock, hub: w.hub });
  const rec = w2.runtime.state.listRuns()[0];
  assert.equal(rec.state, 'WAITING_EXTERNAL'); assert.equal(rec.currentStep, 'customer-confirmation');
});

test('cancel never deletes audit: history, events and gateway audit only grow; a pending approval can no longer execute anything', async () => {
  const dir = tmpDir('cancel'); const w = world({ stateDir: dir });
  w.clock.set('2026-12-08T03:00:00.000Z');
  w.deliver({ provider: 'web-chat-sim', eventId: 'c-1', conversationExternalId: 'k1', from: 'G-A03', receivedAt: w.clock.iso(), type: 'message', text: 'Mình muốn hủy đặt phòng RSV-A-0001' }); await w.runtime.runUntilIdle();
  w.deliver({ provider: 'web-chat-sim', eventId: 'c-2', conversationExternalId: 'k1', from: 'G-A03', receivedAt: w.clock.iso(), type: 'message', text: 'Đồng ý hủy' }); await w.runtime.runUntilIdle();
  const run = w.runtime.state.listRuns()[0]; assert.equal(run.state, 'WAITING_APPROVAL');
  const auditBefore = w.gateway.audit.entries(); const runsBefore = fs.readFileSync(path.join(dir, 'runs.jsonl'), 'utf8'); const evBefore = w.runtime.state.events().length;
  const r = w.runtime.cancel(run.runId, 'guest changed mind'); assert.equal(r.state, 'CANCELLED');
  const after = w.runtime.state.latestRun(run.runId); assert.equal(after.state, 'CANCELLED');
  assert.ok(after.steps.some((s) => s.stepId === 'cancel-apply' && s.status === 'CANCELLED'));
  assert.ok(fs.readFileSync(path.join(dir, 'runs.jsonl'), 'utf8').startsWith(runsBefore), 'run history is append-only');
  assert.deepEqual(w.gateway.audit.entries().slice(0, auditBefore.length), auditBefore, 'gateway audit untouched');
  assert.equal(w.gateway.audit.verifyChain(), true);
  assert.ok(w.runtime.state.events().length > evBefore); assert.equal(w.runtime.state.events({ eventType: 'workflow.cancelled' }).length, 1);
  // the manager still approves the (now orphaned) approval; nothing executes
  const ap = w.gateway.listPending({ tenantId: 'tenant-a' })[0]; assert.ok(ap);
  assert.equal(w.gateway.approve(ap.id, w.operatorToken('tenant-a')).ok, true);
  await w.runtime.runUntilIdle();
  assert.equal(w.runtime.state.latestRun(run.runId).state, 'CANCELLED');
  assert.equal(w.hub.pms.calls.filter((c) => c.tool === 'pms.cancel_apply').length, 0);
  assert.equal(w.runtime.cancel(run.runId).changed, false, 'cancel is idempotent');
});

test('cancel requested while a worker owns the run is honoured at the next step boundary; completed writes are flagged for business compensation', async () => {
  let rt; let asked = false;
  const w = world({ faults: async (point, info) => { if (point === 'step.after_effect' && info.stepId === 'create-reservation' && !asked) { asked = true; const r = rt.cancel(info.runId, 'operator'); assert.equal(r.pendingCancel, true); } } });
  rt = w.runtime;
  w.deliver(BOOK1(1)); await w.runtime.runUntilIdle(); w.deliver(YES(2, 'c-1')); await w.runtime.runUntilIdle();
  const run = w.runtime.state.listRuns()[0];
  assert.equal(run.state, 'CANCELLED');
  assert.ok(run.steps.some((s) => s.stepId === 'create-reservation' && s.status === 'SUCCEEDED'), 'the in-flight step completed and was recorded');
  assert.equal(run.steps.some((s) => s.stepId === 'verify-reservation'), false);
  const comp = w.runtime.state.events({ eventType: 'workflow.compensation_required' }); assert.equal(comp.length, 1); assert.match(comp[0].summary, /create-reservation/);
  assert.equal(activeFor(w, 'G-A01').length, 1, 'cancel does not silently undo the booking: compensation is a permissioned business action');
});

test('createHotelWorld is deterministic: same inputs -> identical audit head and run ids', async () => {
  const run = async () => { const w = world(); w.deliver(BOOK1(1)); await w.runtime.runUntilIdle(); w.deliver(YES(2, 'c-1')); await w.runtime.runUntilIdle(); return [w.gateway.audit.head().hash, w.runtime.state.listRuns().map((r) => r.runId)]; };
  assert.deepEqual(await run(), await run());
  void createHotelWorld; void ev; void readJsonl;
});
