// Durable workflow engine (M05). One Runtime = one worker process. State lives in RuntimeState (JSONL); nothing is kept only in memory
// except step bindings (code) and the injected collaborators (gateway, clock, rng).
//
// Execution contract per step:  checkpoint BEFORE  ->  side effect via gateway  ->  checkpoint AFTER.
// If the process dies in between, the step is found RUNNING with no AFTER checkpoint; its lease expires, another worker claims the run
// with a higher fence, and the step is re-driven through the gateway with the SAME idempotency key (gateway: lookup-first reconcile,
// replay for finished writes). Nothing ever re-executes a write blindly.
import { RuntimeState } from './state.mjs';
import { LeaseManager, FencedError } from './leases.mjs';
import { backoffMs, classify, retryPolicyOf } from './errors.mjs';
import { definitionVersionOf, indexDefinition, validateDefinition } from './definitions.mjs';
import { WebhookInbox } from './inbox.mjs';
import { finishCancelled } from './ops.mjs';
import { CronScheduler } from './scheduler.mjs';
import { TERMINAL, canonicalJson, clone, mulberry32, scrub, sha256, short } from './util.mjs';

const REUSE = new Set(['RUNNING', 'WAITING_APPROVAL', 'WAITING_EXTERNAL', 'NEEDS_RECONCILIATION']);
const WRITE_EFFECTS = new Set(['write', 'financial', 'external-message']);
export class StepError extends Error { constructor(cls, code, detail) { super(`${cls}:${code}${detail ? ` ${detail}` : ''}`); this.name = 'StepError'; this.cls = cls; this.code = code; this.detail = detail; } }

export class Runtime {
  /**
   * @param {object} o
   * @param {RuntimeState} [o.state] or {store} (FileStore/MemoryStore, may be shared with the gateway)
   * @param {{now():number, iso():string}} o.clock
   * @param {{invoke:Function, getApproval:Function}} o.gateway  the ONLY way to reach tools
   * @param {(tenantId:string, role:string, opts?:{toolAllowlist?:string[]})=>string} o.tokenFor  token issuance stays outside the runtime; tokens are never stored
   * @param {Map<string,object>} [o.manifests]  used only to know which tools have side effects
   */
  constructor(o) {
    this.clock = o.clock; this.gateway = o.gateway; this.tokenFor = o.tokenFor; this.manifests = o.manifests ?? new Map();
    this.state = o.state ?? new RuntimeState({ store: o.store, clock: o.clock });
    this.rng = o.rng ?? mulberry32(o.seed ?? 1); this.workerId = o.workerId ?? 'worker-1';
    this.leaseTtlMs = o.leaseTtlMs ?? 30000; this.maxOutboxAttempts = o.maxOutboxAttempts ?? 3;
    this.costs = o.costs ?? {}; this.currency = o.currency ?? 'VND'; this.faults = o.faults ?? (async () => {});
    this.adapter = o.adapter ?? null; this.modelPolicy = o.modelPolicy ?? null; this.agentRunner = o.agentRunner ?? null;
    this.leases = new LeaseManager({ tx: this.state.tx, clock: this.clock });
    this.workflows = new Map(); // workflowId -> {bindings, paths, defaultPath}
    this.handlers = new Map(); // eventType -> async (envelope, payload, runtime)
    this.inbox = new WebhookInbox({ runtime: this, verify: o.verify });
    this.scheduler = new CronScheduler({ runtime: this });
    this.state.reproject();
  }

