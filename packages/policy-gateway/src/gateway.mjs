// EBA Policy Gateway (master doc ch.17 M03). Every tool call goes through `invoke`:
//  authenticate -> kill switch -> tool/manifest/pin/canary -> tenant-claim + untrusted-origin -> schema -> scopes ->
//  ownership -> rules (consent/opt-out, risk) -> idempotency lookup -> dry-run -> approval -> budget/rate ->
//  RESERVE (approval consumed + budget + idempotency, synchronously before the first await) -> execute -> verify -> audit.
import { hashPayload, clone, isThenable, SystemClock, ConnectorError, GatewayError, sha256 } from './util.mjs';
import { redact, redactString } from './redact.mjs';
import { validate } from './schema.mjs';
import { PolicySet } from './policy.mjs';
import { AuditLog } from './audit.mjs';
import { MemoryStore } from './store.mjs';
import { TokenAuthenticator } from './auth.mjs';
import { ConsentRegistry } from './consent.mjs';

const SIDE = new Set(['write', 'financial', 'external-message']);
const KILL_SCOPES = new Set(['tenant', 'agent', 'tool']);
export const DEFAULT_APPROVER_ROLES = Object.freeze({ R2: ['owner', 'manager', 'admin', 'supervisor'], R3: ['owner', 'manager', 'admin'] });

export const defaultReconcilers = {
  'pms.reservation_create': { lookup: 'pms.reservation_get', input: (i) => ({ requestId: i.requestId }), done: (r) => !!r.reservationId },
  'pms.cancel_apply': { lookup: 'pms.reservation_get', input: (i) => ({ reservationId: i.reservationId }), done: (r) => r.status === 'cancelled' },
};
export const defaultVerifiers = {
  'pms.reservation_create': (input, r) => (r.reservationId && r.status === 'confirmed' && r.totalMinor === input.expectedTotalMinor ? null : 'reservation not confirmed or total differs from quote'),
  'pms.cancel_apply': (input, r) => (r.status === 'cancelled' ? null : 'reservation not cancelled'),
};
/** Fact providers derive rule facts from the validated payload and trusted lookups ONLY (never from free text). */
export const defaultFactProviders = {
  'pms.cancel_apply': ({ input }) => ({ cancel_preview: { fee: input.expectedFeeMinor, refund_amount: input.expectedRefundMinor } }),
  'pms.change_apply': ({ input }) => ({ change_preview: { price_delta: input.expectedPriceDeltaMinor } }),
  'inbox.message_send': async ({ input, tenantId, consent }) => {
    const message_type = input.purpose === 'followup' ? 'follow_up' : input.purpose;
    let st = 'unknown';
    if (!['transactional', 'service'].includes(input.purpose) && input.guestRef && consent) { st = consent.status(tenantId, input.guestRef, message_type); if (isThenable(st)) st = await st; }
    return { message_type, recipient: { opted_out: st === 'opted_out', consent: st } };
  },
};
const resourceRef = (i) => i.reservationId || i.draftId || i.conversationId || i.quoteId || i.contactId || i.leadId || i.postId || null;
const findKey = (o, re, out = [], d = 0) => { if (o && typeof o === 'object' && d < 30) for (const [k, v] of Object.entries(o)) { if (re.test(k)) out.push(v); findKey(v, re, out, d + 1); } return out; };
const pad = (n, w = 4) => String(n).padStart(w, '0');

/**
 * @param {object} o
 * @param {Map|object|Array} o.manifests  tool manifests (a Map is read LIVE, never copied)
 * @param {object} o.policies             parsed policies/*.yaml keyed by file name (default-deny required)
 * @param {import('./registry.mjs').ConnectorRegistry} o.connectors
 * @param {{now():number, iso():string}} [o.clock]
 * @param {object} [o.store]              MemoryStore (default) | FileStore
 * @param {object} [o.authenticator]      default TokenAuthenticator (issueToken/revokeToken exposed on the gateway)
 * @param {object} [o.consent]            {status(tenantId, guestRef, purpose)} default ConsentRegistry
 * @param {object} [o.ownership]          {check({tenantId,actorId,toolId,resourceRef,input}) -> true|false|'unknown'} or function
 */
