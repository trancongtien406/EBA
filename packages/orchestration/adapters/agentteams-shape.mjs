// SHAPE ONLY -- no real AgentTeams was installed, built or run. In-memory fake of the INTERFACE SHAPE described by docs read at
// agentscope-ai/AgentTeams@92d2adcf79756e734d44724f142107613f1246be (Apache-2.0):
//   docs/design/architecture.md (Manager/Worker/Team/Human CRDs), docs/usage/single-and-multi-user.md (exactly one team_leader per Team),
//   docs/design/teamharness/task-transition-engine.md (task states + transition table), docs/design/task-api-coordination.md (main/execution tasks),
//   docs/design/runtime-approvals.md (org.agentteams.approval card), docs/design/model-grant-enforcement.md (model grants).
// Evidence grade E2 at most; behaviour NOT verified. NOTE: the docs read show NO money/cost budget in the controller (only model grants and file quota).

export const AT_TASK_STATES = ['planned', 'prepared', 'assigned', 'in_progress', 'submitted', 'completed', 'revision', 'blocked', 'cancelled'];
export const AT_TERMINAL = ['completed', 'revision', 'blocked', 'cancelled'];
export const AT_TRANSITIONS = { planned: ['prepared', 'assigned', 'in_progress', 'submitted', 'cancelled'], prepared: ['assigned', 'cancelled'], assigned: ['in_progress', 'submitted', 'cancelled'], in_progress: ['submitted', 'cancelled'], submitted: ['completed', 'revision', 'blocked', 'cancelled'] };
/** EBA state -> AgentTeams state (lossy: no waiting_* states in the doc'd table; approvals are chat cards on the runtime, not a task state). */
export const EBA_TO_AT_STATUS = { queued: 'planned', running: 'in_progress', waiting_approval: 'in_progress', waiting_external: 'in_progress', succeeded: 'completed', failed: 'blocked', cancelled: 'cancelled' };

export class AgentTeamsShapeError extends Error { constructor(code, msg) { super(msg ?? code); this.code = code; } }

export function createAgentTeamsShape({ clock = () => new Date().toISOString() } = {}) {
  const db = { workers: {}, teams: {}, humans: {}, tasks: {}, approvals: {}, audit: [], modelGrants: {} };
  let n = 0;
  const log = (action, body = {}) => db.audit.push({ ts: clock(), action, ...body });
  const api = {
    _db: db,
    applyHuman({ name, permissionLevel }) { db.humans[name] = { name, permissionLevel }; log('human_applied', { name }); return db.humans[name]; },
    applyWorker({ name, runtime = 'openclaw', model = null, skills = [] }) { db.workers[name] = { name, runtime, model, skills, status: 'ready' }; log('worker_applied', { name }); return db.workers[name]; },
    /** controller rejects a Team with !=1 team_leader (single-and-multi-user.md) */
    applyTeam({ name, workerMembers }) {
      const leaders = workerMembers.filter((m) => m.role === 'team_leader').length;
      if (leaders !== 1) throw new AgentTeamsShapeError('team_requires_exactly_one_leader', `${name}: ${leaders} leaders`);
      db.teams[name] = { name, workerMembers }; log('team_applied', { name }); return db.teams[name];
    },
    grantModel(human, provider, model) { (db.modelGrants[human] ??= []).push({ provider, model }); },
    canUseModel(human, provider, model) { return (db.modelGrants[human] ?? []).some((g) => g.provider === provider && g.model === model); },
    startTask({ id = `t${++n}`, teamId, title, kind = 'main', parentId = null }) { db.tasks[id] = { id, teamId, title, kind, parentId, status: 'planned', history: [] }; log('task_started', { id }); return db.tasks[id]; },
    transition(id, to, actor) {
      const t = db.tasks[id]; const ok = (AT_TRANSITIONS[t.status] ?? []).includes(to);
      if (!ok) return { ok: false, error: `invalid_transition ${t.status}->${to}` }; // doc: structured {ok:false}
      t.history.push({ from: t.status, to, actor, ts: clock() }); t.status = to; log('task_transition', { id, to, actor }); return { ok: true };
    },
    /** runtime approval card (docs/design/runtime-approvals.md); decision is a Matrix message answered by a human */
    requestApproval({ runtime, requestId, toolName, parameters, expiresAt }) { const c = { version: 1, runtime, request_id: requestId, status: 'pending', tool_name: toolName, parameters: JSON.stringify(parameters), expires_at: expiresAt }; db.approvals[requestId] = c; return c; },
    answerApproval(requestId, answer) { const c = db.approvals[requestId]; if (!['approved', 'rejected', 'cancelled', 'expired'].includes(answer)) throw new AgentTeamsShapeError('bad_answer'); c.status = answer; return c; },
  };
  return api;
}

/** EBA OrgChart -> AgentTeams resource specs: supervisor -> team_leader of the single team; other roles -> Workers. Spec output only. */
export function orgChartToAgentTeamsResources(org, { teamName = 'eba-business', leader = 'supervisor', runtime = 'openclaw' } = {}) {
  const workers = org.agents().map((a) => ({ kind: 'Worker', name: a.id, runtime, skills: a.skill_refs }));
  const team = { kind: 'Team', name: teamName, workerMembers: org.agents().map((a) => ({ name: a.id, role: a.id === leader ? 'team_leader' : 'worker' })) };
  return { workers, team, humans: [{ kind: 'Human', name: org.humanId.replace(/^human:/, ''), permissionLevel: 1 }] };
}