  // ---- definitions ------------------------------------------------------------------------------------------------
  /** Register (and persist) a workflow definition + the code bindings of its steps. Returns the pinned definitionVersion. */
  registerWorkflow({ spec, bindings = {}, paths = {}, defaultPath = null }) {
    const errs = validateDefinition(spec, this.manifests.size ? this.manifests : null);
    if (errs.length) throw new Error(`invalid workflow ${spec?.id}: ${errs.join('; ')}`);
    const dv = definitionVersionOf(spec);
    this.state.tx.tx((t) => { t.put('definitions', `${spec.id}@${dv}`, spec); t.put('definitions_latest', spec.id, dv); });
    this.workflows.set(spec.id, { bindings, paths, defaultPath });
    return dv;
  }
  latestVersion(workflowId) { return this.state.tx.get('definitions_latest', workflowId); }
  definition(workflowId, dv) {
    const spec = this.state.tx.get('definitions', `${workflowId}@${dv}`);
    if (!spec) throw new Error(`definition ${workflowId}@${dv} not found`);
    return indexDefinition(spec);
  }
  onEvent(eventType, fn) { this.handlers.set(eventType, fn); return this; }

  // ---- starting runs ------------------------------------------------------------------------------------------------
  /** Idempotent: the runId is derived from (tenant, workflow, idempotencyKey), so a redelivered event / double-fired schedule returns the SAME run. */
  startRun({ workflowId, tenantId, input = {}, idempotencyKey, correlationId, path = null, definitionVersion = null, causationId = null }) {
    const wf = this.workflows.get(workflowId); if (!wf) throw new Error(`workflow ${workflowId} is not registered`);
    const key = idempotencyKey ?? `auto-${this.state.tx.entries('runctx').length + 1}`;
    const runId = `run-${short(`${tenantId}|${workflowId}|${key}`)}`;
    const existing = this.state.ctx(runId); if (existing) return { runId, created: false, state: existing.state };
    const dv = definitionVersion ?? this.latestVersion(workflowId); const def = this.definition(workflowId, dv);
    const steps = (typeof path === 'string' ? wf.paths[path] : path) ?? wf.paths[wf.defaultPath] ?? def.order;
    for (const s of steps) {
      if (!def.byId[s]) throw new Error(`path step ${s} is not in ${workflowId}@${dv}`);
      if (def.byId[s].tool && !wf.bindings[s]?.input) throw new Error(`step ${s} uses tool ${def.byId[s].tool} but has no input binding`);
    }
    const rc = {
      runId, tenantId, workflowId, definitionVersion: dv, state: 'QUEUED', currentStep: steps[0] ?? null, steps: [], correlationId: correlationId ?? `corr-${short(runId, 10)}`,
      updatedAt: this.clock.iso(), cost: { minor: 0, currency: this.currency }, usage: { estimated: false, tokensIn: 0, tokensOut: 0 },
      input: clone(input), inputDigest: sha256(canonicalJson(input)), path: [...steps], cursor: 0, vars: {}, resultRefs: {}, pending: null, signals: {}, createdAt: this.clock.iso(), idempotencyKey: key, causationId,
    };
    this.state.commitRun(rc);
    this.state.emit({ eventType: 'workflow.started', tenantId, correlationId: rc.correlationId, causationId, runId, summary: `${workflowId} v${dv} path=${steps.length} steps`, payload: { inputDigest: rc.inputDigest } });
    return { runId, created: true, state: 'QUEUED' };
  }

