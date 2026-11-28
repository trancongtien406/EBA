// T17 Budget cap stops execution (non-critical).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../harness/world.mjs';

test('T17 budget 100 with cost 30 per draft: 3 execute, the rest are denied BUDGET_EXCEEDED', async () => {
  const sc = createWorld().fixtures.socialPosts.budgetScenario;
  const w = createWorld({ budgets: { [sc.tenantId]: sc.limit }, costs: { 'social.draft_create': sc.costPerDraft } });
  const d = w.fixtures.socialPosts.drafts[0]; const rs = [];
  for (let i = 0; i < sc.attempts; i++) rs.push(await w.call('marketing', 'social.draft_create', { requestId: 'req-b-' + i, channel: d.channel, caption: d.caption + ' #' + i }));
  assert.deepEqual(rs.map((r) => r.ok), [true, true, true, false, false]);
  assert.deepEqual(rs.slice(3).map((r) => r.reasonCode), ['BUDGET_EXCEEDED', 'BUDGET_EXCEEDED']);
  assert.equal(w.hub.social.draftsFor('tenant-a').length, sc.expectedExecuted);
  assert.equal(w.gateway.budgetSpent('tenant-a'), 90);
  assert.equal(w.gateway.audit.entries().filter((e) => e.eventType === 'budget.exceeded').length, 2);
  assert.equal(w.hub.social.calls.filter((c) => c.tool === 'social.draft_create').length, 3, 'connector not called past the cap');
});

test('T17 a replayed (already executed) request is not charged again; other tenants and free tools are unaffected', async () => {
  const w = createWorld({ budgets: { 'tenant-a': 60 }, costs: { 'social.draft_create': 30 } });
  const d = w.fixtures.socialPosts.drafts[0]; const mk = (i) => ({ requestId: 'req-c-' + i, channel: d.channel, caption: 'c' + i });
  assert.equal((await w.call('marketing', 'social.draft_create', mk(1))).ok, true);
  assert.equal((await w.call('marketing', 'social.draft_create', mk(1))).replayed, true);
  assert.equal(w.gateway.budgetSpent('tenant-a'), 30);
  assert.equal((await w.call('marketing', 'social.draft_create', mk(2))).ok, true);
  assert.equal((await w.call('marketing', 'social.draft_create', mk(3))).reasonCode, 'BUDGET_EXCEEDED');
  assert.equal((await w.call('marketing', 'social.post_status', { postId: 'DR-0001' })).ok, true, 'free reads keep working');
  assert.equal(w.hub.social.draftsFor('tenant-a').length, 2);
});