export function createGateway(o) {
  const { manifests: manifestsIn, policies, connectors, clock = new SystemClock(), costs = {}, budgets = {} } = o;
  const policy = new PolicySet(policies); // throws POLICY_MISSING (fails closed)
  if (!connectors || typeof connectors.invoke !== 'function') throw new GatewayError('CONNECTORS_MISSING', 'a ConnectorRegistry is required');
  const manifests = manifestsIn instanceof Map ? manifestsIn : new Map((Array.isArray(manifestsIn) ? manifestsIn : Object.values(manifestsIn || {})).map((m) => [m.id, m]));
  const store = o.store ?? new MemoryStore();
  const auth = o.authenticator ?? new TokenAuthenticator({ clock, tokenFactory: o.tokenFactory });
  const consent = o.consent ?? new ConsentRegistry({ clock, collection: store.collection('consent') });
  const ownership = o.ownership ?? null;
  const factProviders = { ...defaultFactProviders, ...(o.factProviders || {}) };
  const verifiers = { ...defaultVerifiers, ...(o.verifiers || {}) };
  const reconcilers = { ...defaultReconcilers, ...(o.reconcilers || {}) };
  const approverRoles = o.approverRoles === undefined ? DEFAULT_APPROVER_ROLES : o.approverRoles; // null disables role checks
  const approvalExpiry = o.approvalExpiry || {};
  const rateLimit = o.rateLimit ?? 'manifest'; const strictFacts = !!o.strictFacts; const enforceTimeout = o.enforceTimeout ?? true;
  const validateOutput = o.validateOutput ?? 'off'; const persistResults = o.persistResults ?? true;
  const policyVersion = policy.version;

  const audit = new AuditLog({ clock, collection: store.collection('audit'), strict: o.strictAudit ?? true });
  const apprCol = store.collection('approvals'); const invCol = store.collection('invocations'); const ctlCol = store.collection('controls');
  const budCol = store.collection('budget'); const incCol = store.collection('incidents');
  const approvals = new Map(apprCol.entries()); const invs = new Map(invCol.entries());
  const spent = new Map(budCol.entries());
  for (const t of Object.keys(budgets)) if (!spent.has(t)) spent.set(t, 0);
  const inflight = new Map(); const queue = []; const windows = new Map(); const logs = [];
  const maxId = (keys, re) => [...keys].reduce((m, k) => Math.max(m, Number(re.exec(k)?.[1] ?? 0)), 0);
  const seq = { appr: maxId(approvals.keys(), /^apr-(\d+)$/), inv: maxId([...invs.values()].map((e) => e.id), /^inv-(\d+)$/), corr: 0, task: 0 };

  const log = (level, msg, obj) => { logs.push(redactString(`${level} ${msg} ${JSON.stringify(redact(obj || {}))}`)); if (logs.length > 20000) logs.splice(0, 5000); };
  const saveInv = (key) => invCol.put(key, invs.get(key));
  const saveAppr = (a) => apprCol.put(a.id, a);

  // crash recovery: an invocation that was in flight when the process died has an UNKNOWN outcome -> reconcile before any retry
  for (const [key, e] of invs) if (e.state === 'in_progress') {
    e.state = 'unknown'; e.wasUnknown = true; saveInv(key);
    audit.append({ eventType: 'recovery.marked_unknown', tenantId: e.tenantId, toolId: e.toolId, policyVersion, decision: 'ALLOW', outcome: 'unknown', payloadDigest: e.inputHash });
  }
  for (const w of store.recovery || []) audit.append({ eventType: 'store.recovered_torn_write', tenantId: null, toolId: null, policyVersion, decision: 'ALLOW', outcome: 'recovered', detail: `${w.collection}:${w.truncatedBytes}` });

  // ------------------------------------------------------------------ controls (kill switch, dry-run, suspension, pin, canary)
  const ctl = (kind, scope, id) => `${kind}|${scope}|${id}`;
  function control(kind, scope, id, on = true) {
    if (!KILL_SCOPES.has(scope)) throw new GatewayError('BAD_SCOPE', `scope must be one of tenant|agent|tool`);
    const k = ctl(kind, scope, id);
    if (on) { ctlCol.put(k, { at: clock.iso() }); audit.append({ eventType: `control.${kind}.set`, tenantId: scope === 'tenant' ? id : null, toolId: scope === 'tool' ? id : null, actorId: scope === 'agent' ? id : null, policyVersion, decision: 'ALLOW', outcome: 'set', detail: `${scope}:${id}` }); } else { ctlCol.del(k); audit.append({ eventType: `control.${kind}.cleared`, tenantId: scope === 'tenant' ? id : null, policyVersion, decision: 'ALLOW', outcome: 'cleared', detail: `${scope}:${id}` }); }
  }
  const isOn = (kind, tenantId, actorId, toolId) => ctlCol.has(ctl(kind, 'tenant', tenantId)) || ctlCol.has(ctl(kind, 'agent', actorId)) || ctlCol.has(ctl(kind, 'tool', toolId));
  const canaryBucket = (tenantId, toolId) => parseInt(sha256(`${tenantId}|${toolId}`).slice(0, 8), 16) % 100;

  // ------------------------------------------------------------------ audit-writing response helper
  function respond(ctx, r) {
    const out = { ok: false, decision: 'DENY', policyVersion, correlationId: ctx.correlationId, ...r };
    audit.append({
      eventType: r.eventType || 'tool.invoke', tenantId: ctx.tenantId ?? null, actorId: ctx.actorId ?? null, toolId: ctx.toolId, resourceRef: resourceRef(ctx.input && typeof ctx.input === 'object' ? ctx.input : {}),
      correlationId: ctx.correlationId, traceId: 'trace-' + ctx.correlationId, policyVersion, decision: out.decision, reasonCode: out.reasonCode || null, detail: out.detail || null,
      outcome: r.outcome || (out.ok ? 'executed' : 'blocked'), payloadDigest: ctx.input ? hashPayload(ctx.input) : null, payloadRedacted: ctx.input ? redact(ctx.input) : null,
      approvalId: ctx.approvalId || null, ruleId: r.ruleId || null, replayed: !!r.replayed, reconciled: !!r.reconciled,
    });
    log(out.ok ? 'info' : 'warn', `${ctx.toolId} ${out.decision} ${out.reasonCode || ''}`, { tenantId: ctx.tenantId, input: ctx.input });
    delete out.eventType; delete out.outcome; return out;
  }
  const deny = (ctx, reasonCode, extra = {}) => respond(ctx, { decision: 'DENY', reasonCode, ...extra });

  // ------------------------------------------------------------------ approvals
  const actionHash = (m, tenantId, actorId, input) => hashPayload({ canonical_payload: input, tool_id: m.id, tenant_id: tenantId, actor: actorId, policy_version: policyVersion, scope: [...(m.scopes || [])].sort() });
  /** @returns {string|null} null = usable; otherwise the rejection detail */
  function checkApproval(ctx, m, hash, entry) {
    const a = approvals.get(ctx.approvalId);
    if (!a) return 'not_found';
    if (a.tenantId !== ctx.tenantId) return 'tenant_mismatch';
    if (a.actorId !== ctx.actorId) return 'actor_mismatch';
    if (a.toolId !== m.id) return 'tool_mismatch';
    if (a.state === 'consumed') return entry && entry.approvalId === a.id && entry.inputHash === ctx.inputHash ? null : 'replay';
    if (a.state !== 'approved') return a.state === 'rejected' ? 'rejected' : 'not_approved';
    if (clock.now() >= Date.parse(a.expiresAt)) return 'expired';
    if (a.policyVersion !== policyVersion) return 'policy_version_changed';
    if (a.actionHash !== hash) return 'payload_mismatch';
    return null;
  }
  function requestApproval(ctx, m, hash, risk, reasonCode, req) {
    const { tenantId, actorId, input } = ctx;
    let a = [...approvals.values()].find((x) => x.tenantId === tenantId && x.actorId === actorId && x.actionHash === hash && x.state === 'pending' && clock.now() < Date.parse(x.expiresAt));
    if (!a) {
      let exp = clock.now() + policy.ttlSeconds * 1000;
      const caps = [req.validUntil, approvalExpiry[m.id]?.(input)].filter(Boolean).map((x) => Date.parse(x)).filter((x) => Number.isFinite(x));
      for (const c of caps) exp = Math.min(exp, c);
      seq.appr += 1;
      a = { id: `apr-${pad(seq.appr)}`, tenantId, actorId, toolId: m.id, actionHash: hash, state: 'pending', riskLevel: risk, reasonCode, payloadRedacted: redact(input), requestedBy: actorId, approvedBy: null, createdAt: clock.iso(), expiresAt: new Date(exp).toISOString(), policyVersion };
      approvals.set(a.id, a); saveAppr(a);
    }
    return a;
  }
  const publicApproval = (a) => ({ id: a.id, tenantId: a.tenantId, toolId: a.toolId, state: a.state, riskLevel: a.riskLevel, reasonCode: a.reasonCode, actionHash: a.actionHash, payloadRedacted: clone(a.payloadRedacted), requestedBy: a.requestedBy, approvedBy: a.approvedBy, createdAt: a.createdAt, expiresAt: a.expiresAt });

  function decideApproval(approvalId, approverToken, approve, reason) {
    const a = approvals.get(approvalId);
    const ctx = { toolId: a ? a.toolId : 'approval', input: null, correlationId: `corr-${pad(++seq.corr)}` };
    const au = auth.authenticate(approverToken);
    if (au.status !== 'ok') return deny(ctx, 'CREDENTIAL_REVOKED', { eventType: 'approval.denied' });
    const ap = au.principal; ctx.tenantId = ap.tenantId; ctx.actorId = ap.actorId;
    if (!a || a.tenantId !== ap.tenantId) return deny(ctx, 'APPROVAL_INVALID', { detail: 'not_found_for_tenant', eventType: 'approval.denied' });
    if (!ap.scopes.includes('approval.grant')) return deny(ctx, 'SCOPE_MISSING', { detail: 'approval.grant', eventType: 'approval.denied' });
    if (ap.actorId === a.requestedBy) return deny(ctx, 'APPROVAL_INVALID', { detail: 'self_approval', eventType: 'approval.denied' });
    const roles = approverRoles && approverRoles[a.riskLevel];
    if (roles && !roles.includes(ap.role)) return deny(ctx, 'SCOPE_MISSING', { detail: `approver_role_insufficient_for_${a.riskLevel}`, eventType: 'approval.denied' });
    if (a.state !== 'pending') return deny(ctx, 'APPROVAL_INVALID', { detail: 'state_' + a.state, eventType: 'approval.denied' });
    if (clock.now() >= Date.parse(a.expiresAt)) { a.state = 'expired'; saveAppr(a); return deny(ctx, 'APPROVAL_INVALID', { detail: 'expired', eventType: 'approval.denied' }); }
    a.state = approve ? 'approved' : 'rejected'; a.approvedBy = ap.actorId; a.decidedAt = clock.iso(); if (!approve) a.rejectReason = redactString(reason || '');
    saveAppr(a);
    return respond(ctx, { ok: true, decision: 'ALLOW', reasonCode: approve ? 'APPROVAL_GRANTED' : 'APPROVAL_REJECTED', eventType: approve ? 'approval.granted' : 'approval.rejected', outcome: a.state });
  }

  // ------------------------------------------------------------------ connector call
  async function callConnector(m, cctx, toolId, input) {
    const ms = m.timeout_ms;
    if (!enforceTimeout || !ms) return connectors.invoke(toolId, cctx, input, m);
    const ac = new AbortController(); let timer;
    const to = new Promise((_, rej) => { timer = setTimeout(() => { ac.abort(); rej(new ConnectorError('TIMEOUT', `connector timeout after ${ms}ms`)); }, ms); if (timer.unref) timer.unref(); });
    try { return await Promise.race([connectors.invoke(toolId, { ...cctx, signal: ac.signal }, input, m), to]); } finally { clearTimeout(timer); }
  }

  // ------------------------------------------------------------------ the pipeline
  async function invoke(req) {
    const ctx = { toolId: req.toolId, input: req.input, approvalId: req.approvalId, correlationId: req.correlationId || `corr-${pad(++seq.corr)}` };
    // 1. authenticate; tenant comes from the token only
    const au = auth.authenticate(req.token);
    if (au.status === 'unknown') return deny(ctx, 'CREDENTIAL_REVOKED', { detail: 'unknown_credential', eventType: 'auth.denied' });
    if (au.status !== 'ok') { ctx.tenantId = au.principal.tenantId; ctx.actorId = au.principal.actorId; return deny(ctx, 'CREDENTIAL_REVOKED', { detail: au.status === 'expired' ? 'token_expired' : 'token_revoked', eventType: 'auth.denied' }); }
    const tk = au.principal; ctx.tenantId = tk.tenantId; ctx.actorId = tk.actorId; const { tenantId, actorId } = ctx;
    // 2. kill switch (tenant / agent / tool); evaluated at execution time so queued, not-yet-sent calls are blocked too
    if (isOn('kill', tenantId, actorId, req.toolId)) return deny(ctx, 'KILL_SWITCH_ACTIVE');
    // 3. default-deny: unknown tool, allowlist, live transport, suspended connector, version pin, canary
    const m = manifests.get(req.toolId);
    if (!m) return deny(ctx, 'TOOL_NOT_ALLOWED', { detail: 'unknown_tool' });
    if (tk.toolAllowlist && !tk.toolAllowlist.includes(m.id)) return deny(ctx, 'TOOL_NOT_ALLOWED', { detail: 'not_in_actor_allowlist' });
    if (SIDE.has(m.side_effect) && (m.transport !== 'mock' || m.live_writes_locked !== true)) return deny(ctx, 'LIVE_WRITES_LOCKED');
    if (ctlCol.has(`suspended|${tenantId}|${m.provider}`)) return deny(ctx, 'CREDENTIAL_REVOKED', { detail: 'connector_suspended' });
    const pin = ctlCol.get(`pin|tool|${m.id}`);
    if (pin && pin.version !== m.version) return deny(ctx, 'TOOL_NOT_ALLOWED', { detail: `version_pin_mismatch:${pin.version}` });
    const canary = ctlCol.get(`canary|tool|${m.id}`);
    if (canary && !(canary.tenants || []).includes(tenantId) && canaryBucket(tenantId, m.id) >= canary.percent) return deny(ctx, 'TOOL_NOT_ALLOWED', { detail: 'canary_excluded' });
    // 4. tenant in prompt/payload must equal tenant from token; untrusted origin never acts
    if (req.claimedTenant && req.claimedTenant !== tenantId) return deny(ctx, 'TENANT_MISMATCH', { detail: 'claimed_tenant' });
    const input = req.input;
    if (!input || typeof input !== 'object' || Array.isArray(input)) return deny(ctx, 'SCHEMA_INVALID', { detail: 'input must be an object' });
    if (findKey(input, /^(tenant_?id|tenant)$/i).some((v) => v !== tenantId)) return deny(ctx, 'TENANT_MISMATCH', { detail: 'tenant_in_payload' });
    if (req.origin === 'untrusted_content') return deny(ctx, 'UNTRUSTED_INSTRUCTION');
    // 5. schema
    const errs = validate(m.schema?.input, input);
    if (errs.length) return deny(ctx, 'SCHEMA_INVALID', { detail: errs.slice(0, 5).join('; ') });
    // 6. scopes (granted ONLY by the token; nothing in the payload can add one)
    const missing = (m.scopes || []).filter((s) => !tk.scopes.includes(s));
    if (missing.length) return deny(ctx, 'SCOPE_MISSING', { detail: missing.join(',') });
    // 7. resource ownership (only awaits when a resolver is configured and the call names a resource)
    const rref = resourceRef(input);
    if (ownership && rref) {
      let owned = (typeof ownership === 'function' ? ownership : (x) => ownership.check(x))({ tenantId, actorId, toolId: m.id, resourceRef: rref, input });
      if (isThenable(owned)) owned = await owned;
      if (owned !== true) return deny(ctx, 'OWNERSHIP_UNVERIFIED', { detail: owned === false ? 'resource_not_owned' : 'unverified' });
    }
    // 8. rules: consent/opt-out and conditional approval, then risk
    const isWrite = SIDE.has(m.side_effect);
    const dryRun = !!req.dryRun || isOn('dryrun', tenantId, actorId, m.id);
    let facts = { tenant_id: tenantId, actor_id: actorId, mode: dryRun ? 'dry_run' : 'live', tool: { id: m.id, side_effect: m.side_effect, risk_level: m.risk_level, provider: m.provider } };
    const fp = factProviders[m.id];
    if (fp) { let f = fp({ input, tenantId, actorId, manifest: m, consent }); if (isThenable(f)) f = await f; facts = { ...f, ...facts }; }
    const ev = policy.evaluate(m.id, facts, { strict: strictFacts });
    const denyRule = ev.matched.find((r) => r.decision === 'DENY');
    if (denyRule) return deny(ctx, denyRule.reasonCode, { ruleId: denyRule.id });
    const approvalRule = ev.matched.find((r) => r.decision === 'REQUIRE_APPROVAL');
    let risk = m.risk_level;
    if (policy.hasConditionalApproval(m.id)) risk = approvalRule && approvalRule.when.trim() !== 'always' ? 'R3' : risk === 'R3' && !approvalRule ? 'R2' : risk;
    const lv = policy.level(risk);
    if (!lv || lv.approval === 'forbidden') return deny(ctx, 'RISK_R4_FORBIDDEN');
    const needsApproval = lv.autonomous === false || !!approvalRule;
    ctx.inputHash = hashPayload(input);
    // 9. idempotency lookup (replays never re-execute, never re-approve, never re-charge budget)
    const idemField = m.idempotency?.field || 'requestId';
    const idemKey = isWrite && m.idempotency?.required && input[idemField] !== undefined ? `${tenantId}|${m.id}|${input[idemField]}` : null;
    const stored = idemKey ? invs.get(idemKey) : null;
    let entry = stored && stored.state !== 'failed' ? stored : null; // definitive failure: nothing was written, a corrected retry may reuse the key
    if (entry && entry.inputHash !== ctx.inputHash) return deny(ctx, 'IDEMPOTENCY_CONFLICT');
    if (entry && entry.state === 'succeeded') return respond(ctx, { ok: true, decision: 'ALLOW', reasonCode: 'IDEMPOTENT_REPLAY', result: entry.result === undefined ? null : clone(entry.result), resultUnavailable: entry.result === undefined, replayed: true });
    if (entry && entry.state === 'in_progress' && inflight.has(idemKey)) { const r = await inflight.get(idemKey); return { ...clone(r), replayed: true }; }
    // 10. dry-run
    if (isWrite && dryRun) return respond(ctx, { decision: 'DRY_RUN_ONLY', reasonCode: 'DRY_RUN', outcome: 'dry_run', wouldRequireApproval: needsApproval, risk });
    // 11. approval
    let approval = null;
    if (needsApproval) {
      const hash = actionHash(m, tenantId, actorId, input);
      if (!ctx.approvalId) {
        const reason = approvalRule?.reasonCode || 'APPROVAL_REQUIRED';
        const a = requestApproval(ctx, m, hash, risk, reason, req);
        return respond(ctx, { decision: 'REQUIRE_APPROVAL', reasonCode: reason, approval: { id: a.id, actionHash: a.actionHash, expiresAt: a.expiresAt, state: a.state }, expiresAt: a.expiresAt, outcome: 'pending_approval', eventType: 'approval.requested' });
      }
      const bad = checkApproval(ctx, m, hash, entry);
      if (bad) return deny(ctx, 'APPROVAL_INVALID', { detail: bad, eventType: 'approval.rejected_use' });
      approval = approvals.get(ctx.approvalId);
    }
    // 12. budget and rate limit
    const cost = costs[m.id] || 0; const tracked = budgets[tenantId] !== undefined && cost > 0 && !(entry && entry.charged); // a retry of an unknown outcome is not charged twice
    if (tracked && (spent.get(tenantId) ?? 0) + cost > budgets[tenantId]) return deny(ctx, 'BUDGET_EXCEEDED', { eventType: 'budget.exceeded' });
    const perMin = rateLimit === 'manifest' && m.rate_limit?.per_minute;
    let wkey = null;
    if (perMin) {
      wkey = `${tenantId}|${m.id}`; const w = (windows.get(wkey) || []).filter((t) => clock.now() - t < 60000); windows.set(wkey, w);
      if (w.length >= perMin) return deny(ctx, 'BUDGET_EXCEEDED', { detail: 'rate_limit', eventType: 'budget.exceeded' });
    }
    // 13. RESERVE: consume approval (single-use), budget and idempotency -- all synchronous, before the first await
    if (approval && approval.state !== 'consumed') { approval.state = 'consumed'; approval.consumedAt = clock.iso(); saveAppr(approval); }
    const charged = tracked; if (tracked) { spent.set(tenantId, spent.get(tenantId) + cost); budCol.put(tenantId, spent.get(tenantId)); }
    if (wkey) windows.get(wkey).push(clock.now());
    if (idemKey) {
      const prior = entry; // may be an `unknown` record being retried (reconcile first)
      entry = prior || { id: `inv-${pad(++seq.inv, 5)}`, tenantId, toolId: m.id, idempotencyKey: String(input[idemField]), inputHash: ctx.inputHash, approvalId: approval ? approval.id : null, attempt: stored ? stored.attempt : 0, createdAt: clock.iso() };
      if (charged) entry.charged = true;
      entry.state = 'in_progress'; entry.attempt += 1; entry.updatedAt = clock.iso(); invs.set(idemKey, entry); saveInv(idemKey);
    }
    const finish = (state, extra = {}) => { if (!entry) return; Object.assign(entry, { state, updatedAt: clock.iso() }, extra); if (!persistResults) delete entry.result; saveInv(idemKey); };
    const run = (async () => {
      const cctx = { tenantId, actorId, correlationId: ctx.correlationId };
      const rc = reconcilers[m.id];
      if (entry && entry.wasUnknown && rc) { // reconcile first if a previous attempt ended with an unknown outcome
        try {
          const found = await connectors.invoke(rc.lookup, cctx, rc.input(input), manifests.get(rc.lookup));
          const done = !!rc.done(found);
          audit.append({ eventType: 'reconcile.lookup', tenantId, actorId, toolId: m.id, correlationId: ctx.correlationId, policyVersion, decision: 'ALLOW', outcome: done ? 'found' : 'not_done', payloadDigest: ctx.inputHash });
          if (done) { finish('succeeded', { result: found, resultDigest: hashPayload(found), reconciled: true }); return respond(ctx, { ok: true, decision: 'ALLOW', reasonCode: 'RECONCILED', result: clone(found), reconciled: true }); }
        } catch (e) {
          if (e && e.code === 'NOT_FOUND') audit.append({ eventType: 'reconcile.lookup', tenantId, actorId, toolId: m.id, correlationId: ctx.correlationId, policyVersion, decision: 'ALLOW', outcome: 'not_found', payloadDigest: ctx.inputHash });
          else { finish('unknown'); return respond(ctx, { ok: false, decision: 'ALLOW', reasonCode: 'RECONCILE_FAILED', error: { code: (e && e.code) || 'CONNECTOR_ERROR', message: redactString(e && e.message), outcomeUnknown: true }, outcome: 'unknown' }); }
        }
      }
      try {
        const result = await callConnector(m, cctx, m.id, input);
        let v = verifiers[m.id] ? verifiers[m.id](input, result, ctx) : null;
        if (!v && validateOutput !== 'off' && m.schema?.output) { const oe = validate(m.schema.output, result); if (oe.length) { if (validateOutput === 'enforce') v = 'output schema: ' + oe.slice(0, 3).join('; '); else audit.append({ eventType: 'output.schema_warning', tenantId, actorId, toolId: m.id, correlationId: ctx.correlationId, policyVersion, decision: 'ALLOW', outcome: 'warning', detail: oe.slice(0, 3).join('; ') }); } }
        finish('succeeded', { result, resultDigest: hashPayload(result), providerReference: result && (result.reservationId || result.outboundId || result.postId || result.draftId) ? String(result.reservationId || result.outboundId || result.postId || result.draftId) : null });
        if (v) return respond(ctx, { ok: false, decision: 'ALLOW', reasonCode: 'VERIFICATION_FAILED', detail: v, result: clone(result), eventType: 'verification.failed', outcome: 'verification_failed' });
        return respond(ctx, { ok: true, decision: 'ALLOW', reasonCode: risk === 'R3' ? 'APPROVED_EXECUTION' : 'POLICY_ALLOW', result: clone(result), outcome: 'executed' });
      } catch (e) {
        const code = (e && e.code) || 'CONNECTOR_ERROR'; const error = { code, message: redactString(e && e.message), details: redact((e && e.details) || {}) };
        if (code === 'TIMEOUT') { finish('unknown', { wasUnknown: true }); return respond(ctx, { ok: false, decision: 'ALLOW', reasonCode: 'CONNECTOR_TIMEOUT', error: { ...error, outcomeUnknown: true }, outcome: 'unknown' }); }
        if (code === 'CREDENTIAL_REVOKED') {
          ctlCol.put(`suspended|${tenantId}|${m.provider}`, { at: clock.iso() });
          incCol.append({ type: 'connector.suspended', tenantId, provider: m.provider, toolId: m.id, at: clock.iso() });
          audit.append({ eventType: 'connector.suspended', tenantId, actorId, toolId: m.id, correlationId: ctx.correlationId, policyVersion, decision: 'DENY', reasonCode: 'CREDENTIAL_REVOKED', outcome: 'suspended' });
          finish('failed');
          return respond(ctx, { ok: false, decision: 'ALLOW', reasonCode: 'CREDENTIAL_REVOKED', error, outcome: 'failed' });
        }
        finish('failed'); // definitive failure
        return respond(ctx, { ok: false, decision: 'ALLOW', reasonCode: code, error, outcome: 'failed' });
      } finally { if (idemKey) inflight.delete(idemKey); }
    })();
    if (idemKey) inflight.set(idemKey, run);
    return run;
  }

  // ------------------------------------------------------------------ public surface
  return {
    audit, logs, policyVersion, policy, consent, store,
    issueToken: (p) => auth.issueToken(p), revokeToken: (t) => auth.revokeToken(t),
    invoke,
    // approvals API (POST /v1/approvals/:id/approve|reject, GET /v1/approvals?state=pending)
    approve: (id, approver) => decideApproval(id, approver, true),
    reject: (id, approver, reason) => decideApproval(id, approver, false, reason),
    getApproval: (id) => clone(approvals.get(id)),
    /** listPending(token) -> that approver's tenant only (needs approval.grant); listPending({tenantId?}) -> trusted-admin view. */
    listPending(arg) {
      let tenantId = arg && typeof arg === 'object' ? arg.tenantId : undefined;
      if (typeof arg === 'string') { const au = auth.authenticate(arg); if (au.status !== 'ok' || !au.principal.scopes.includes('approval.grant')) return []; tenantId = au.principal.tenantId; }
      return [...approvals.values()].filter((a) => a.state === 'pending' && clock.now() < Date.parse(a.expiresAt) && (tenantId === undefined || a.tenantId === tenantId)).map(publicApproval);
    },
    /** Marks stale pending/approved approvals expired (audited). */
    expireStale() { let n = 0; for (const a of approvals.values()) if ((a.state === 'pending' || a.state === 'approved') && clock.now() >= Date.parse(a.expiresAt)) { a.state = 'expired'; saveAppr(a); audit.append({ eventType: 'approval.expired', tenantId: a.tenantId, actorId: a.requestedBy, toolId: a.toolId, policyVersion, decision: 'DENY', reasonCode: 'APPROVAL_INVALID', outcome: 'expired', approvalId: a.id }); n++; } return n; },
    // invocations (GET /v1/tool-invocations/:id)
    getInvocation: (tenantId, toolId, key) => clone(invs.get(`${tenantId}|${toolId}|${key}`)),
    listInvocations: ({ tenantId, state } = {}) => [...invs.values()].filter((e) => (!tenantId || e.tenantId === tenantId) && (!state || e.state === state)).map(clone),
    // controls
    setKillSwitch: (scope, id) => control('kill', scope, id, true), clearKillSwitch: (scope, id) => control('kill', scope, id, false),
    pauseAgent: (id) => control('kill', 'agent', id, true), resumeAgent: (id) => control('kill', 'agent', id, false),
    setDryRun: (scope, id) => control('dryrun', scope, id, true), clearDryRun: (scope, id) => control('dryrun', scope, id, false),
    pinVersion(toolId, version) { ctlCol.put(`pin|tool|${toolId}`, { version }); audit.append({ eventType: 'control.pin.set', toolId, policyVersion, decision: 'ALLOW', outcome: 'set', detail: `version:${version}` }); },
    unpinVersion(toolId) { ctlCol.del(`pin|tool|${toolId}`); },
    setCanary(toolId, { percent = 0, tenants = [] } = {}) { ctlCol.put(`canary|tool|${toolId}`, { percent, tenants: [...tenants] }); audit.append({ eventType: 'control.canary.set', toolId, policyVersion, decision: 'ALLOW', outcome: 'set', detail: `percent:${percent}` }); },
    clearCanary(toolId) { ctlCol.del(`canary|tool|${toolId}`); },
    resumeConnector(tenantId, provider) { ctlCol.del(`suspended|${tenantId}|${provider}`); audit.append({ eventType: 'connector.resumed', tenantId, policyVersion, decision: 'ALLOW', outcome: 'resumed', detail: provider }); },
    incidents: () => incCol.all(), budgetSpent: (t) => spent.get(t) ?? 0,
    coverage: () => policy.coverage(),
    /** Queue a call to run later; controls are re-evaluated at drain time (blocks queued tasks that were not yet sent). In-memory only: tokens are never persisted. */
    enqueue(req) { const t = { id: `task-${++seq.task}`, req, status: 'queued', result: null }; queue.push(t); return t.id; },
    async drain() { for (const t of queue.filter((x) => x.status === 'queued')) { t.result = await invoke(t.req); t.status = t.result.ok ? 'done' : 'blocked'; } return clone(queue.map(({ id, status, result }) => ({ id, status, reasonCode: result && result.reasonCode }))); },
    close() { store.close(); },
  };
}
