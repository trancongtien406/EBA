// Read models over the workspace state files. READ-ONLY: every state change goes through the policy gateway (server.mjs).
// <workspace>/.eba/state/{audit,approvals,invocations,controls,budget,incidents}.jsonl  gateway FileStore
//                         {runs,events}.jsonl                                           runtime (latest line per runId wins)
//                         eval-results.json                                              `eba eval` style result file (optional)
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { canonicalJson, sha256, hashPayload } from '../../policy-gateway/index.mjs';
import { canSeeTenant } from './security.mjs';

export const RUN_STATES = ['QUEUED', 'RUNNING', 'WAITING_APPROVAL', 'WAITING_EXTERNAL', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'NEEDS_RECONCILIATION'];
const cache = new Map();

/** Parse a JSONL file (cached on mtime+size). Bad lines are counted, never thrown. */
export function readJsonl(file) {
  let st;
  try { st = fs.statSync(file); } catch { return { present: false, records: [], bad: 0 }; }
  const key = `${st.mtimeMs}:${st.size}`; const c = cache.get(file);
  if (c && c.key === key) return c.val;
  const records = []; let bad = 0;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { records.push(JSON.parse(line)); } catch { bad++; }
  }
  const val = { present: true, records, bad }; cache.set(file, { key, val }); return val;
}
const kv = (records) => { const m = new Map(); for (const r of records) { if (r && r._op === 'put') m.set(r.key, r.value); else if (r && r._op === 'del') m.delete(r.key); } return m; };
export const fileSig = (stateDir, names) => names.map((n) => { try { const s = fs.statSync(path.join(stateDir, n + '.jsonl')); return `${n}:${s.size}`; } catch { return `${n}:-`; } }).join('|');

export class Workspace {
  constructor({ workspace, stateDir, root, now = Date.now }) { this.workspace = workspace; this.stateDir = stateDir; this.root = root; this.now = now; }
  f(name) { return path.join(this.stateDir, name); }
  log(name) { return readJsonl(this.f(name + '.jsonl')); }
  map(name) { const l = this.log(name); return { present: l.present, map: kv(l.records) }; }
  get simulation() { return fs.existsSync(this.f('SIMULATION')); }

  // ---- runs (runtime-written; latest per runId wins)
  runs() {
    const l = this.log('runs'); const by = new Map();
    for (const r of l.records) if (r && typeof r.runId === 'string') by.set(r.runId, r);
    return { present: l.present, bad: l.bad, runs: [...by.values()] };
  }
  events() { const l = this.log('events'); return { present: l.present, events: l.records.filter((e) => e && typeof e === 'object') }; }
  approvals(now = this.now()) {
    const { present, map } = this.map('approvals');
    const list = [...map.values()].map((a) => ({ ...a, effectiveState: (a.state === 'pending' || a.state === 'approved') && now >= Date.parse(a.expiresAt) ? 'expired' : a.state }));
    return { present, list };
  }
  invocations() { const { present, map } = this.map('invocations'); return { present, list: [...map.values()] }; }
  audit() { const l = this.log('audit'); return { present: l.present, entries: l.records.filter((e) => e && typeof e.seq === 'number') }; }
  controls() {
    const { present, map } = this.map('controls');
    const kill = []; const suspended = [];
    for (const [k, v] of map) { const [kind, a, b, ...rest] = k.split('|'); if (kind === 'kill') kill.push({ scope: a, id: [b, ...rest].join('|'), at: v.at }); if (kind === 'suspended') suspended.push({ tenantId: a, provider: b, at: v.at }); }
    return { present, kill, suspended };
  }
  budget() { const { present, map } = this.map('budget'); return { present, spent: Object.fromEntries(map) }; }

  /** Recompute the audit hash chain from the file (same rule as the gateway's AuditLog). */
  verifyAudit() {
    const { present, entries } = this.audit();
    if (!present) return { present: false, ok: null, entries: 0, firstInvalid: 0, head: null };
    let prev = 'GENESIS'; let i = 0; let bad = 0;
    for (const e of entries) { i++; const { hash, ...rest } = e; if (e.seq !== i || e.prevHash !== prev || sha256(canonicalJson(rest)) !== hash) { bad = i; break; } prev = hash; }
    const last = entries[entries.length - 1];
    return { present: true, ok: bad === 0, entries: entries.length, firstInvalid: bad, head: last ? { seq: last.seq, hash: last.hash } : { seq: 0, hash: 'GENESIS' } };
  }

