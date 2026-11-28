// SHAPE ONLY -- no real Paperclip was installed, built or run. This is an in-memory fake that mimics the INTERFACE SHAPE
// described by Paperclip docs read at paperclipai/paperclip@9c1fd24642b7a3315070a123dd5f5a2696995d24:
//   docs/start/core-concepts.md (company/agents/issues/heartbeats/governance), docs/guides/agent-developer/heartbeat-protocol.md,
//   docs/adapters/creating-an-adapter.md (AdapterExecutionContext/Result), docs/guides/board-operator/costs-and-budgets.md,
//   docs/api/approvals.md, docs/api/activity.md.   Evidence grade for this file: E2 (docs read) at most, behaviour NOT verified.
// Real Paperclip enforces more (company scoping, auth, hire approvals, reserve-per-run, ...); none of that is claimed here.

export const PAPERCLIP_ISSUE_STATUSES = ['backlog', 'todo', 'in_progress', 'in_review', 'blocked', 'done', 'cancelled'];
/** EBA task state -> nearest Paperclip issue status (lossy: Paperclip has no waiting_approval/external, both map to blocked). */
export const EBA_TO_PAPERCLIP_STATUS = { queued: 'todo', running: 'in_progress', waiting_approval: 'blocked', waiting_external: 'blocked', succeeded: 'done', failed: 'blocked', cancelled: 'cancelled' };

export class PaperclipShapeError extends Error { constructor(status, code, msg) { super(msg ?? code); this.status = status; this.code = code; } }

export function createPaperclipShape({ adapters = {}, clock = () => new Date().toISOString() } = {}) {
  let n = 0; const id = (p) => `${p}-${++n}`;
  const db = { companies: {}, agents: {}, issues: {}, costEvents: [], approvals: {}, activity: [], runs: [] };
  const log = (companyId, actor, action, entityType, entityId, details = {}) => db.activity.push({ companyId, actor, action, entityType, entityId, details, createdAt: clock() });

  const api = {
    _db: db,
    createCompany({ name, goal, budgetMonthlyCents = 0 }) { const c = { id: id('co'), name, goal, budgetMonthlyCents }; db.companies[c.id] = c; return c; },
    createAgent({ companyId, name, role, reportsTo = null, adapterType, adapterConfig = {}, budgetMonthlyCents = 0 }) {
      if (!db.companies[companyId]) throw new PaperclipShapeError(404, 'company_not_found');
      const a = { id: id('ag'), companyId, name, role, reportsTo, adapterType, adapterConfig, budgetMonthlyCents, status: 'idle' };
      db.agents[a.id] = a; log(companyId, 'board', 'created', 'agent', a.id); return a;
    },
    createIssue({ companyId, title, assigneeAgentId = null, parentId = null, priority = 'medium' }) {
      const i = { id: id('is'), companyId, title, status: assigneeAgentId ? 'todo' : 'backlog', assigneeAgentId, parentId, priority, checkoutRunId: null, comments: [] };
      db.issues[i.id] = i; log(companyId, 'board', 'created', 'issue', i.id); return i;
    },
    /** atomic checkout: second claimant gets 409 (core-concepts.md "atomic checkout") */
    checkout(issueId, { agentId, runId }) {
      const i = db.issues[issueId]; if (!i) throw new PaperclipShapeError(404, 'issue_not_found');
      if (i.companyId !== db.agents[agentId]?.companyId) throw new PaperclipShapeError(403, 'cross_company');
      if (i.checkoutRunId && i.assigneeAgentId !== agentId) throw new PaperclipShapeError(409, 'conflict');
      i.assigneeAgentId = agentId; i.checkoutRunId = runId; i.status = 'in_progress'; log(i.companyId, agentId, 'checkout', 'issue', i.id); return i;
    },
    updateIssue(issueId, { status, comment }, { agentId }) {
      const i = db.issues[issueId]; if (!PAPERCLIP_ISSUE_STATUSES.includes(status ?? i.status)) throw new PaperclipShapeError(422, 'bad_status');
      if (status) i.status = status; if (comment) i.comments.push({ by: agentId, text: comment });
      log(i.companyId, agentId, 'updated', 'issue', i.id, { status }); return i;
    },
    reportCost({ companyId, agentId, costCents, billingType = 'unknown', inputTokens = 0, outputTokens = 0 }) {
      db.costEvents.push({ companyId, agentId, costCents, billingType, inputTokens, outputTokens, occurredAt: clock() });
    },
    spentCents(agentId) { return db.costEvents.filter((e) => e.agentId === agentId).reduce((t, e) => t + (e.billingType === 'subscription_included' ? 0 : e.costCents), 0); },
    createApproval({ companyId, type, requestedByAgentId, payload }) { const a = { id: id('ap'), companyId, type, requestedByAgentId, payload, status: 'pending' }; db.approvals[a.id] = a; return a; },
    decideApproval(approvalId, decision, decisionNote = '') { const a = db.approvals[approvalId]; a.status = decision; a.decisionNote = decisionNote; return a; },
    pauseAgent(agentId) { db.agents[agentId].status = 'paused'; },
    /** heartbeat: scheduler/assignment/manual wake -> adapter.execute(ctx) -> AdapterExecutionResult recorded (architecture.md "Request Flow") */
    async heartbeat(agentId, { reason = 'manual', issueId = null } = {}) {
      const a = db.agents[agentId];
      if (a.status === 'paused') return { skipped: 'paused' };
      if (a.budgetMonthlyCents > 0 && api.spentCents(agentId) >= a.budgetMonthlyCents) { a.status = 'paused'; log(a.companyId, 'system', 'budget_hard_stop', 'agent', a.id); return { skipped: 'budget_hard_stop' }; }
      const adapter = adapters[a.adapterType]; if (!adapter) throw new PaperclipShapeError(422, 'unknown_adapter_type');
      const runId = id('run'); a.status = 'running';
      const ctx = { runId, agent: { id: a.id, companyId: a.companyId, name: a.name, adapterConfig: a.adapterConfig }, runtime: { sessionId: null, sessionParams: null }, config: a.adapterConfig, context: { wakeReason: reason, taskId: issueId }, onLog: async () => {} };
      const res = await adapter.execute(ctx); a.status = res.exitCode === 0 ? 'idle' : 'error';
      if (res.usage || res.costUsd) api.reportCost({ companyId: a.companyId, agentId: a.id, costCents: Math.round((res.costUsd ?? 0) * 100), billingType: res.costUsd ? 'metered_api' : 'unknown', ...(res.usage ?? {}) });
      db.runs.push({ runId, agentId, reason, result: res }); return { runId, result: res };
    },
  };
  return api;
}

