// Operator operations over the persisted run state (used by `eba runs ...` and by the engine itself). They never delete anything:
// run history, events, dead-letter rows and the gateway audit are append-only; a cancel/retry/reconcile is one more record.
import { LeaseManager } from './leases.mjs';
import { TERMINAL } from './util.mjs';

const WRITE = new Set(['write', 'financial', 'external-message']);
const OPEN = ['RUNNING', 'WAITING_APPROVAL', 'WAITING_EXTERNAL', 'NEEDS_RECONCILIATION'];
const envOf = (state, clock, manifests) => ({ state, clock, manifests: manifests ?? new Map(), leases: new LeaseManager({ tx: state.tx, clock }) });

export const listRuns = (state, filter) => state.listRuns(filter);
export const listDeadLetters = (state, filter) => state.dlq(filter);
export function getRun(state, runId) {
  const record = state.latestRun(runId); if (!record) return null;
  return { record, events: state.events({ runId }), deadLetters: state.dlq().filter((d) => d.runId === runId) };
}

/** Shared by Runtime.cancel and the CLI. `lease` (optional) fences the final write. */
export function finishCancelled({ state, clock, manifests }, rc, reason, lease = null, leases = null) {
  if (TERMINAL.has(rc.state)) return false;
  let tools = {}; try { const def = state.tx.get('definitions', `${rc.workflowId}@${rc.definitionVersion}`); tools = Object.fromEntries((def?.steps || []).map((s) => [s.id, s.tool])); } catch { /* ignore */ }
  const wrote = rc.steps.filter((s) => s.status === 'SUCCEEDED' && WRITE.has(manifests.get(tools[s.stepId])?.side_effect)).map((s) => s.stepId);
  for (const s of rc.steps) if (OPEN.includes(s.status)) { s.status = 'CANCELLED'; s.endedAt = clock.iso(); }
  rc.state = 'CANCELLED'; rc.pending = null; rc.cancelReason = reason;
  if (lease && leases) leases.assert(lease);
  state.commitRun(rc);
  state.tx.tx((t) => { t.del('timers', rc.runId); for (const d of state.dlq({ state: 'open' }).filter((x) => x.runId === rc.runId)) t.put('dlq', d.id, { ...d, state: 'resolved', resolution: 'run cancelled' }); });
  const base = { tenantId: rc.tenantId, correlationId: rc.correlationId, runId: rc.runId };
  state.emit({ ...base, eventType: 'workflow.cancelled', summary: `cancelled (${reason}); gateway audit and run history are retained` });
  if (wrote.length) state.emit({ ...base, eventType: 'workflow.compensation_required', summary: `completed write steps need a business compensation decision: ${wrote.join(', ')}`, payload: { steps: wrote } });
  return true;
}

export function requestCancel(state, clock, runId, { reason = 'operator', manifests } = {}) {
  const env = envOf(state, clock, manifests); const rc = state.ctx(runId);
  if (!rc) throw new Error(`unknown run ${runId}`);
  if (TERMINAL.has(rc.state)) return { runId, state: rc.state, changed: false };
  state.tx.tx((t) => t.put('cancels', runId, { reason, at: clock.iso() }));
  const lease = env.leases.isHeld(`run:${runId}`) ? null : env.leases.claim(`run:${runId}`, 'operator', 60000);
  if (!lease) return { runId, state: rc.state, changed: false, pendingCancel: true };
  try { finishCancelled(env, state.ctx(runId), reason, lease, env.leases); } finally { env.leases.release(lease); }
  return { runId, state: 'CANCELLED', changed: true };
}

function operate(state, clock, runId, fn) {
  const env = envOf(state, clock); const rc = state.ctx(runId); if (!rc) throw new Error(`unknown run ${runId}`);
  const lease = env.leases.isHeld(`run:${runId}`) ? null : env.leases.claim(`run:${runId}`, 'operator', 60000); if (!lease) throw new Error(`run ${runId} is currently owned by a worker`);
  try { return fn(rc, env); } finally { env.leases.release(lease); }
}
const closeDlq = (state, runId, to, why) => state.tx.tx((t) => { for (const d of state.dlq({ state: 'open' }).filter((x) => x.runId === runId)) t.put('dlq', d.id, { ...d, state: to, resolution: why }); });

/** Re-queue a FAILED run (or one paused on revoked credentials). POLICY_DENIED stops are not retried unless `force`. */
export function requeueRun(state, clock, runId, { force = false } = {}) {
  return operate(state, clock, runId, (rc) => {
    const sr = rc.steps.find((s) => s.pathIndex === rc.cursor);
    const paused = rc.state === 'WAITING_EXTERNAL' && rc.pending?.kind === 'credential';
    if (!(rc.state === 'FAILED' || paused)) throw new Error(`run is ${rc.state}; only FAILED or credential-paused runs can be retried`);
    if ((sr?.errorClass === 'POLICY_DENIED' || sr?.errorCode === 'POLICY_DENIED') && !force) throw new Error('step was denied by policy; retry only with --force after the policy/approval situation changed');
    if (sr) { sr.status = 'FAILED'; sr.endedAt = null; }
    rc.state = 'QUEUED'; rc.pending = null; state.commitRun(rc); closeDlq(state, runId, 'retried', 'operator retry');
    state.emit({ tenantId: rc.tenantId, correlationId: rc.correlationId, runId, eventType: 'run.requeued', summary: `operator requeued at ${rc.currentStep}${force ? ' (forced)' : ''}` });
    return { runId, state: 'QUEUED', step: rc.currentStep };
  });
}

/**
 * Manual reconciliation of a NEEDS_RECONCILIATION run after the operator checked the external system.
 *  found      --result <json>  the action DID happen: the supplied provider result replaces the call (the step's after-hook still runs)
 *  not-found  the action did NOT happen: step is retried (the gateway still looks up by idempotency key before executing)
 *  abandon    stop the run (FAILED); a human takes over
 */
export function reconcileRun(state, clock, runId, { outcome, result } = {}) {
  return operate(state, clock, runId, (rc) => {
    if (rc.state !== 'NEEDS_RECONCILIATION') throw new Error(`run is ${rc.state}, not NEEDS_RECONCILIATION`);
    const sr = rc.steps.find((s) => s.pathIndex === rc.cursor); const stepId = rc.currentStep;
    if (outcome === 'found') {
      if (!result || typeof result !== 'object') throw new Error('--result <json object> is required for outcome found');
      rc.manual = { ...(rc.manual || {}), [stepId]: result }; sr.status = 'RUNNING'; rc.state = 'QUEUED'; rc.pending = null;
    } else if (outcome === 'not-found') { sr.status = 'FAILED'; rc.state = 'QUEUED'; rc.pending = null; }
    else if (outcome === 'abandon') { sr.status = 'FAILED'; rc.state = 'FAILED'; rc.pending = null; }
    else throw new Error('outcome must be found|not-found|abandon');
    state.commitRun(rc); closeDlq(state, runId, 'resolved', `manual reconcile: ${outcome}`);
    state.emit({ tenantId: rc.tenantId, correlationId: rc.correlationId, runId, eventType: 'run.reconciled', summary: `operator reconcile ${outcome} at ${stepId}` });
    return { runId, state: rc.state, outcome };
  });
}