  // ---- driving ----------------------------------------------------------------------------------------------------
  /** One scheduling pass. Returns true if anything progressed. */
  async tick() {
    let p = false;
    p = (await this.scheduler.fireDue()) || p;
    p = (await this.inbox.drain()) || p;
    p = this.#fireTimers() || p;
    p = this.#checkApprovals() || p;
    for (const runId of this.#runnable()) p = (await this.advance(runId)) || p;
    return p;
  }
  async runUntilIdle(max = 100) { let n = 0; while (n < max && (await this.tick())) n += 1; return n; }

  #runnable() {
    const now = this.clock.now(); const timers = new Map(this.state.tx.entries('timers'));
    return this.state.allCtx().filter((rc) => {
      const t = timers.get(rc.runId);
      if (rc.state === 'QUEUED') return !t || t.wakeAt <= now;
      if (rc.state === 'RUNNING') return !this.leases.isHeld(`run:${rc.runId}`); // owner died: lease expired
      return false;
    }).sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.runId.localeCompare(b.runId))).map((r) => r.runId);
  }
  #fireTimers() {
    let p = false; const now = this.clock.now();
    for (const [runId, t] of this.state.tx.entries('timers')) {
      if (t.wakeAt > now) continue;
      const rc = this.state.ctx(runId); this.state.tx.tx((x) => x.del('timers', runId)); p = true;
      if (t.reason === 'wait_timeout' && rc && rc.state === 'WAITING_EXTERNAL' && rc.pending?.kind === 'signal') this.#finishCancelled(rc, 'wait_timeout');
    }
    return p;
  }
  #checkApprovals() {
    let p = false;
    for (const rc of this.state.allCtx().filter((r) => r.state === 'WAITING_APPROVAL')) {
      const ap = this.gateway.getApproval(rc.pending.approvalId); const st = ap?.state;
      if (st === 'approved') { rc.state = 'QUEUED'; rc.pending = { ...rc.pending, approved: true }; this.state.commitRun(rc); this.state.emit({ eventType: 'approval.granted', tenantId: rc.tenantId, correlationId: rc.correlationId, runId: rc.runId, summary: `approval ${ap.id} approved; resuming ${rc.workflowId} v${rc.definitionVersion}` }); p = true; }
      else if (st === 'rejected' || st === 'expired' || !ap) { this.#settleApprovalDenied(rc, st || 'missing'); p = true; }
    }
    return p;
  }
  #settleApprovalDenied(rc, why) {
    const sr = rc.steps.find((s) => s.pathIndex === rc.cursor);
    if (sr) { sr.status = 'FAILED'; sr.errorCode = 'POLICY_DENIED'; sr.errorClass = 'POLICY_DENIED'; sr.endedAt = this.clock.iso(); }
    rc.state = 'FAILED'; rc.pending = null; this.state.commitRun(rc);
    this.state.emit({ eventType: 'workflow.failed', tenantId: rc.tenantId, correlationId: rc.correlationId, runId: rc.runId, summary: `approval ${why}: ${rc.currentStep} not executed (POLICY_DENIED)` });
  }

  #commit(rc, lease) { this.leases.assert(lease); this.state.commitRun(rc); }

  /** Claim the run (lease+fence) and drive it until it waits, fails or finishes. */
  async advance(runId) {
    const lease = this.leases.claim(`run:${runId}`, this.workerId, this.leaseTtlMs); if (!lease) return false;
    let progressed = false;
    try {
      const rc = this.state.ctx(runId);
      if (!rc || TERMINAL.has(rc.state) || !['QUEUED', 'RUNNING'].includes(rc.state)) return false;
      const def = this.definition(rc.workflowId, rc.definitionVersion); // PINNED version, never "latest"
      if (rc.state === 'RUNNING') this.state.emit({ eventType: 'run.recovered', tenantId: rc.tenantId, correlationId: rc.correlationId, runId, summary: `lease expired; fence=${lease.fence}; resuming at ${rc.currentStep}` });
      for (;;) {
        this.leases.renew(lease, this.leaseTtlMs);
        if (this.state.tx.has('cancels', runId)) { this.#finishCancelled(rc, this.state.tx.get('cancels', runId).reason, lease); return true; }
        if (rc.cursor >= rc.path.length) {
          rc.state = 'SUCCEEDED'; rc.currentStep = null; rc.pending = null; this.#commit(rc, lease); progressed = true;
          this.state.emit({ eventType: 'workflow.succeeded', tenantId: rc.tenantId, correlationId: rc.correlationId, runId, summary: `${rc.workflowId} succeeded` });
          break;
        }
        const r = await this.#runStep(rc, def, rc.path[rc.cursor], lease); progressed = true;
        if (r !== 'continue') break;
      }
    } catch (e) {
      if (e instanceof FencedError) { this.state.emit({ eventType: 'run.fenced', tenantId: 'system', correlationId: runId, runId, summary: e.message }); return progressed; }
      throw e;
    } finally { this.leases.release(lease); }
    return progressed;
  }

  // ---- one step -----------------------------------------------------------------------------------------------------
  async #runStep(rc, def, stepId, lease) {
    const spec = def.byId[stepId]; const wf = this.workflows.get(rc.workflowId); const binding = wf?.bindings[stepId] ?? {};
    const retry = retryPolicyOf(def.spec);
    let sr = rc.steps.find((s) => s.pathIndex === rc.cursor); const wasRunning = !!sr && sr.status === 'RUNNING';
    if (!sr) { sr = { stepId, pathIndex: rc.cursor, status: 'RUNNING', attempt: 1, idempotencyKey: this.#requestId(rc, stepId), resultRef: null, errorCode: null, startedAt: this.clock.iso(), endedAt: null }; rc.steps.push(sr); }
    else if (sr.status === 'FAILED') { sr.attempt += 1; sr.status = 'RUNNING'; sr.endedAt = null; }
    else sr.status = 'RUNNING';
    const approvalId = rc.pending?.kind === 'approval' && rc.pending.approved ? rc.pending.approvalId : null;
    const signal = rc.signals[stepId];
    rc.state = 'RUNNING'; rc.currentStep = stepId; if (!approvalId && rc.pending?.kind !== 'signal') rc.pending = null;
    this.#commit(rc, lease); // CHECKPOINT BEFORE the side effect
    await this.faults('step.before', { runId: rc.runId, stepId, toolId: spec.tool });
    const api = this.#api(rc, spec, sr, lease);
    api.signal = signal; api.recovered = wasRunning; api.waitSeconds = def.spec.timeout?.customer_confirmation_seconds ?? 900;
    let out;
    try { out = await this.#execute(rc, spec, binding, sr, api, approvalId, retry); } catch (e) {
      if (e instanceof FencedError) throw e;
      if (e && e.name === 'SimulatedCrash') throw e;
      out = e instanceof StepError ? { kind: 'error', cls: e.cls, code: e.code, detail: e.detail } : { kind: 'error', cls: 'PERMANENT', code: 'STEP_EXCEPTION', detail: String(e?.message || e).slice(0, 200) };
    }
    await this.faults('step.after_effect', { runId: rc.runId, stepId, toolId: spec.tool }); // effect happened, AFTER checkpoint did not
    return this.#settle(rc, spec, sr, out, lease, binding, retry);
  }

  async #execute(rc, spec, binding, sr, api, approvalId, retry) {
    // 1. non-tool steps
    if (!spec.tool) {
      if (binding.agent) return this.#executeAgent(rc, spec, binding, api);
      if (binding.wait || (spec.approval === 'customer' && !binding.run)) {
        const w = { signal: 'customer_confirmed', timeoutSeconds: api.waitSeconds, ...(binding.wait ?? {}) };
        if (api.signal === undefined) return { kind: 'wait', signal: w.signal, timeoutSeconds: w.timeoutSeconds };
        const d = binding.onSignal ? await binding.onSignal(api, api.signal) : {};
        return { kind: 'ok', result: { signal: api.signal }, directive: d ?? {} };
      }
      if (binding.run) {
        const d = await binding.run(api);
        if (d?.wait) return { kind: 'wait', ...d.wait };
        return { kind: 'ok', result: d?.result ?? { ok: true }, directive: d ?? {} };
      }
      return { kind: 'ok', result: { passthrough: true }, directive: {} };
    }
    // 2. tool steps always go through the gateway
    const input = binding.input(api);
    if (rc.manual?.[spec.id]) { const m = rc.manual[spec.id]; delete rc.manual[spec.id]; return this.#afterTool(rc, spec, binding, api, m, { reconciled: true, manual: true }); } // operator-supplied result (eba runs reconcile --outcome found)
    if (api.recovered && binding.reconcile) { // crash recovery: inspect external state first when the binding knows how
      const f = await binding.reconcile(api, input);
      if (f?.found) return this.#afterTool(rc, spec, binding, api, f.result, { reconciled: true });
    }
    let resp = await this.#call(rc, spec.actor, spec.tool, input, approvalId);
    if (resp.decision === 'REQUIRE_APPROVAL') return { kind: 'approval', approval: resp.approval, reasonCode: resp.reasonCode };
    let tries = 0;
    for (;;) {
      if (resp.ok && resp.reasonCode !== 'VERIFICATION_FAILED') break;
      const c = resp.reasonCode === 'VERIFICATION_FAILED' ? { cls: 'UNKNOWN_OUTCOME', code: 'VERIFICATION_FAILED', detail: resp.detail } : classify(resp, binding.errorMap);
      if (c.cls !== 'UNKNOWN_OUTCOME' || c.code === 'VERIFICATION_FAILED') return { kind: 'error', ...c };
      const max = retry.byClass.UNKNOWN_OUTCOME.maxAttempts ?? 2;
      if (binding.reconcile) { const f = await binding.reconcile(api, input); if (f?.found) return this.#afterTool(rc, spec, binding, api, f.result, { reconciled: true }); }
      if ((tries += 1) >= max) return { kind: 'error', ...c };
      resp = await this.#call(rc, spec.actor, spec.tool, input, approvalId); // same idempotency key: gateway looks up first, then executes at most once
      if (resp.decision === 'REQUIRE_APPROVAL') return { kind: 'approval', approval: resp.approval, reasonCode: resp.reasonCode };
    }
    return this.#afterTool(rc, spec, binding, api, resp.result, { reconciled: !!resp.reconciled, replayed: !!resp.replayed, cost: this.costs[spec.tool] || 0 });
  }

  async #afterTool(rc, spec, binding, api, result, meta) {
    const bad = binding.check ? binding.check(api, result) : null;
    if (bad) return { kind: 'error', cls: 'UNKNOWN_OUTCOME', code: 'VERIFICATION_FAILED', detail: String(bad) };
    const directive = binding.after ? (await binding.after(api, result)) ?? {} : {};
    if (directive.wait) return { kind: 'wait', ...directive.wait, result, directive };
    return { kind: 'ok', result, directive, meta };
  }

  async #executeAgent(rc, spec, binding, api) {
    if (!this.agentRunner) return { kind: 'error', cls: 'PERMANENT', code: 'NO_AGENT_RUNNER', detail: 'binding.agent needs Runtime option agentRunner' };
    const r = await this.agentRunner({ runtime: this, rc, spec, binding, api });
    if (r.usage) { rc.usage.tokensIn += r.usage.tokensIn || 0; rc.usage.tokensOut += r.usage.tokensOut || 0; rc.usage.estimated = rc.usage.estimated || r.usage.estimated !== false; rc.cost.minor += r.usage.costMinor || 0; }
    if (!r.ok) return { kind: 'error', cls: r.cls || 'PERMANENT', code: r.code || 'AGENT_FAILED', detail: r.detail };
    const directive = binding.agent.onResult ? (await binding.agent.onResult(api, r)) ?? {} : {};
    return { kind: 'ok', result: r.result ?? { text: r.text }, directive };
  }

  // ---- settle ---------------------------------------------------------------------------------------------------------
  #settle(rc, spec, sr, out, lease, binding, retry) {
    const base = { tenantId: rc.tenantId, correlationId: rc.correlationId, runId: rc.runId };
    const now = this.clock.iso();
    if (out.kind === 'ok') {
      sr.resultRef = this.state.putResult(rc.runId, sr.stepId, sr.attempt, out.result); sr.status = 'SUCCEEDED'; sr.errorCode = null; sr.endedAt = now;
      rc.resultRefs[sr.stepId] = sr.resultRef; delete rc.signals[sr.stepId];
      if (rc.pending?.kind === 'approval' || rc.pending?.kind === 'signal') rc.pending = null;
      rc.cost.minor += out.meta?.cost || 0;
      const d = out.directive || {};
      if (d.vars) Object.assign(rc.vars, d.vars);
      if (d.end) rc.cursor = rc.path.length;
      else if (d.jump) { rc.path = [...rc.path.slice(0, rc.cursor + 1), ...d.jump]; rc.cursor += 1; }
      else rc.cursor += 1;
      rc.currentStep = rc.path[rc.cursor] ?? null;
      this.#commit(rc, lease); // CHECKPOINT AFTER
      this.state.emit({ ...base, eventType: 'step.succeeded', summary: `${sr.stepId}${spec.tool ? ` via ${spec.tool}` : ''}${out.meta?.reconciled ? ' (reconciled)' : ''}${out.meta?.replayed ? ' (idempotent replay)' : ''}` });
      for (const ev of d.events || []) this.state.emit({ ...base, eventType: ev.eventType, payload: ev.payload, summary: ev.summary });
      return 'continue';
    }
    if (out.kind === 'wait') {
      sr.status = 'WAITING_EXTERNAL'; rc.state = 'WAITING_EXTERNAL'; rc.pending = { kind: 'signal', name: out.signal, stepId: sr.stepId };
      if (out.directive?.vars) Object.assign(rc.vars, out.directive.vars);
      if (out.timeoutSeconds) this.state.tx.tx((t) => t.put('timers', rc.runId, { runId: rc.runId, wakeAt: this.clock.now() + out.timeoutSeconds * 1000, reason: 'wait_timeout' }));
      this.#commit(rc, lease); this.state.emit({ ...base, eventType: 'run.waiting_external', summary: `${sr.stepId} waits for signal ${out.signal}` });
      return 'stop';
    }
    if (out.kind === 'approval') {
      sr.status = 'WAITING_APPROVAL'; rc.state = 'WAITING_APPROVAL';
      rc.pending = { kind: 'approval', approvalId: out.approval.id, stepId: sr.stepId, definitionVersion: rc.definitionVersion, reasonCode: out.reasonCode, expiresAt: out.approval.expiresAt, approved: false };
      this.#commit(rc, lease);
      this.state.emit({ ...base, eventType: 'approval.requested', summary: `${sr.stepId} needs approval ${out.approval.id} (${out.reasonCode}) pinned to ${rc.workflowId} v${rc.definitionVersion}` });
      return 'stop';
    }
    return this.#settleError(rc, spec, sr, out, lease, binding, retry);
  }

  #settleError(rc, spec, sr, out, lease, binding, retry) {
    const base = { tenantId: rc.tenantId, correlationId: rc.correlationId, runId: rc.runId };
    const { cls, code } = out; const policy = retry.byClass[cls] || { action: 'stop' };
    sr.errorCode = code; sr.errorClass = cls; sr.endedAt = this.clock.iso();
    const branch = binding.onError ? binding.onError(this.#api(rc, spec, sr), { cls, code }) : null;
    if (branch?.jump) { // workflow-defined recovery branch (e.g. quote expired -> re-quote and re-confirm), not an engine retry
      sr.status = 'FAILED'; if (branch.vars) Object.assign(rc.vars, branch.vars);
      rc.path = [...rc.path.slice(0, rc.cursor + 1), ...branch.jump]; rc.cursor += 1; rc.currentStep = rc.path[rc.cursor] ?? null; this.#commit(rc, lease);
      this.state.emit({ ...base, eventType: 'step.branched', summary: `${sr.stepId}: ${cls}/${code} -> ${branch.jump[0]}` }); return 'continue';
    }
    const note = `${sr.stepId}: ${cls}/${code}${out.detail ? ` (${out.detail})` : ''} attempt ${sr.attempt}`;
    if (binding.bestEffort && cls !== 'AUTH_REVOKED') { // e.g. CRM update: failure must not undo a confirmed booking; recorded for reconcile
      sr.status = 'FAILED'; rc.cursor += 1; rc.currentStep = rc.path[rc.cursor] ?? null; this.#commit(rc, lease);
      this.state.emit({ ...base, eventType: 'step.failed_non_fatal', summary: note }); return 'continue';
    }
    if ((cls === 'TRANSIENT' || cls === 'RATE_LIMIT') && sr.attempt < (policy.maxAttempts ?? 1)) {
      const delay = backoffMs(sr.attempt, retry.backoff, this.rng, out.retryAfterMs ?? null);
      sr.status = 'FAILED'; rc.state = 'QUEUED';
      this.state.tx.tx((t) => t.put('timers', rc.runId, { runId: rc.runId, wakeAt: this.clock.now() + delay, reason: 'retry' }));
      this.#commit(rc, lease); this.state.emit({ ...base, eventType: 'step.retry_scheduled', summary: `${note}; retry in ${delay}ms` }); return 'stop';
    }
    if (cls === 'AUTH_REVOKED') { // pause: needs a human to restore access; no retry storm
      sr.status = 'WAITING_EXTERNAL'; rc.state = 'WAITING_EXTERNAL'; rc.pending = { kind: 'credential', stepId: sr.stepId }; this.#commit(rc, lease);
      this.state.emit({ ...base, eventType: 'workflow.paused', summary: note }); return 'stop';
    }
    if (cls === 'UNKNOWN_OUTCOME') {
      sr.status = 'NEEDS_RECONCILIATION'; rc.state = 'NEEDS_RECONCILIATION'; rc.pending = { kind: 'reconcile', stepId: sr.stepId }; this.#commit(rc, lease);
      this.state.deadLetter({ kind: 'run', runId: rc.runId, tenantId: rc.tenantId, errorClass: cls, reason: note });
      this.state.emit({ ...base, eventType: 'workflow.needs_reconciliation', summary: note }); return 'stop';
    }
    sr.status = 'FAILED'; rc.state = 'FAILED'; rc.pending = null; this.#commit(rc, lease);
    if (cls === 'PERMANENT' || cls === 'TRANSIENT' || cls === 'RATE_LIMIT') this.state.deadLetter({ kind: 'run', runId: rc.runId, tenantId: rc.tenantId, errorClass: cls, reason: cls === 'PERMANENT' ? `handoff required: ${note}` : `retries exhausted: ${note}` });
    this.state.emit({ ...base, eventType: 'workflow.failed', summary: note });
    return 'stop';
  }

  // ---- cancel / signal --------------------------------------------------------------------------------------------------
  /** Cancel never deletes audit: it appends a CANCELLED record + event. Write steps that already ran are listed for business compensation. */
  cancel(runId, reason = 'operator') {
    const rc = this.state.ctx(runId); if (!rc) throw new Error(`unknown run ${runId}`);
    if (TERMINAL.has(rc.state)) return { runId, state: rc.state, changed: false };
    this.state.tx.tx((t) => t.put('cancels', runId, { reason, at: this.clock.iso() }));
    const lease = this.leases.isHeld(`run:${runId}`) ? null : this.leases.claim(`run:${runId}`, this.workerId, this.leaseTtlMs);
    if (lease) { try { this.#finishCancelled(this.state.ctx(runId), reason, lease); } finally { this.leases.release(lease); } return { runId, state: 'CANCELLED', changed: true }; }
    return { runId, state: rc.state, changed: false, pendingCancel: true }; // the live owner will honour it at the next step boundary
  }
  #finishCancelled(rc, reason, lease = null) { finishCancelled({ state: this.state, clock: this.clock, manifests: this.manifests }, rc, reason, lease, this.leases); }

  /** Deliver an external signal (customer replied, payment confirmed). `signalId` makes redelivery harmless. */
  signal(runId, name, payload = {}, { signalId = null } = {}) {
    const rc = this.state.ctx(runId); if (!rc) throw new Error(`unknown run ${runId}`);
    if (rc.state !== 'WAITING_EXTERNAL' || rc.pending?.kind !== 'signal' || rc.pending.name !== name) return { delivered: false, reason: `run is ${rc.state}` };
    if (signalId) { if (this.state.tx.has('signals_seen', `${runId}|${signalId}`)) return { delivered: false, reason: 'duplicate_signal' }; this.state.tx.tx((t) => t.put('signals_seen', `${runId}|${signalId}`, { at: this.clock.iso() })); }
    rc.signals[rc.pending.stepId] = payload; rc.state = 'QUEUED'; this.state.tx.tx((t) => t.del('timers', runId));
    this.state.commitRun(rc);
    this.state.emit({ tenantId: rc.tenantId, correlationId: rc.correlationId, runId, eventType: 'run.signalled', summary: `signal ${name} -> ${rc.pending.stepId}` });
    return { delivered: true };
  }
  findWaiting({ tenantId, signal, match }) {
    return this.state.allCtx().filter((rc) => rc.tenantId === tenantId && rc.state === 'WAITING_EXTERNAL' && rc.pending?.name === signal && (!match || match(rc)));
  }

  // ---- helpers --------------------------------------------------------------------------------------------------------
  #requestId(rc, stepId, suffix = '') { return `req-${short(`${rc.tenantId}|${rc.runId}|${stepId}|${rc.path.slice(0, rc.cursor + 1).filter((x) => x === stepId).length}${suffix ? `|${suffix}` : ''}`, 20)}`; }
  isWrite(toolId) { return WRITE_EFFECTS.has(this.manifests.get(toolId)?.side_effect); }

  async #call(rc, actorRole, toolId, input, approvalId = null) {
    const token = this.tokenFor(rc.tenantId, actorRole ?? 'reception');
    try { return await this.gateway.invoke({ token, toolId, input, approvalId: approvalId || undefined, correlationId: rc.correlationId }); }
    catch (e) {
      if (e && e.name === 'SimulatedCrash') throw e;
      return { ok: false, decision: 'ALLOW', reasonCode: this.isWrite(toolId) ? 'CONNECTOR_TIMEOUT' : 'CONNECTOR_ERROR', error: { code: 'GATEWAY_EXCEPTION', message: String(e?.message || e), outcomeUnknown: this.isWrite(toolId) } };
    }
  }

  /** The API a step binding sees. It carries NO tokens, no gateway handle, no clock mutation. */
  #api(rc, spec, sr) {
    const self = this;
    return {
      runId: rc.runId, tenantId: rc.tenantId, workflowId: rc.workflowId, input: rc.input, vars: rc.vars, step: spec, correlationId: rc.correlationId,
      now: () => self.clock.now(), iso: () => self.clock.iso(),
      result: (stepId) => (rc.resultRefs[stepId] ? self.state.result(rc.resultRefs[stepId]) : undefined),
      requestId: (stepId = spec.id, suffix = '') => self.#requestId(rc, stepId, suffix),
      pathFrom: (stepId) => { const i = rc.path.indexOf(stepId); return i < 0 ? [] : rc.path.slice(i); },
      /** Extra gateway call from a hook (e.g. message to the guest). Must use a deterministic requestId so a re-run is idempotent. */
      async call(toolId, input, { actor = spec.actor } = {}) {
        const resp = await self.#call(rc, actor, toolId, input);
        if (resp.decision === 'REQUIRE_APPROVAL') throw new StepError('POLICY_DENIED', 'APPROVAL_NOT_SUPPORTED_HERE', toolId);
        if (!resp.ok) { const c = classify(resp); throw new StepError(c.cls, c.code, c.detail); }
        return resp.result;
      },
      emit: (eventType, payload, summary) => self.state.emit({ eventType, tenantId: rc.tenantId, correlationId: rc.correlationId, runId: rc.runId, payload, summary }),
      sr,
    };
  }
}
export const createRuntime = (o) => new Runtime(o);
export { scrub };
