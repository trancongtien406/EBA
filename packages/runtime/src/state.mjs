// RuntimeState: everything the runtime persists, in ONE directory (default `<workspace>/.eba/state/`), shared with the policy-gateway FileStore.
//   runs.jsonl    append-only run records (latest record per runId wins) -- read by the control center. Exact shape in docs/runtime.md
//   events.jsonl  append-only event log (envelope + runId/summary)
//   rt_tx.jsonl   transactional tables (inbox, outbox, leases, runctx, results, payloads, dlq, timers, schedules, definitions, cancels)
// Persistence decision: JSONL + fsync (same as the gateway FileStore). node:sqlite exists on Node >= 22.5 but is experimental and the
// repo supports Node >= 20, so it is not used; docs/runtime.md explains the trade-off.
import { FileStore } from '../../policy-gateway/index.mjs';
import { TxStore } from './txstore.mjs';
import { makeEnvelope, payloadRefOf } from './events.mjs';
import { clone, pad, redactString, scrub, short } from './util.mjs';

export const RUN_RECORD_KEYS = ['runId', 'tenantId', 'workflowId', 'definitionVersion', 'state', 'currentStep', 'steps', 'correlationId', 'updatedAt', 'cost', 'usage'];
export const STEP_KEYS = ['stepId', 'status', 'idempotencyKey', 'resultRef', 'errorCode', 'attempt', 'startedAt', 'endedAt'];

/** Project the internal run context onto the exact public record shape. */
export function toRunRecord(rc) {
  return {
    runId: rc.runId, tenantId: rc.tenantId, workflowId: rc.workflowId, definitionVersion: rc.definitionVersion, state: rc.state, currentStep: rc.currentStep ?? null,
    steps: rc.steps.map((s) => ({ ...Object.fromEntries(STEP_KEYS.map((k) => [k, s[k] ?? null])), errorCode: s.errorCode == null ? null : redactString(String(s.errorCode)) })),
    correlationId: rc.correlationId, updatedAt: rc.updatedAt, cost: { minor: rc.cost.minor, currency: rc.cost.currency },
    usage: { estimated: !!rc.usage.estimated, tokensIn: rc.usage.tokensIn, tokensOut: rc.usage.tokensOut },
  };
}

export class RuntimeState {
  /** @param {{store:object, clock:{now():number, iso():string}, source?:string}} o  store = FileStore | MemoryStore (may be shared with the gateway) */
  constructor({ store, clock, source = 'eba-runtime' }) {
    this.store = store; this.clock = clock; this.source = source;
    this.runsLog = store.collection('runs'); this.eventsLog = store.collection('events'); this.tx = new TxStore(store.collection('rt_tx'));
    this.latest = new Map(); for (const r of this.runsLog.all()) this.latest.set(r.runId, r);
    this.evSeq = this.eventsLog.length; this.listeners = [];
  }
  static open({ dir, clock, fsync = true }) { return new RuntimeState({ store: new FileStore({ dir, fsync }), clock }); }

  // ---- runs ---------------------------------------------------------------------------------------------------------
  ctx(runId) { return this.tx.get('runctx', runId); }
  allCtx() { return this.tx.values('runctx'); }
  latestRun(runId) { return clone(this.latest.get(runId)); }
  listRuns({ tenantId, state, workflowId } = {}) {
    return [...this.latest.values()].filter((r) => (!tenantId || r.tenantId === tenantId) && (!state || r.state === state) && (!workflowId || r.workflowId === workflowId)).map(clone);
  }
  /** Persist the run: authoritative context (transaction) first, then the public projection line in runs.jsonl. */
  commitRun(rc) {
    rc.updatedAt = this.clock.iso();
    this.tx.tx((t) => t.put('runctx', rc.runId, rc));
    this.#project(rc);
  }
  #project(rc) { const rec = toRunRecord(rc); this.runsLog.append(rec); this.latest.set(rec.runId, rec); }
  /** After a crash between the context commit and the projection, bring runs.jsonl back in line (idempotent). */
  reproject() {
    let n = 0;
    for (const rc of this.allCtx()) { const l = this.latest.get(rc.runId); const rec = toRunRecord(rc); if (!l || JSON.stringify(l) !== JSON.stringify(rec)) { this.#project(rc); n += 1; } }
    return n;
  }

  // ---- events -------------------------------------------------------------------------------------------------------
  /** Append an event to events.jsonl: envelope fields + `runId`/`summary` (extensions, not part of the envelope). Payload is stored by reference. */
  emit({ eventType, tenantId, correlationId, causationId = null, runId = null, source = this.source, payload, summary = null, eventId }) {
    this.evSeq += 1;
    const payloadRef = payload === undefined ? null : payloadRefOf(payload);
    if (payloadRef && !this.tx.has('payloads', payloadRef)) this.tx.tx((t) => t.put('payloads', payloadRef, scrub(payload)));
    const env = makeEnvelope({ eventId: eventId ?? `evt-${pad(this.evSeq, 6)}`, eventType, tenantId, source, occurredAt: this.clock.iso(), correlationId, causationId, payloadRef });
    const rec = { ...env, runId, summary: summary ? redactString(String(summary)).slice(0, 300) : null };
    this.eventsLog.append(rec);
    for (const l of this.listeners) l(rec);
    return rec;
  }
  events({ runId, eventType } = {}) { return this.eventsLog.all().filter((e) => (!runId || e.runId === runId) && (!eventType || e.eventType === eventType)); }
  payload(ref) { return this.tx.get('payloads', ref); }
  onEvent(fn) { this.listeners.push(fn); return () => { this.listeners = this.listeners.filter((l) => l !== fn); }; }

  // ---- results / dead letters / timers --------------------------------------------------------------------------------
  putResult(runId, stepId, attempt, result) {
    const ref = `res:${runId}:${stepId}:${attempt}`; this.tx.tx((t) => t.put('results', ref, scrub(result === undefined ? null : result))); return ref;
  }
  result(ref) { return this.tx.get('results', ref); }
  deadLetter({ kind, runId = null, messageId = null, tenantId, errorClass, reason }) {
    const id = `dlq-${short(`${kind}|${runId || messageId}|${this.tx.entries('dlq').length}`, 10)}`;
    const e = { id, kind, runId, messageId, tenantId, errorClass, reason: redactString(String(reason)).slice(0, 300), state: 'open', at: this.clock.iso() };
    this.tx.tx((t) => t.put('dlq', id, e)); return e;
  }
  dlq({ state } = {}) { return this.tx.values('dlq').filter((e) => !state || e.state === state); }
  close() { this.store.close?.(); }
}