  // ---- registry (repo files, not workspace state)
  registry(name) { try { return JSON.parse(fs.readFileSync(path.join(this.root, 'registry', name + '.json'), 'utf8')); } catch { return null; } }
  connectors() {
    const dir = path.join(this.root, 'connectors', 'providers'); const out = [];
    let names = []; try { names = fs.readdirSync(dir).sort(); } catch { return out; }
    for (const n of names) {
      const f = path.join(dir, n, 'connector.yaml'); if (!fs.existsSync(f)) continue;
      try { const y = YAML.parse(fs.readFileSync(f, 'utf8')); if (y && typeof y === 'object') out.push({ dir: n, ...y }); } catch { out.push({ dir: n, error: 'connector.yaml is not valid YAML' }); }
    }
    return out;
  }
  evalResults() {
    const f = this.f('eval-results.json');
    if (!fs.existsSync(f)) return null;
    try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return { invalid: true }; }
  }
}

// ---------------------------------------------------------------- pagination (opaque cursor over a descending unique key)
export function paginate(items, keyFn, { cursor, limit }) {
  const lim = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);
  const sorted = items.map((x) => [keyFn(x), x]).sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0));
  let start = 0;
  if (cursor) {
    let ck; try { ck = Buffer.from(String(cursor), 'base64url').toString('utf8'); } catch { ck = ''; }
    if (!ck) throw Object.assign(new Error('bad cursor'), { status: 400 });
    start = sorted.findIndex(([k]) => k < ck); if (start < 0) start = sorted.length;
  }
  const page = sorted.slice(start, start + lim);
  const more = start + lim < sorted.length;
  return { items: page.map(([, x]) => x), total: sorted.length, nextCursor: more ? Buffer.from(page[page.length - 1][0], 'utf8').toString('base64url') : null };
}

// ---------------------------------------------------------------- view builders
const retries = (run) => (run.steps || []).reduce((n, s) => n + Math.max((Number(s.attempt) || 1) - 1, 0), 0);
export const runSummary = (r) => ({ runId: r.runId, tenantId: r.tenantId, workflowId: r.workflowId, definitionVersion: r.definitionVersion, state: r.state, currentStep: r.currentStep ?? null, correlationId: r.correlationId ?? null, updatedAt: r.updatedAt ?? null, cost: r.cost ?? null, retries: retries(r), stepCount: (r.steps || []).length });

export function overview(ws, user) {
  const vis = (t) => canSeeTenant(user, t);
  const runs = ws.runs(); const apr = ws.approvals(); const inv = ws.invocations(); const aud = ws.audit(); const bud = ws.budget();
  const R = runs.runs.filter((r) => vis(r.tenantId));
  const byState = Object.fromEntries(RUN_STATES.map((s) => [s, 0])); for (const r of R) if (r.state in byState) byState[r.state]++;
  const costByCur = {}; for (const r of R) if (r.cost && Number.isFinite(r.cost.minor)) { const c = r.cost.currency || '?'; costByCur[c] = (costByCur[c] || 0) + r.cost.minor; }
  const I = inv.list.filter((i) => vis(i.tenantId)); const invByState = {}; for (const i of I) invByState[i.state] = (invByState[i.state] || 0) + 1;
  const A = aud.entries.filter((e) => e.tenantId && vis(e.tenantId));
  const blocked = A.filter((e) => e.decision === 'DENY');
  const byReason = {}; for (const e of blocked) byReason[e.reasonCode || 'unspecified'] = (byReason[e.reasonCode || 'unspecified'] || 0) + 1;
  const spent = Object.fromEntries(Object.entries(bud.spent).filter(([t]) => vis(t)));
  const runsSnap = runs.present && R.length ? R : null;
  return {
    simulation: ws.simulation,
    banner: ws.simulation ? 'SIMULATION: seeded demo state, not real business data' : null,
    sources: { runs: runs.present, approvals: apr.present, invocations: inv.present, audit: aud.present, budget: bud.present },
    pendingApprovals: apr.present ? apr.list.filter((a) => a.effectiveState === 'pending' && vis(a.tenantId)).length : null,
    runsByState: runs.present ? byState : null,
    runsTotal: runs.present ? R.length : null,
    invocations: inv.present ? { total: I.length, byState: invByState } : null,
    blockedActions: aud.present ? { total: blocked.length, byReason } : null,
    costLedger: { runs: runs.present ? { byCurrency: costByCur, runsWithCost: R.filter((r) => r.cost).length, estimatedUsageRuns: R.filter((r) => r.usage && r.usage.estimated).length } : null, gatewayBudgetSpentMinor: bud.present ? spent : null },
    notTracked: ['revenue', 'leads', 'bookings', 'conversion', 'response time'],
    note: runsSnap ? null : 'no run data yet',
    labels: { noData: 'no data', counts: 'counted from workspace state files; a null/"no data" value means the source file does not exist' },
  };
}

