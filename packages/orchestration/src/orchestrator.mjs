import { assertTransition, TERMINAL_STATES, InvalidTransitionError } from './states.mjs';
import { CostLedger, monthKey } from './ledger.mjs';
import { AuditChain, MemoryStore } from './store.mjs';

export class OrchestrationError extends Error {
  constructor(code, message, details = {}) { super(message); this.name = 'OrchestrationError'; this.code = code; this.details = details; }
}

const isHuman = (id) => typeof id === 'string' && id.startsWith('human:');

/**
 * EBA-native organization layer (V0.6 spike). Pure logic + injected store/clock/ToolBroker.
 * It NEVER performs side effects itself: tool calls go through `invokeTool` (the ToolBroker, which must end in policy-gateway.invoke).
 * No `invokeTool` configured => every tool request is denied (fail closed).
 *
 * opts: { org: OrgChart, store?, clock?: () => ISO string, invokeTool?: async (req) => {decision, reasonCode, ...},
 *         onCancel?: (task) => void,   // runtime hook: abort the AbortSignal of a running task
 *         config?: { agentMonthlyBudgetMinor?: {agentId: n}, heartbeatEverySec?: number | {agentId: n}, maxConcurrentPerAgent?: number } }
 */
export function createOrchestrator(opts) {
  const { org, store = new MemoryStore(), clock = () => new Date().toISOString(), invokeTool = null, onCancel = () => {}, config = {} } = opts;
  const maxConc = config.maxConcurrentPerAgent ?? 1;
  const everySec = (id) => (typeof config.heartbeatEverySec === 'object' ? config.heartbeatEverySec[id] ?? config.heartbeatEverySec.default : config.heartbeatEverySec) ?? 900;

  const persisted = store.loadState();
  const S = persisted ?? { goals: {}, tasks: {}, controls: { global: { paused: false, killed: false }, agents: {} }, lastHeartbeat: {}, humanInbox: [], ledger: [], seq: 0 };
  const ledger = new CostLedger(S.ledger);
  const chain = new AuditChain(store.loadAudit());
  const verified = chain.verify();
  if (!verified.ok) throw new OrchestrationError('AUDIT_TAMPER', `audit chain broken at seq ${verified.brokenAt}`);

  const save = () => { S.ledger = ledger.toJSON(); store.saveState(S); };
  function audit(event, body = {}) {
    const e = chain.make({ at: clock(), event, ...body });
    chain.push(e); store.appendAudit(e); return e;
  }
  const ctl = (agentId) => (S.controls.agents[agentId] ??= { paused: false, killed: false });
  const blockedBy = (agentId) => (S.controls.global.killed || ctl(agentId).killed ? 'KILL_SWITCH_ACTIVE' : S.controls.global.paused || ctl(agentId).paused ? 'AGENT_PAUSED' : null);
  const task = (id) => { const t = S.tasks[id]; if (!t) throw new OrchestrationError('TASK_NOT_FOUND', `unknown task ${id}`); return t; };

  function transition(t, to, meta = {}) {
    assertTransition(t.state, to);
    const from = t.state; t.state = to; t.updatedAt = clock();
    t.history.push({ from, to, at: t.updatedAt, ...meta });
    audit('task.transition', { taskId: t.id, agentId: t.ownerAgentId, from, to, ...meta });
    if (TERMINAL_STATES.includes(to)) t.finishedAt = t.updatedAt;
  }

  // ---- budgets -----------------------------------------------------------------------------------------------
  const spent = { task: (t) => ledger.sum({ taskId: t.id }), goal: (t) => ledger.sum({ goalId: t.goalId }), agent: (t) => ledger.sum({ agentId: t.ownerAgentId, month: monthKey(clock()) }) };
  function budgetState(t) {
    const g = S.goals[t.goalId]; const agentCap = config.agentMonthlyBudgetMinor?.[t.ownerAgentId];
    return [
      { scope: 'task', cap: t.budgetMinor, spent: spent.task(t) },
      { scope: 'goal', cap: g.budgetMinor, spent: spent.goal(t) },
      ...(agentCap === undefined ? [] : [{ scope: 'agent_month', cap: agentCap, spent: spent.agent(t) }]),
    ];
  }
  /** first scope where spent >= cap (cannot START/continue new work) */
  const exhausted = (t) => budgetState(t).find((b) => b.spent >= b.cap) ?? null;
  /** first scope where spent > cap (overrun: running work is stopped) */
  const overrun = (t) => budgetState(t).find((b) => b.spent > b.cap) ?? null;

  function enforceBudget(t) {
    const b = overrun(t);
    if (b && t.state === 'running') {
      audit('budget.exceeded', { taskId: t.id, agentId: t.ownerAgentId, scope: b.scope, cap: b.cap, spent: b.spent });
      onCancel(t);
      transition(t, 'failed', { reason: `budget_exceeded:${b.scope}` });
      escalateInner(t, `budget_exceeded:${b.scope}`);
      return b;
    }
    return null;
  }

  // ---- escalation --------------------------------------------------------------------------------------------
  function escalateInner(t, reason) {
    const path = org.chain(t.ownerAgentId);
    const level = Math.min(t.escalationLevel ?? 0, path.length - 1);
    const to = path[level];
    t.escalationLevel = Math.min(level + 1, path.length - 1);
    const rec = { to, reason, at: clock(), level };
    t.escalations.push(rec);
    if (isHuman(to)) S.humanInbox.push({ id: `inbox-${++S.seq}`, taskId: t.id, to, reason, at: rec.at, resolved: false });
    audit('task.escalated', { taskId: t.id, agentId: t.ownerAgentId, to, reason, level });
    return rec;
  }

  const api = {
    // ---- definitions --------------------------------------------------------------------------------------------
    addGoal({ id, title, budgetMinor, ownerAgentId = null }) {
      if (S.goals[id]) throw new OrchestrationError('GOAL_EXISTS', id);
      if (!Number.isInteger(budgetMinor) || budgetMinor < 0) throw new OrchestrationError('BAD_BUDGET', 'goal budgetMinor must be a non-negative integer');
      if (ownerAgentId && !org.has(ownerAgentId)) throw new OrchestrationError('UNKNOWN_AGENT', ownerAgentId);
      S.goals[id] = { id, title, budgetMinor, ownerAgentId, createdAt: clock() };
      audit('goal.created', { goalId: id, budgetMinor }); save(); return S.goals[id];
    },
    createTask({ id, goalId, title, ownerAgentId, budgetMinor, priority = 0, toolAllowlist = null, parentId = null }) {
      if (S.tasks[id]) throw new OrchestrationError('TASK_EXISTS', id);
      const g = S.goals[goalId]; if (!g) throw new OrchestrationError('GOAL_NOT_FOUND', goalId);
      if (!org.has(ownerAgentId)) throw new OrchestrationError('UNKNOWN_AGENT', ownerAgentId);
      if (blockedBy(ownerAgentId) === 'KILL_SWITCH_ACTIVE') throw new OrchestrationError('KILL_SWITCH_ACTIVE', 'owner is killed');
      if (!Number.isInteger(budgetMinor) || budgetMinor < 0) throw new OrchestrationError('BAD_BUDGET', 'task budgetMinor must be a non-negative integer');
      const allocated = Object.values(S.tasks).filter((x) => x.goalId === goalId && x.state !== 'cancelled').reduce((n, x) => n + x.budgetMinor, 0);
      if (allocated + budgetMinor > g.budgetMinor) throw new OrchestrationError('GOAL_OVER_ALLOCATED', `goal ${goalId} budget ${g.budgetMinor} < ${allocated + budgetMinor}`);
      if (toolAllowlist) for (const tool of toolAllowlist) if (!org.allowsTool(ownerAgentId, tool)) throw new OrchestrationError('TOOL_NOT_IN_AGENT_ALLOWLIST', `${ownerAgentId} may not hold ${tool}`);
      if (parentId) task(parentId);
      const now = clock();
      const t = { id, goalId, title, ownerAgentId, budgetMinor, priority, toolAllowlist, parentId, state: 'queued', seq: ++S.seq, attempt: 0, createdAt: now, updatedAt: now, history: [{ from: null, to: 'queued', at: now }], escalations: [], escalationLevel: 0, approval: null, external: null, result: null };
      S.tasks[id] = t; audit('task.created', { taskId: id, goalId, agentId: ownerAgentId, budgetMinor }); save(); return t;
    },
    reassign(taskId, newOwner) { // typically a supervisor taking over after escalation; queued only
      const t = task(taskId); if (t.state !== 'queued') throw new OrchestrationError('NOT_QUEUED', t.state);
      if (!org.has(newOwner)) throw new OrchestrationError('UNKNOWN_AGENT', newOwner);
      if (t.toolAllowlist) for (const x of t.toolAllowlist) if (!org.allowsTool(newOwner, x)) throw new OrchestrationError('TOOL_NOT_IN_AGENT_ALLOWLIST', x);
      audit('task.reassigned', { taskId, from: t.ownerAgentId, to: newOwner }); t.ownerAgentId = newOwner; t.escalationLevel = 0; save(); return t;
    },

    // ---- heartbeat -----------------------------------------------------------------------------------------------
    /** Heartbeat-driven assignment (Paperclip-style wake, EBA-native). reason: schedule | assignment | manual. Returns what happened; caller runs assigned tasks via a RuntimeAdapter. */
    heartbeat({ agentId = null, reason = 'schedule' } = {}) {
      const now = clock(); const out = { assigned: [], blocked: [], skipped: [], failed: [] };
      for (const a of org.agents()) {
        if (agentId && a.id !== agentId) continue;
        const why = blockedBy(a.id);
        if (why) { out.skipped.push({ agentId: a.id, reason: why }); continue; }
        const last = S.lastHeartbeat[a.id];
        if (reason === 'schedule' && last && Date.parse(now) - Date.parse(last) < everySec(a.id) * 1000) { out.skipped.push({ agentId: a.id, reason: 'NOT_DUE' }); continue; }
        S.lastHeartbeat[a.id] = now; audit('heartbeat', { agentId: a.id, reason });
        const mine = Object.values(S.tasks).filter((t) => t.ownerAgentId === a.id);
        for (const t of mine.filter((x) => x.state === 'running')) { const b = enforceBudget(t); if (b) out.failed.push({ taskId: t.id, scope: b.scope }); }
        let running = mine.filter((x) => x.state === 'running').length;
        const queued = mine.filter((x) => x.state === 'queued').sort((x, y) => y.priority - x.priority || x.seq - y.seq);
        for (const t of queued) {
          if (running >= maxConc) break;
          const b = exhausted(t);
          if (b) {
            out.blocked.push({ taskId: t.id, scope: b.scope });
            if (!t.budgetBlocked) { t.budgetBlocked = b.scope; audit('assignment.blocked_budget', { taskId: t.id, agentId: a.id, scope: b.scope, cap: b.cap, spent: b.spent }); escalateInner(t, `budget_exhausted:${b.scope}`); }
            continue;
          }
          t.budgetBlocked = null; t.attempt += 1; transition(t, 'running', { reason: `heartbeat:${reason}` });
          running += 1; out.assigned.push(t.id);
        }
      }
      save(); return out;
    },

    // ---- cost ------------------------------------------------------------------------------------------------------
    /** Pre-check a planned spend (M06 maxCost). */
    authorizeSpend(taskId, estimateMinor) {
      const t = task(taskId);
      for (const b of budgetState(t)) if (b.spent + estimateMinor > b.cap) return { ok: false, scope: b.scope, cap: b.cap, spent: b.spent };
      return { ok: true };
    },
    recordCost(taskId, amountMinor, { kind = 'actual', ref = null } = {}) {
      const t = task(taskId);
      const e = ledger.record({ taskId, agentId: t.ownerAgentId, goalId: t.goalId, amountMinor, kind, at: clock(), ref });
      audit('cost.recorded', { taskId, agentId: t.ownerAgentId, amountMinor, kind, ref });
      const b = enforceBudget(t); save();
      return { entry: e, budgetExceeded: b ? b.scope : null };
    },

    // ---- tool path: the ONLY way a task touches the outside world -----------------------------------------------
    async requestToolCall(taskId, toolId, input = {}, { correlationId = null } = {}) {
      const t = task(taskId); const deny = (reasonCode, extra = {}) => { audit('tool.denied', { taskId, agentId: t.ownerAgentId, toolId, reasonCode, ...extra }); save(); return { decision: 'DENY', reasonCode, source: 'orchestrator', ...extra }; };
      const blocked = blockedBy(t.ownerAgentId); if (blocked) return deny(blocked);
      if (t.state !== 'running') return deny('TASK_NOT_RUNNING', { state: t.state });
      if (!org.allowsTool(t.ownerAgentId, toolId)) return deny('TOOL_NOT_ALLOWED', { detail: 'agent_allowlist' });
      if (t.toolAllowlist && !t.toolAllowlist.includes(toolId)) return deny('TOOL_NOT_ALLOWED', { detail: 'task_allowlist' });
      if (!invokeTool) return deny('GATEWAY_UNAVAILABLE');
      let r;
      try { r = await invokeTool({ taskId, agentId: t.ownerAgentId, goalId: t.goalId, toolId, input, correlationId: correlationId ?? `${taskId}:${t.attempt}` }); }
      catch (err) { return deny('GATEWAY_ERROR', { message: String(err?.message ?? err) }); }
      if (!r || typeof r.decision !== 'string') return deny('GATEWAY_BAD_RESPONSE');
      audit('tool.result', { taskId, agentId: t.ownerAgentId, toolId, decision: r.decision, reasonCode: r.reasonCode ?? null, approvalId: r.approvalId ?? null });
      if (t.state === 'running' && r.decision === 'REQUIRE_APPROVAL') { t.approval = { approvalId: r.approvalId ?? null, toolId, requestedAt: clock(), status: 'pending' }; transition(t, 'waiting_approval', { toolId }); }
      if (Number.isInteger(r.costMinor) && r.costMinor > 0) api.recordCost(taskId, r.costMinor, { ref: `tool:${toolId}` });
      save(); return r;
    },

    // ---- lifecycle ---------------------------------------------------------------------------------------------------
    resolveApproval(taskId, { approved, approverId }) {
      const t = task(taskId);
      if (t.state !== 'waiting_approval') throw new OrchestrationError('NOT_WAITING_APPROVAL', t.state);
      if (!isHuman(approverId)) throw new OrchestrationError('APPROVER_NOT_HUMAN', 'agents can never approve (policy-gateway RBAC mirrors this)');
      t.approval = { ...t.approval, status: approved ? 'approved' : 'rejected', approverId, decidedAt: clock() };
      audit('approval.decided', { taskId, approverId, approved: !!approved });
      transition(t, approved ? 'running' : 'failed', { reason: approved ? 'approval_granted' : 'approval_rejected' });
      save(); return t;
    },
    waitExternal(taskId, ref) { const t = task(taskId); t.external = { ref, since: clock() }; transition(t, 'waiting_external', { ref }); save(); return t; },
    resumeExternal(taskId) { const t = task(taskId); if (t.state !== 'waiting_external') throw new InvalidTransitionError(t.state, 'running'); transition(t, 'running', { reason: 'external_resumed' }); save(); return t; },
    complete(taskId, result = null) { const t = task(taskId); t.result = result; transition(t, 'succeeded'); save(); return t; },
    fail(taskId, reason, { escalate = true } = {}) {
      const t = task(taskId); transition(t, 'failed', { reason });
      if (escalate) escalateInner(t, reason);
      save(); return t;
    },
    cancel(taskId, reason = 'cancelled') { const t = task(taskId); if (t.state === 'running') onCancel(t); transition(t, 'cancelled', { reason }); save(); return t; },
    escalate(taskId, reason) { const t = task(taskId); const r = escalateInner(t, reason); save(); return r; },
    resolveInbox(inboxId, { by, note = null }) {
      if (!isHuman(by)) throw new OrchestrationError('RESOLVER_NOT_HUMAN', by);
      const i = S.humanInbox.find((x) => x.id === inboxId); if (!i) throw new OrchestrationError('INBOX_NOT_FOUND', inboxId);
      i.resolved = true; i.by = by; i.note = note; audit('inbox.resolved', { inboxId, by }); save(); return i;
    },

    // ---- controls ----------------------------------------------------------------------------------------------------
    /** Pause: no new assignments, tool requests denied; queued tasks stay queued; running tasks are left to the caller. */
    pause({ agentId = null } = {}) { (agentId ? ctl(agentId) : S.controls.global).paused = true; audit('control.pause', { agentId }); save(); },
    resume({ agentId = null } = {}) { (agentId ? ctl(agentId) : S.controls.global).paused = false; audit('control.resume', { agentId }); save(); },
    /** Kill: pause semantics + cancels every non-terminal task in scope (running ones get onCancel => AbortSignal). Audit is never deleted. */
    kill({ agentId = null, reason = 'kill_switch' } = {}) {
      (agentId ? ctl(agentId) : S.controls.global).killed = true;
      const cancelled = [];
      for (const t of Object.values(S.tasks)) {
        if ((agentId && t.ownerAgentId !== agentId) || TERMINAL_STATES.includes(t.state)) continue;
        if (t.state === 'running') onCancel(t);
        transition(t, 'cancelled', { reason }); cancelled.push(t.id);
      }
      audit('control.kill', { agentId, reason, cancelled }); save(); return cancelled;
    },
    clearKill({ agentId = null } = {}) { (agentId ? ctl(agentId) : S.controls.global).killed = false; audit('control.clear_kill', { agentId }); save(); },

    // ---- read side ---------------------------------------------------------------------------------------------------
    getTask: (id) => structuredClone(task(id)),
    listTasks: (f = {}) => Object.values(S.tasks).filter((t) => (!f.state || t.state === f.state) && (!f.agentId || t.ownerAgentId === f.agentId) && (!f.goalId || t.goalId === f.goalId)).map((t) => structuredClone(t)),
    humanInbox: ({ unresolved = true } = {}) => S.humanInbox.filter((i) => !unresolved || !i.resolved).map((i) => ({ ...i })),
    budgets: (taskId) => budgetState(task(taskId)),
    costs: () => ({ total: ledger.total(), byAgent: Object.fromEntries(org.agents().map((a) => [a.id, ledger.sum({ agentId: a.id })])), byGoal: Object.fromEntries(Object.keys(S.goals).map((g) => [g, ledger.sum({ goalId: g })])) }),
    ledger,
    auditEntries: () => chain.entries.map((e) => ({ ...e })),
    verifyAudit: () => chain.verify(),
  };
  return api;
}
