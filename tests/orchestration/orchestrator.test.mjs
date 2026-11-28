import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileStore, TRANSITIONS, TASK_STATES, canTransition, InvalidTransitionError, createOrchestrator, OrchestrationError } from '../../packages/orchestration/index.mjs';
import { setup, realOrg, makeClock } from './helpers.mjs';

const mk = (o, over = {}) => o.createTask({ id: 't1', goalId: 'g1', title: 'x', ownerAgentId: 'reception', budgetMinor: 100, ...over });

test('org chart built from agents/business: dev agents excluded, chain ends at human owner', () => {
  const org = realOrg();
  assert.ok(org.has('reception') && org.has('supervisor') && !org.has('orchestrator'));
  assert.deepEqual(org.chain('reception'), ['supervisor', 'human:owner']);
  assert.deepEqual(org.chain('supervisor'), ['human:owner']);
});

test('budget cap stops work: overrun fails the running task and escalates; exhausted budget blocks assignment', () => {
  const { o } = setup();
  o.addGoal({ id: 'g1', title: 'goal', budgetMinor: 1000 });
  mk(o); mk(o, { id: 't2', budgetMinor: 50 });
  assert.deepEqual(o.heartbeat({ reason: 'manual' }).assigned, ['t1']); // maxConcurrent=1 -> t2 waits
  const r = o.recordCost('t1', 101);
  assert.equal(r.budgetExceeded, 'task');
  assert.equal(o.getTask('t1').state, 'failed');
  assert.match(o.getTask('t1').history.at(-1).reason, /budget_exceeded:task/);
  assert.equal(o.getTask('t1').escalations[0].to, 'supervisor');
  // exactly-at-cap does NOT kill (only overrun does) but blocks any new assignment
  o.heartbeat({ reason: 'manual' }); o.recordCost('t2', 50);
  assert.equal(o.getTask('t2').state, 'running');
  o.complete('t2');
  mk(o, { id: 't3', budgetMinor: 0 });
  const hb = o.heartbeat({ reason: 'manual' });
  assert.deepEqual(hb.assigned, []); assert.equal(hb.blocked[0].taskId, 't3');
  assert.equal(o.getTask('t3').state, 'queued');
});

test('goal budget and agent monthly cap also stop work; goal cannot be over-allocated', () => {
  const { o } = setup({ config: { agentMonthlyBudgetMinor: { reception: 30 } } });
  o.addGoal({ id: 'g1', title: 'goal', budgetMinor: 150 });
  mk(o, { budgetMinor: 100 });
  assert.throws(() => mk(o, { id: 't2', budgetMinor: 51 }), (e) => e.code === 'GOAL_OVER_ALLOCATED');
  o.heartbeat({ reason: 'manual' });
  assert.equal(o.authorizeSpend('t1', 31).ok, false);
  assert.equal(o.authorizeSpend('t1', 31).scope, 'agent_month');
  assert.equal(o.recordCost('t1', 31).budgetExceeded, 'agent_month');
  assert.equal(o.getTask('t1').state, 'failed');
});

test('escalation path: agent -> supervisor -> human inbox; only a human resolves; reassign to supervisor', () => {
  const { o } = setup();
  o.addGoal({ id: 'g1', title: 'goal', budgetMinor: 1000 }); mk(o);
  o.heartbeat({ reason: 'manual' });
  o.fail('t1', 'customer_angry'); // auto-escalate level 0
  assert.equal(o.getTask('t1').escalations[0].to, 'supervisor');
  assert.equal(o.humanInbox().length, 0);
  o.escalate('t1', 'supervisor_cannot_resolve');
  assert.equal(o.getTask('t1').escalations[1].to, 'human:owner');
  const [item] = o.humanInbox(); assert.equal(item.taskId, 't1');
  assert.throws(() => o.resolveInbox(item.id, { by: 'supervisor' }), (e) => e.code === 'RESOLVER_NOT_HUMAN');
  o.resolveInbox(item.id, { by: 'human:owner' }); assert.equal(o.humanInbox().length, 0);
  mk(o, { id: 't2' }); o.reassign('t2', 'supervisor'); assert.equal(o.getTask('t2').ownerAgentId, 'supervisor');
});