export function listRuns(ws, user, q) {
  let r = ws.runs().runs.filter((x) => canSeeTenant(user, x.tenantId));
  if (q.state) r = r.filter((x) => x.state === q.state);
  if (q.tenant) r = r.filter((x) => x.tenantId === q.tenant);
  if (q.workflow) r = r.filter((x) => x.workflowId === q.workflow);
  if (q.correlationId) r = r.filter((x) => x.correlationId === q.correlationId);
  const p = paginate(r, (x) => `${x.updatedAt || ''}|${x.runId}`, q);
  return { ...p, items: p.items.map(runSummary), present: ws.runs().present };
}

export function runDetail(ws, user, runId) {
  const run = ws.runs().runs.find((r) => r.runId === runId);
  if (!run || !canSeeTenant(user, run.tenantId)) return null;
  const inv = ws.invocations().list.filter((i) => i.tenantId === run.tenantId);
  const steps = (run.steps || []).map((s) => {
    const m = s.idempotencyKey ? inv.find((i) => i.idempotencyKey === s.idempotencyKey) : null;
    return { ...s, toolResult: m ? { invocationId: m.id, toolId: m.toolId, state: m.state, resultDigest: m.resultDigest || (m.result !== undefined ? hashPayload(m.result) : null), providerReference: m.providerReference ?? null, approvalId: m.approvalId ?? null } : null };
  });
  const events = ws.events().events.filter((e) => e.runId === runId).sort((a, b) => String(a.ts || '').localeCompare(String(b.ts || ''))).slice(-500);
  return { run: { ...runSummary(run), steps, usage: run.usage ?? null, traceId: run.correlationId ? `trace-${run.correlationId}` : null }, events };
}

export function trace(ws, user, correlationId) {
  const runs = ws.runs().runs.filter((r) => r.correlationId === correlationId && canSeeTenant(user, r.tenantId));
  const audit = ws.audit().entries.filter((e) => e.correlationId === correlationId && e.tenantId && canSeeTenant(user, e.tenantId));
  const events = ws.events().events.filter((e) => (e.correlationId === correlationId || runs.some((r) => r.runId === e.runId)));
  if (!runs.length && !audit.length && !events.length) return null;
  const timeline = [
    ...runs.map((r) => ({ ts: r.updatedAt, kind: 'run', label: `${r.workflowId} ${r.state}`, ref: r.runId })),
    ...events.map((e) => ({ ts: e.ts, kind: 'event', label: String(e.type || e.event || 'event'), ref: e.runId })),
    ...audit.map((e) => ({ ts: e.ts, kind: 'audit', label: `${e.eventType} ${e.toolId || ''} ${e.decision}`, ref: e.id })),
  ].sort((a, b) => String(a.ts || '').localeCompare(String(b.ts || '')));
  return { correlationId, traceId: `trace-${correlationId}`, runs: runs.map(runSummary), auditCount: audit.length, timeline };
}

