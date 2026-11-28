import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPaperclipShape, ebaRuntimeAsPaperclipAdapter, orgChartToPaperclipAgents, EBA_TO_PAPERCLIP_STATUS, PAPERCLIP_ISSUE_STATUSES } from '../../packages/orchestration/adapters/paperclip-shape.mjs';
import { createAgentTeamsShape, orgChartToAgentTeamsResources, EBA_TO_AT_STATUS, AT_TASK_STATES } from '../../packages/orchestration/adapters/agentteams-shape.mjs';
import { TASK_STATES } from '../../packages/orchestration/index.mjs';
import { realOrg } from './helpers.mjs';

test('state mappings cover every EBA state with a valid target state', () => {
  for (const s of TASK_STATES) { assert.ok(PAPERCLIP_ISSUE_STATUSES.includes(EBA_TO_PAPERCLIP_STATUS[s])); assert.ok(AT_TASK_STATES.includes(EBA_TO_AT_STATUS[s])); }
});

test('paperclip shape: org mapping, atomic checkout 409, budget hard stop, EBA RuntimeAdapter wrapped as adapter with tool broker', async () => {
  const org = realOrg(); const specs = orgChartToPaperclipAgents(org);
  assert.equal(specs.find((s) => s.name === 'reception').reportsTo, 'supervisor'); assert.equal(specs.find((s) => s.name === 'supervisor').reportsTo, null);
  const brokerCalls = [];
  const runtime = { async *execute(req, broker, signal) { yield { type: 'started' }; brokerCalls.push(await broker.request({ toolId: 'pms.availability_search' })); yield { type: 'usage', inputTokens: 10, outputTokens: 5, costUsd: 0.5 }; yield { type: 'completed' }; } };
  const pc = createPaperclipShape({ adapters: { eba_runtime: ebaRuntimeAsPaperclipAdapter({ runtime, toolBroker: { request: async (r) => ({ decision: 'ALLOW', ...r }) }, buildRunRequest: (ctx) => ({ agentId: ctx.agent.name }) }) } });
  const co = pc.createCompany({ name: 'x', goal: 'g' });
  const a = pc.createAgent({ companyId: co.id, name: 'reception', role: 'Le tan', adapterType: 'eba_runtime', budgetMonthlyCents: 50 });
  const b = pc.createAgent({ companyId: co.id, name: 'booking', role: 'b', adapterType: 'eba_runtime' });
  const i = pc.createIssue({ companyId: co.id, title: 't', assigneeAgentId: a.id });
  pc.checkout(i.id, { agentId: a.id, runId: 'r1' });
  assert.throws(() => pc.checkout(i.id, { agentId: b.id, runId: 'r2' }), (e) => e.status === 409);
  const r = await pc.heartbeat(a.id, { reason: 'assignment', issueId: i.id });
  assert.equal(r.result.exitCode, 0); assert.equal(brokerCalls[0].decision, 'ALLOW'); assert.equal(pc.spentCents(a.id), 50);
  assert.equal((await pc.heartbeat(a.id)).skipped, 'budget_hard_stop');
});

test('agentteams shape: exactly one leader, transition table, approval card, no-cost-budget note', () => {
  const at = createAgentTeamsShape(); const res = orgChartToAgentTeamsResources(realOrg());
  at.applyTeam(res.team); assert.equal(res.team.workerMembers.filter((m) => m.role === 'team_leader').length, 1);
  assert.throws(() => at.applyTeam({ name: 'bad', workerMembers: [{ name: 'a', role: 'worker' }] }), (e) => e.code === 'team_requires_exactly_one_leader');
  const t = at.startTask({ teamId: 'eba-business', title: 'x' });
  assert.equal(at.transition(t.id, 'completed', 'w').ok, false);
  for (const to of ['assigned', 'in_progress', 'submitted', 'completed']) assert.equal(at.transition(t.id, to, 'w').ok, true);
  assert.equal(at.transition(t.id, 'in_progress', 'w').ok, false);
  const card = at.requestApproval({ runtime: 'hermes', requestId: 'r1', toolName: 'terminal', parameters: { c: 1 }, expiresAt: 1 });
  assert.equal(at.answerApproval('r1', 'approved').status, 'approved'); assert.equal(card.version, 1);
});