test('pause blocks queued tasks and tool calls; resume restores; kill cancels everything and fires onCancel', async () => {
  const cancelled = [];
  const { o, gw } = setup({ onCancel: (t) => cancelled.push(t.id) });
  o.addGoal({ id: 'g1', title: 'goal', budgetMinor: 1000 });
  mk(o); mk(o, { id: 't2' });
  o.pause({ agentId: 'reception' });
  const hb = o.heartbeat({ reason: 'manual' });
  assert.deepEqual(hb.assigned, []); assert.ok(hb.skipped.some((s) => s.agentId === 'reception' && s.reason === 'AGENT_PAUSED'));
  assert.equal(o.getTask('t1').state, 'queued');
  o.resume({ agentId: 'reception' });
  assert.deepEqual(o.heartbeat({ reason: 'manual' }).assigned, ['t1']);
  o.pause({}); // global pause
  assert.equal((await o.requestToolCall('t1', 'pms.availability_search')).reasonCode, 'AGENT_PAUSED');
  o.resume({});
  const ids = o.kill({ agentId: 'reception' });
  assert.deepEqual(ids.sort(), ['t1', 't2']); assert.deepEqual(cancelled, ['t1']);
  assert.equal(o.getTask('t2').state, 'cancelled');
  assert.equal((await o.requestToolCall('t1', 'pms.availability_search')).reasonCode, 'KILL_SWITCH_ACTIVE');
  assert.throws(() => mk(o, { id: 't9' }), (e) => e.code === 'KILL_SWITCH_ACTIVE');
  assert.equal(gw.calls.length, 0);
  o.clearKill({ agentId: 'reception' });
  assert.equal(o.verifyAudit().ok, true); // kill never deletes audit
});

test('global kill blocks heartbeat for every agent', () => {
  const { o } = setup(); o.addGoal({ id: 'g1', title: 'g', budgetMinor: 10 }); mk(o, { budgetMinor: 5 });
  o.kill({}); const hb = o.heartbeat({ reason: 'manual' });
  assert.equal(hb.assigned.length, 0); assert.ok(hb.skipped.every((s) => s.reason === 'KILL_SWITCH_ACTIVE'));
});

test('task cannot bypass the gateway: tools outside agent/task allowlist are denied before the broker is reached', async () => {
  const { o, gw } = setup();
  o.addGoal({ id: 'g1', title: 'g', budgetMinor: 1000 });
  mk(o); // reception
  o.heartbeat({ reason: 'manual' });
  const bad = await o.requestToolCall('t1', 'social.post_publish'); // R3, not in reception allowlist
  assert.equal(bad.decision, 'DENY'); assert.equal(bad.reasonCode, 'TOOL_NOT_ALLOWED'); assert.equal(gw.calls.length, 0);
  assert.throws(() => mk(o, { id: 'tx', toolAllowlist: ['social.post_publish'] }), (e) => e.code === 'TOOL_NOT_IN_AGENT_ALLOWLIST');
  const good = await o.requestToolCall('t1', 'pms.availability_search', { a: 1 });
  assert.equal(good.decision, 'ALLOW'); assert.equal(gw.calls.length, 1);
  assert.equal(gw.calls[0].agentId, 'reception'); // identity comes from the task owner, never from input
});

test('task-level allowlist narrows; not running / no gateway / gateway error all fail closed', async () => {
  const { o, org } = setup();
  o.addGoal({ id: 'g1', title: 'g', budgetMinor: 1000 });
  mk(o, { toolAllowlist: ['pms.availability_search'] }); mk(o, { id: 't2' });
  assert.equal((await o.requestToolCall('t1', 'pms.availability_search')).reasonCode, 'TASK_NOT_RUNNING');
  o.heartbeat({ reason: 'manual' });
  assert.equal((await o.requestToolCall('t1', 'pms.quote_get')).detail, 'task_allowlist');
  const none = createOrchestrator({ org, clock: makeClock() }); none.addGoal({ id: 'g', title: 'g', budgetMinor: 5 });
  none.createTask({ id: 'a', goalId: 'g', title: 't', ownerAgentId: 'reception', budgetMinor: 5 }); none.heartbeat({ reason: 'manual' });
  assert.equal((await none.requestToolCall('a', 'pms.availability_search')).reasonCode, 'GATEWAY_UNAVAILABLE');
  const boom = createOrchestrator({ org, clock: makeClock(), invokeTool: async () => { throw new Error('x'); } }); boom.addGoal({ id: 'g', title: 'g', budgetMinor: 5 });
  boom.createTask({ id: 'a', goalId: 'g', title: 't', ownerAgentId: 'reception', budgetMinor: 5 }); boom.heartbeat({ reason: 'manual' });
  assert.equal((await boom.requestToolCall('a', 'pms.availability_search')).reasonCode, 'GATEWAY_ERROR');
});

test('REQUIRE_APPROVAL moves task to waiting_approval; only a human approves; rejection fails the task', async () => {
  const { o } = setup({ decisions: { 'pms.reservation_create': { decision: 'REQUIRE_APPROVAL', reasonCode: 'APPROVAL_REQUIRED', approvalId: 'ap-1' } } });
  o.addGoal({ id: 'g1', title: 'g', budgetMinor: 1000 });
  o.createTask({ id: 'b1', goalId: 'g1', title: 'book', ownerAgentId: 'booking', budgetMinor: 10 });
  o.createTask({ id: 'b2', goalId: 'g1', title: 'book2', ownerAgentId: 'booking', budgetMinor: 10 });
  o.heartbeat({ reason: 'manual' });
  const r = await o.requestToolCall('b1', 'pms.reservation_create', {}); assert.equal(r.decision, 'REQUIRE_APPROVAL');
  assert.equal(o.getTask('b1').state, 'waiting_approval'); assert.equal(o.getTask('b1').approval.approvalId, 'ap-1');
  assert.throws(() => o.resolveApproval('b1', { approved: true, approverId: 'booking' }), (e) => e.code === 'APPROVER_NOT_HUMAN');
  o.resolveApproval('b1', { approved: true, approverId: 'human:owner' }); assert.equal(o.getTask('b1').state, 'running');
  assert.equal((await o.requestToolCall('b1', 'pms.reservation_create', {})).decision, 'REQUIRE_APPROVAL');
  o.resolveApproval('b1', { approved: false, approverId: 'human:owner' }); assert.equal(o.getTask('b1').state, 'failed');
});