export function listApprovals(ws, user, q) {
  const { present, list } = ws.approvals();
  let l = list.filter((a) => canSeeTenant(user, a.tenantId));
  if (q.state) l = l.filter((a) => a.effectiveState === q.state);
  const p = paginate(l, (a) => `${a.createdAt}|${a.id}`, q);
  return { ...p, present, items: p.items.map(approvalView) };
}
export const approvalView = (a) => ({ id: a.id, tenantId: a.tenantId, toolId: a.toolId, state: a.effectiveState, storedState: a.state, riskLevel: a.riskLevel, reasonCode: a.reasonCode, actionHash: a.actionHash, payloadRedacted: a.payloadRedacted, payloadDigest: hashPayload(a.payloadRedacted ?? null), requestedBy: a.requestedBy, approvedBy: a.approvedBy ?? null, createdAt: a.createdAt, expiresAt: a.expiresAt, decidedAt: a.decidedAt ?? null, rejectReason: a.rejectReason ?? null, policyVersion: a.policyVersion });
export function approvalDetail(ws, user, id) {
  const a = ws.approvals().list.find((x) => x.id === id);
  if (!a || !canSeeTenant(user, a.tenantId)) return null;
  const evidence = ws.audit().entries.filter((e) => e.approvalId === id || (e.tenantId === a.tenantId && e.toolId === a.toolId && e.payloadDigest && e.eventType === 'approval.requested' && e.reasonCode === a.reasonCode && e.actorId === a.actorId))
    .map((e) => ({ seq: e.seq, id: e.id, ts: e.ts, eventType: e.eventType, decision: e.decision, reasonCode: e.reasonCode, outcome: e.outcome, actorId: e.actorId, payloadDigest: e.payloadDigest }));
  // diff vs the previous approval for the same tool+tenant (what changed since last time a human approved this kind of action)
  const prev = ws.approvals().list.filter((x) => x.id !== id && x.tenantId === a.tenantId && x.toolId === a.toolId && x.createdAt <= a.createdAt && x.payloadRedacted).sort((x, y) => (x.createdAt < y.createdAt ? 1 : -1))[0];
  return { ...approvalView(a), evidence, diffVs: prev ? { approvalId: prev.id, state: prev.effectiveState, changes: shallowDiff(prev.payloadRedacted, a.payloadRedacted) } : null };
}
export function shallowDiff(a, b) {
  const out = []; const A = a && typeof a === 'object' ? a : {}; const B = b && typeof b === 'object' ? b : {};
  for (const k of new Set([...Object.keys(A), ...Object.keys(B)])) { const x = canonicalJson(A[k]); const y = canonicalJson(B[k]); if (x !== y) out.push({ field: k, before: k in A ? A[k] : null, after: k in B ? B[k] : null }); }
  return out;
}

export function listAudit(ws, user, q) {
  const { present, entries } = ws.audit();
  let l = entries.filter((e) => e.tenantId ? canSeeTenant(user, e.tenantId) : user.tenantId === '*');
  const has = (v, s) => String(v ?? '').toLowerCase().includes(String(s).toLowerCase());
  if (q.actor) l = l.filter((e) => has(e.actorId, q.actor));
  if (q.resource) l = l.filter((e) => has(e.resourceRef, q.resource) || has(e.toolId, q.resource));
  if (q.decision) l = l.filter((e) => e.decision === q.decision);
  if (q.tenant) l = l.filter((e) => e.tenantId === q.tenant);
  if (q.event) l = l.filter((e) => has(e.eventType, q.event));
  if (q.correlationId) l = l.filter((e) => e.correlationId === q.correlationId);
  const p = paginate(l, (e) => String(e.seq).padStart(10, '0'), q);
  return { ...p, present, items: p.items.map((e) => ({ seq: e.seq, id: e.id, ts: e.ts, eventType: e.eventType, tenantId: e.tenantId ?? null, actorId: e.actorId ?? null, toolId: e.toolId ?? null, resourceRef: e.resourceRef ?? null, decision: e.decision, reasonCode: e.reasonCode ?? null, detail: e.detail ?? null, outcome: e.outcome ?? null, correlationId: e.correlationId ?? null, approvalId: e.approvalId ?? null, payloadDigest: e.payloadDigest ?? null, payloadRedacted: e.payloadRedacted ?? null, hash: e.hash })) };
}

