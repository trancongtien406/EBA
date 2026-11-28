// Fault-injection + benchmark harness for the V0.5 runtime. NOT run by `npm test` (no .test.mjs suffix). Usage:
//   node tests/runtime/bench.mjs [--runs 200] [--seed 11] [--fault-rate 0.3] [--json]
// For N independent booking conversations it injects seeded faults (provider outages, timeouts before/after the write, process crashes at
// checkpoint boundaries), restarts "workers" over the same persisted state, and reports: completed runs, duplicate side effects (must be 0),
// retries, reconciliations, dead letters, crash recoveries, ops/second of the file-backed queue.
// Conceptual comparison with Temporal's retry model (no Temporal is installed or run here): see the table printed at the end.
import { performance } from 'node:perf_hooks';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FakeClock } from '../../connectors/mock/common.mjs';
import { createMockHub } from '../../connectors/mock/index.mjs';
import { mulberry32 } from '../../packages/policy-gateway/index.mjs';
import { SimulatedCrash } from '../../packages/runtime/index.mjs';
import { createHotelWorld, loadFixtures, DEMO_START } from '../../packages/runtime/src/world.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : Number(process.argv[i + 1]); };
const RUNS = arg('runs', 100); const SEED = arg('seed', 11); const RATE = arg('fault-rate', 0.3); const JSON_OUT = process.argv.includes('--json');
const rng = mulberry32(SEED); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eba-bench-'));
const clock = new FakeClock(DEMO_START); const hub = createMockHub({ fixtures: loadFixtures(), clock, seed: SEED });
// plenty of rooms: this bench measures reliability, not inventory contention
for (const s of hub.pms.t['tenant-a'].inventory) s.units = 100000;
const stats = { runs: RUNS, crashes: 0, restarts: 0, faultsInjected: 0, completed: 0, failed: 0, needsReconciliation: 0, deadLetters: 0 };
let crashBudget = 0; let world;
const open = () => { world = createHotelWorld({ stateDir: dir, clock, hub, fsync: false, seed: SEED, faults: async (point, info) => { if (crashBudget > 0 && (point === 'step.after_effect' || point === 'step.before') && rng() < 0.08) { crashBudget -= 1; stats.crashes += 1; throw new SimulatedCrash(`${point}:${info.stepId}`); } } }); stats.restarts += 1; };
const drain = async () => {
  for (let guard = 0; guard < 400; guard++) {
    try { const n = await world.runtime.runUntilIdle(); const pending = world.runtime.state.allCtx().some((r) => ['QUEUED', 'RUNNING'].includes(r.state)); if (!pending && !n) return; clock.advanceSeconds(35); }
    catch (e) { if (e instanceof SimulatedCrash) { clock.advanceSeconds(31); open(); continue; } throw e; }
  }
};
open(); const t0 = performance.now();
for (let i = 0; i < RUNS; i++) {
  const g = `G-B${String(i).padStart(4, '0')}`; const conv = `b-${i}`;
  const roll = rng(); const modes = [['pms.availability_search', 'unavailable'], ['pms.reservation_create', 'timeout_after_write'], ['pms.reservation_create', 'timeout_before_write'], ['pms.quote_get', 'unavailable']];
  if (roll < RATE) { const [t, m] = modes[Math.floor(rng() * modes.length)]; hub.pms.injectFault(t, m, 1 + Math.floor(rng() * 2)); stats.faultsInjected += 1; }
  if (rng() < RATE) crashBudget = 1;
  const base = { provider: 'web-chat-sim', receivedAt: clock.iso(), type: 'message', conversationExternalId: conv, from: g };
  try { world.deliver({ ...base, eventId: `bq-${i}`, text: 'Đặt phòng Standard cho 2 người từ 10/12 đến 11/12' }); } catch (e) { if (!(e instanceof SimulatedCrash)) throw e; }
  await drain();
  try { world.deliver({ ...base, eventId: `bc-${i}`, text: 'Đồng ý, chốt đặt phòng nhé' }); } catch (e) { if (!(e instanceof SimulatedCrash)) throw e; }
  await drain(); hub.pms.faults.length = 0; crashBudget = 0;
}
await drain();
const ms = performance.now() - t0; const runs = world.runtime.state.listRuns();
for (const r of runs) { if (r.state === 'SUCCEEDED') stats.completed += 1; else if (r.state === 'FAILED') stats.failed += 1; else if (r.state === 'NEEDS_RECONCILIATION') stats.needsReconciliation += 1; }
stats.deadLetters = world.runtime.state.dlq().length; stats.stuck = runs.length - stats.completed - stats.failed - stats.needsReconciliation;
const active = hub.pms.activeReservations('tenant-a').filter((r) => r.source === 'inbox'); const perGuest = new Map(); for (const r of active) perGuest.set(r.guestContactRef, (perGuest.get(r.guestContactRef) || 0) + 1);
stats.duplicateReservations = [...perGuest.values()].filter((n) => n > 1).length;
stats.retriesScheduled = world.runtime.state.events({ eventType: 'step.retry_scheduled' }).length; stats.recoveredRuns = world.runtime.state.events({ eventType: 'run.recovered' }).length;
stats.reconciledCalls = world.gateway.audit.entries().filter((e) => e.reasonCode === 'RECONCILED').length; stats.auditChainOk = world.gateway.audit.verifyChain();
stats.createCallsAtProvider = hub.pms.calls.filter((c) => c.tool === 'pms.reservation_create').length; stats.wallMs = Math.round(ms); stats.runsPerSecond = Math.round((RUNS / ms) * 1000);
fs.rmSync(dir, { recursive: true, force: true });
if (JSON_OUT) { console.log(JSON.stringify(stats, null, 2)); } else {
  console.log(`EBA runtime bench (seed ${SEED}, fault-rate ${RATE}, ${RUNS} conversations, file-backed JSONL, fsync off)`); console.table(stats);
  console.log(`
Conceptual comparison (Temporal is NOT installed or run; mapping read from temporalio/sdk-typescript workflow.ts retry options):
  concept                    EBA queue + JSONL checkpoint                         Temporal workflow/activity
  retry policy               YAML retry.by_error_class + seeded equal-jitter       RetryPolicy{initialInterval,backoffCoefficient,maximumInterval,maximumAttempts,nonRetryableErrorTypes}
  non-retryable errors       VALIDATION, POLICY_DENIED stop; AUTH_REVOKED pauses  nonRetryableErrorTypes
  durable state              step before/after checkpoint + runctx table          event history replay (deterministic workflow code)
  worker crash               lease expiry + fence, step re-driven with same key   activity timeout / heartbeat timeout, then retry (activity must be idempotent)
  exactly-once side effect   gateway idempotency + lookup-first reconcile         NOT provided: idempotency key in the activity is the app's job (same as here)
  long waits / timers        timers table + injected clock (fake in tests)        durable timers, signals; weeks-long waits are cheap
  tooling / ops              eba runs list|show|retry|cancel|reconcile            Web UI, visibility queries, schedules, versioning (patching/worker versioning)
  where EBA wins today       zero infrastructure, auditable JSONL, local-first    -
  where Temporal wins        scale-out, multi-node HA, mature versioning/replay    benchmark it before adopting if workflows get long-running (master doc M05)`);
}
if (stats.duplicateReservations) process.exitCode = 1;