test('state machine: every non-listed transition rejected, terminals are final', () => {
  for (const a of TASK_STATES) for (const b of TASK_STATES) assert.equal(canTransition(a, b), (TRANSITIONS[a] ?? []).includes(b));
  const { o } = setup(); o.addGoal({ id: 'g1', title: 'g', budgetMinor: 100 }); mk(o);
  assert.throws(() => o.complete('t1'), InvalidTransitionError); // queued -> succeeded
  assert.throws(() => o.resumeExternal('t1'), InvalidTransitionError);
  o.heartbeat({ reason: 'manual' }); o.waitExternal('t1', 'zalo:msg-1'); assert.equal(o.getTask('t1').state, 'waiting_external');
  assert.throws(() => o.complete('t1'), InvalidTransitionError); // waiting_external -> succeeded not allowed
  o.resumeExternal('t1'); o.complete('t1', { ok: true });
  for (const fn of [() => o.fail('t1', 'x'), () => o.cancel('t1'), () => o.resumeExternal('t1')]) assert.throws(fn, InvalidTransitionError);
});

test('cost ledger sums by task/agent/goal and keeps actual vs estimated; rejects floats and negatives', () => {
  const { o } = setup(); o.addGoal({ id: 'g1', title: 'g', budgetMinor: 1000 });
  mk(o, { budgetMinor: 400 }); o.createTask({ id: 't2', goalId: 'g1', title: 'y', ownerAgentId: 'research', budgetMinor: 400 });
  o.heartbeat({ reason: 'manual' });
  o.recordCost('t1', 120); o.recordCost('t1', 30, { kind: 'estimated' }); o.recordCost('t2', 50);
  assert.equal(o.ledger.sum({ taskId: 't1' }), 150); assert.equal(o.ledger.sum({ taskId: 't1', kind: 'estimated' }), 30);
  assert.deepEqual(o.costs(), { total: 200, byAgent: { ...Object.fromEntries(realOrg().agents().map((a) => [a.id, 0])), reception: 150, research: 50 }, byGoal: { g1: 200 } });
  assert.throws(() => o.recordCost('t1', 1.5), RangeError); assert.throws(() => o.recordCost('t1', -1), RangeError);
});

test('heartbeat schedule: not due until interval elapses; manual always runs', () => {
  const { o, clock } = setup({ config: { heartbeatEverySec: 600 } });
  o.addGoal({ id: 'g1', title: 'g', budgetMinor: 100 }); mk(o, { budgetMinor: 10 });
  const first = o.heartbeat({ agentId: 'reception' }); assert.deepEqual(first.assigned, ['t1']);
  mk(o, { id: 't2', budgetMinor: 10 }); o.complete('t1');
  assert.equal(o.heartbeat({ agentId: 'reception' }).skipped[0].reason, 'NOT_DUE');
  clock.advance(601); assert.deepEqual(o.heartbeat({ agentId: 'reception' }).assigned, ['t2']);
});

test('audit: every mutation recorded, chain verifies, tampering is detected; file store round-trips state and audit', () => {
  const dir = mkdtempSync(join(tmpdir(), 'eba-orch-'));
  try {
    const clock = makeClock();
    let o = createOrchestrator({ org: realOrg(), store: new FileStore({ dir }), clock });
    o.addGoal({ id: 'g1', title: 'g', budgetMinor: 100 }); mk(o, { budgetMinor: 50 }); o.heartbeat({ reason: 'manual' }); o.recordCost('t1', 10);
    const ev = o.auditEntries().map((e) => e.event);
    for (const need of ['goal.created', 'task.created', 'heartbeat', 'task.transition', 'cost.recorded']) assert.ok(ev.includes(need), need);
    assert.deepEqual(o.verifyAudit(), { ok: true, length: ev.length });
    o = createOrchestrator({ org: realOrg(), store: new FileStore({ dir }), clock }); // reload
    assert.equal(o.getTask('t1').state, 'running'); assert.equal(o.ledger.total(), 10); assert.equal(o.auditEntries().length, ev.length);
    const store = new FileStore({ dir }); const lines = store.loadAudit(); lines[1].event = 'tampered';
    const bad = { loadState: () => store.loadState(), saveState() {}, loadAudit: () => lines, appendAudit() {} };
    assert.throws(() => createOrchestrator({ org: realOrg(), store: bad, clock }), (e) => e instanceof OrchestrationError && e.code === 'AUDIT_TAMPER');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