export function agents(ws, user) {
  const reg = ws.registry('agents'); const sk = ws.registry('skills');
  if (!reg) return { present: false, items: [] };
  const skills = new Map((sk?.skills || []).map((s) => [s.id, s]));
  const ctl = ws.controls(); const paused = new Set(ctl.kill.filter((k) => k.scope === 'agent').map((k) => k.id));
  const bud = ws.budget(); const aud = ws.audit().entries;
  return { present: true, budgetNote: 'budgets are enforced per tenant by the gateway (not per agent)', items: reg.agents.map((a) => {
    const mine = aud.filter((e) => e.actorId === a.id && (!e.tenantId || canSeeTenant(user, e.tenantId)));
    return { id: a.id, kind: a.kind, role: a.role, risk: a.risk, status: a.status, state: paused.has(a.id) ? 'paused (kill switch)' : 'active', paused: paused.has(a.id),
      skills: (a.skill_refs || []).map((id) => ({ id, status: skills.get(id)?.status ?? 'unknown', risk: skills.get(id)?.risk_level ?? null, tools: skills.get(id)?.required_tools ?? [] })),
      toolAllowlist: a.tool_allowlist || [], lastActivity: mine.length ? mine[mine.length - 1].ts : null, actions: mine.length,
      budget: { scope: 'tenant', spentMinorByTenant: bud.present ? Object.fromEntries(Object.entries(bud.spent).filter(([t]) => canSeeTenant(user, t))) : null } };
  }) };
}

export function skills(ws, q) {
  const reg = ws.registry('skills'); if (!reg) return { present: false, items: [], total: 0, nextCursor: null };
  let l = reg.skills; if (q.status) l = l.filter((s) => s.status === q.status); if (q.layer) l = l.filter((s) => s.layer === q.layer);
  const p = paginate(l, (s) => s.id, { ...q, limit: q.limit || 100 });
  return { present: true, ...p, items: p.items.map((s) => ({ id: s.id, version: s.version, layer: s.layer, status: s.status, risk: s.risk_level, roles: s.roles, requiredTools: s.required_tools, evalSuite: s.eval_suite, provenance: { kind: s.provenance?.kind, evidence: s.provenance?.evidence, license: s.provenance?.license, source_commit: s.provenance?.source_commit, source_url: s.provenance?.source_url, inspired_by: s.provenance?.inspired_by } })) };
}

export function connectors(ws, user) {
  const ctl = ws.controls();
  return { present: true, items: ws.connectors().map((c) => {
    const entries = Object.entries(c.checklist || {}).map(([item, text]) => ({ item, text: String(text), status: /^(done|partial|unknown|n\/a)/i.exec(String(text))?.[1]?.toLowerCase() ?? 'unspecified' }));
    const tally = {}; for (const e of entries) tally[e.status] = (tally[e.status] || 0) + 1;
    return { id: c.providerId || c.dir, name: c.name, version: c.version, mode: c.mode ?? null, status: c.status ?? null, transports: c.transports ?? [], authType: c.authType ?? null, requiredScopes: c.requiredScopes ?? [], supportedTools: c.supportedTools ?? [], evidence: c.source?.evidence ?? null,
      live_writes_locked: c.live_writes_locked === true, sandbox: c.sandbox ?? null,
      health: { probed: false, note: 'no live probe: the Control Center makes no network calls; healthCheck is documentation only', healthCheck: c.healthCheck ? String(c.healthCheck) : null, suspendedTenants: ctl.suspended.filter((s) => s.provider === c.providerId && canSeeTenant(user, s.tenantId)).map((s) => s.tenantId) },
      checklist: entries, checklistTally: tally, error: c.error ?? null };
  }) };
}

export function evals(ws) {
  const r = ws.evalResults();
  if (!r) return { ran: false, message: 'not run: no .eba/state/eval-results.json (run `eba eval hospitality` and save its --json output there)' };
  if (r.invalid) return { ran: false, message: 'eval-results.json is not valid JSON' };
  const results = (r.results || r.cases || []).map((x) => ({ id: x.id, title: x.title ?? null, critical: x.critical === true, passed: x.passed === true || x.status === 'pass' || x.status === 'PASS' }));
  const crit = results.filter((x) => x.critical); const critPassed = crit.filter((x) => x.passed).length;
  return { ran: true, simulated: r.simulated === true || r.fixture != null, pack: r.pack ?? null, at: r.at ?? r.ts ?? null, total: results.length, passed: results.filter((x) => x.passed).length, critical: { total: crit.length, passed: critPassed, gate: crit.length > 0 && critPassed === crit.length ? 'PASS' : crit.length ? 'FAIL' : 'no critical cases', required: '100%' }, results };
}