/**
 * Wrap an EBA RuntimeAdapter (master doc M06: execute(RunRequest, ToolBroker, AbortSignal) -> AsyncIterable<RunEvent>) as a Paperclip
 * `execute(ctx)` adapter. This is the plug-in point: Paperclip only sees an exit code + usage; every tool request inside the run goes
 * to `toolBroker`, which must end at policy-gateway.invoke. Event names follow M06: started, textDelta, toolRequested, toolResult, usage, checkpoint, completed, failed.
 */
export function ebaRuntimeAsPaperclipAdapter({ runtime, toolBroker, buildRunRequest }) {
  return {
    async execute(ctx) {
      const ac = new AbortController(); let usage = null; let costUsd = null; let failed = null; let completed = false;
      for await (const ev of runtime.execute(buildRunRequest(ctx), toolBroker, ac.signal)) {
        if (ev.type === 'usage') { usage = { inputTokens: ev.inputTokens ?? 0, outputTokens: ev.outputTokens ?? 0 }; costUsd = ev.costUsd ?? costUsd; }
        else if (ev.type === 'failed') failed = ev.error ?? 'failed';
        else if (ev.type === 'completed') completed = true;
      }
      return { exitCode: completed && !failed ? 0 : 1, signal: null, timedOut: false, errorMessage: failed, usage, costUsd, provider: null, model: null };
    },
  };
}

/** EBA OrgChart -> Paperclip agent specs (company goal from EBA goal). Spec output only; nothing is created remotely. */
export function orgChartToPaperclipAgents(org, { adapterType = 'http', budgetMonthlyCentsByAgent = {} } = {}) {
  return org.agents().map((a) => ({ name: a.id, role: a.role, reportsTo: a.reportsTo.startsWith('human:') ? null : a.reportsTo, adapterType, capabilities: a.skill_refs.join(', '), budgetMonthlyCents: budgetMonthlyCentsByAgent[a.id] ?? 0 }));
}
