// `eba runs list|show|retry|cancel|reconcile`: inspect and operate durable runs persisted in `<workspace>/.eba/state/runs.jsonl`.
// Operator actions append records and events; nothing is deleted (run history, dead letters and the gateway audit are append-only).
import { CliError, EXIT } from '../core.mjs';
import { getRun, listDeadLetters, listRuns, reconcileRun, requeueRun, requestCancel } from '../../../runtime/src/ops.mjs';
import { openWorkspace } from '../../../runtime/src/workspace.mjs';

function open(ws) { try { return openWorkspace(ws); } catch (e) { throw new CliError(e.message, e.missing ? EXIT.MISSING_DEPENDENCY : EXIT.VALIDATION); } }
const guard = (fn) => { try { return fn(); } catch (e) { if (e instanceof CliError) throw e; throw new CliError(e.message, /unknown run/.test(e.message) ? EXIT.MISSING_DEPENDENCY : EXIT.VALIDATION); } };

const list = {
  name: 'runs list', summary: 'list runs (latest record per run); --dlq lists dead letters', usage: 'eba runs list [--state <STATE>] [--dlq] [--dir <workspace>]', positionals: 0,
  options: { state: { type: 'string', description: 'filter by run state' }, dlq: { type: 'boolean', description: 'list the dead-letter queue instead' } },
  run({ ws, opts, out }) {
    const w = open(ws);
    try {
      if (opts.dlq) { const d = listDeadLetters(w.state, {}); if (!d.length) out.line('dead-letter queue is empty'); else out.table(d.map((x) => ({ id: x.id, kind: x.kind, run: x.runId ?? x.messageId, class: x.errorClass, state: x.state, reason: x.reason.slice(0, 60) })), ['id', 'kind', 'run', 'class', 'state', 'reason']); return { deadLetters: d }; }
      const runs = listRuns(w.state, { state: opts.state }).sort((a, b) => a.runId.localeCompare(b.runId));
      if (!runs.length) out.line('no runs'); else out.table(runs.map((r) => ({ runId: r.runId, workflow: r.workflowId, version: r.definitionVersion, state: r.state, step: r.currentStep ?? '-', updatedAt: r.updatedAt })), ['runId', 'workflow', 'version', 'state', 'step', 'updatedAt']);
      return { runs };
    } finally { w.close(); }
  },
};
const show = {
  name: 'runs show', summary: 'show one run: record, steps, events, dead letters', usage: 'eba runs show <runId> [--dir <workspace>]', positionals: 1, options: {},
  run({ ws, args, out }) {
    const w = open(ws);
    try {
      const r = getRun(w.state, args[0]); if (!r) throw new CliError(`unknown run ${args[0]}`, EXIT.MISSING_DEPENDENCY);
      const x = r.record; out.line(`${x.runId}  ${x.state}  ${x.workflowId} v${x.definitionVersion}  tenant ${x.tenantId}  correlation ${x.correlationId}`);
      out.line(`cost ${x.cost.minor} ${x.cost.currency} | usage in=${x.usage.tokensIn} out=${x.usage.tokensOut} estimated=${x.usage.estimated}`);
      out.table(x.steps.map((s) => ({ step: s.stepId, status: s.status, attempt: s.attempt, error: s.errorCode ?? '-', key: s.idempotencyKey, result: s.resultRef ?? '-' })), ['step', 'status', 'attempt', 'error', 'key', 'result']);
      out.line('events:'); for (const e of r.events) out.line(`  ${e.occurredAt} ${e.eventType} ${e.summary ?? ''}`);
      for (const d of r.deadLetters) out.line(`dead letter ${d.id}: ${d.errorClass} ${d.state} ${d.reason}`);
      return { run: x, events: r.events, deadLetters: r.deadLetters };
    } finally { w.close(); }
  },
};
const retry = {
  name: 'runs retry', summary: 'requeue a FAILED (or credential-paused) run; re-drives the failed step (gateway reconciles first)', usage: 'eba runs retry <runId> [--force] [--dir <workspace>]', positionals: 1,
  options: { force: { type: 'boolean', description: 'retry even a POLICY_DENIED step' } },
  run({ ws, args, opts, out }) { const w = open(ws); try { const r = guard(() => requeueRun(w.state, w.clock, args[0], { force: !!opts.force })); out.line(`${r.runId} requeued at ${r.step}; it runs on the next runtime tick`); return r; } finally { w.close(); } },
};
const cancel = {
  name: 'runs cancel', summary: 'cancel a run (appends CANCELLED; audit and history are never deleted)', usage: 'eba runs cancel <runId> [--reason <text>] [--dir <workspace>]', positionals: 1,
  options: { reason: { type: 'string', description: 'reason recorded in the event' } },
  run({ ws, args, opts, out }) { const w = open(ws); try { const r = guard(() => requestCancel(w.state, w.clock, args[0], { reason: opts.reason ?? 'operator', manifests: w.manifests })); out.line(`${r.runId} ${r.state}${r.changed ? '' : ' (no change)'}${r.pendingCancel ? ' (a live worker owns it; cancel applies at the next step boundary)' : ''}`); return r; } finally { w.close(); } },
};
const reconcile = {
  name: 'runs reconcile', summary: 'manual reconciliation of a NEEDS_RECONCILIATION run after checking the external system', usage: 'eba runs reconcile <runId> --outcome found|not-found|abandon [--result <json>] [--dir <workspace>]', positionals: 1,
  options: { outcome: { type: 'string', description: 'found | not-found | abandon' }, result: { type: 'string', description: 'JSON provider result when outcome=found' } },
  run({ ws, args, opts, out }) {
    let result; if (opts.result) { try { result = JSON.parse(opts.result); } catch { throw new CliError('--result must be valid JSON', EXIT.VALIDATION); } }
    const w = open(ws); try { const r = guard(() => reconcileRun(w.state, w.clock, args[0], { outcome: opts.outcome, result })); out.line(`${r.runId} -> ${r.state} (${r.outcome})`); return r; } finally { w.close(); }
  },
};
export default [list, show, retry, cancel, reconcile];
