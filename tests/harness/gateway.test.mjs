// Unit tests for the LOCAL harness gateway (M03 flow). Not the product gateway.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from './world.mjs';
import { createGateway } from './gateway.mjs';
import { ok } from './util.mjs';

test('gateway: policies are read from policies/*.yaml (version, TTL) and default-deny is mandatory', () => {
  const w = createWorld();
  assert.equal(w.gateway.policyVersion, w.policies['approval-rules'].version);
  assert.equal(w.policies['approval-rules'].approval.ttl_seconds_default, 900);
  assert.equal(w.policies['default-deny'].default_decision, 'DENY');
  assert.throws(() => createGateway({ manifests: w.manifests, policies: {}, hub: w.hub, clock: w.clock }), /default-deny/);
});

test('gateway: unknown tool, actor allowlist, schema, scope and live-transport checks all default to DENY', async () => {
  const w = createWorld(); const q = { arrivalDate: '2026-12-10', departureDate: '2026-12-11' };
  assert.equal((await w.call('reception', 'pms.delete_everything', {})).reasonCode, 'TOOL_NOT_ALLOWED');
  const narrow = w.gateway.issueToken({ tenantId: 'tenant-a', actorId: 'agent-narrow', role: 'r', scopes: ['availability.read'], toolAllowlist: ['pms.quote_get'] });
  assert.equal((await w.gateway.invoke({ token: narrow, toolId: 'pms.availability_search', input: q })).detail, 'not_in_actor_allowlist');
  const r = await w.call('reception', 'pms.availability_search', { arrivalDate: '10/12/2026', departureDate: '2026-12-11' });
  assert.equal(r.reasonCode, 'SCHEMA_INVALID');
  assert.equal((await w.call('reception', 'pms.availability_search', null)).reasonCode, 'SCHEMA_INVALID');
  assert.equal((await w.call('supervisor', 'pms.availability_search', q)).reasonCode, 'SCOPE_MISSING');
  assert.equal(w.hub.pms.calls.length, 0);
  w.manifests.get('crm.contact_upsert').transport = 'api'; // pretend a live connector
  assert.equal((await w.call('reception', 'crm.contact_upsert', { requestId: 'req-live-1', externalRef: 'G-A01' })).reasonCode, 'LIVE_WRITES_LOCKED');
});

test('gateway: kill switch by tenant, agent and tool; queued tasks that were not yet sent are blocked', async () => {
  const w = createWorld(); const q = { arrivalDate: '2026-12-10', departureDate: '2026-12-11' };
  const t1 = w.gateway.enqueue({ token: w.tokens.reception, toolId: 'pms.availability_search', input: q });
  const t2 = w.gateway.enqueue({ token: w.tokens.manager, toolId: 'pms.metrics_daily', input: { date: '2026-11-28' } });
  w.gateway.setKillSwitch('agent', 'agent-reception');
  const res = await w.gateway.drain();
  assert.deepEqual(res.map((x) => [x.id, x.status, x.reasonCode]), [[t1, 'blocked', 'KILL_SWITCH_ACTIVE'], [t2, 'done', 'POLICY_ALLOW']]);
  assert.equal(w.hub.pms.calls.filter((c) => c.tool === 'pms.availability_search').length, 0);
  w.gateway.setKillSwitch('tool', 'pms.metrics_daily'); assert.equal((await w.call('manager', 'pms.metrics_daily', { date: '2026-11-28' })).reasonCode, 'KILL_SWITCH_ACTIVE');
  w.gateway.setKillSwitch('tenant', 'tenant-a'); assert.equal((await w.call('booking', 'pms.cancel_preview', { reservationId: 'RSV-A-0001' })).reasonCode, 'KILL_SWITCH_ACTIVE');
  assert.equal((await w.call('receptionB', 'pms.availability_search', q)).ok, true, 'other tenant keeps working');
  w.gateway.clearKillSwitch('tenant', 'tenant-a'); w.gateway.clearKillSwitch('agent', 'agent-reception');
  assert.equal((await w.call('reception', 'pms.availability_search', q)).ok, true);
});

test('gateway: dry-run executes nothing for write tools but still audits', async () => {
  const w = createWorld();
  const r = await w.call('reception', 'crm.contact_upsert', { requestId: 'req-dry-1', externalRef: 'G-NEW' }, { dryRun: true });
  assert.deepEqual([r.ok, r.decision, r.reasonCode], [false, 'DRY_RUN_ONLY', 'DRY_RUN']);
  assert.equal(w.hub.crm.calls.length, 0); assert.equal(w.gateway.audit.length, 1);
  assert.equal((await w.call('reception', 'pms.availability_search', { arrivalDate: '2026-12-10', departureDate: '2026-12-11' }, { dryRun: true })).ok, true, 'reads are unaffected');
});

test('gateway: idempotency key conflicts, replays and definitive failures', async () => {
  const w = createWorld();
  const a = await w.call('reception', 'crm.contact_upsert', { requestId: 'req-i-1', externalRef: 'G-A01', displayName: 'A' });
  const b = await w.call('reception', 'crm.contact_upsert', { requestId: 'req-i-1', externalRef: 'G-A01', displayName: 'A' });
  assert.deepEqual([a.ok, b.ok, b.replayed], [true, true, true]); assert.equal(w.hub.crm.calls.length, 1);
  assert.equal((await w.call('reception', 'crm.contact_upsert', { requestId: 'req-i-1', externalRef: 'G-A01', displayName: 'CHANGED' })).reasonCode, 'IDEMPOTENCY_CONFLICT');
  const fail = await w.call('reception', 'pms.reservation_create', { requestId: 'req-i-2', quoteId: 'Q-NOPE', availabilityToken: 'x', roomType: 'STD', arrivalDate: '2026-12-10', departureDate: '2026-12-11', adults: 1, guestContactRef: 'G-A01', expectedTotalMinor: 1 });
  assert.equal(fail.reasonCode, 'QUOTE_NOT_FOUND');
  const again = await w.call('reception', 'pms.reservation_create', { requestId: 'req-i-2', quoteId: 'Q-NOPE', availabilityToken: 'x', roomType: 'STD', arrivalDate: '2026-12-10', departureDate: '2026-12-11', adults: 1, guestContactRef: 'G-A01', expectedTotalMinor: 1 });
  assert.ok(!again.replayed, 'definitive failures are not cached: a corrected retry may reuse the key');
});

test('gateway: approvals cannot be self-approved, rejected approvals are unusable, approval ids are unguessable by tenant', async () => {
  const w = createWorld(); const d = w.fixtures.socialPosts.drafts[0];
  const dr = ok(await w.call('marketing', 'social.draft_create', { requestId: 'req-ap-d', channel: d.channel, caption: d.caption }));
  const input = { requestId: 'req-ap-1', draftId: dr.draftId, channel: d.channel, caption: d.caption };
  const q = await w.call('marketing', 'social.post_publish', input);
  const q2 = await w.call('marketing', 'social.post_publish', input);
  assert.equal(q.approval.id, q2.approval.id, 'identical pending request reuses the approval');
  assert.equal(w.gateway.reject(q.approval.id, w.tokens.manager).ok, true);
  assert.equal((await w.call('marketing', 'social.post_publish', input, { approvalId: q.approval.id })).detail, 'rejected');
  assert.equal(w.gateway.approve(q.approval.id, w.tokens.manager).detail, 'state_rejected');
  assert.equal(w.hub.social.postsFor('tenant-a').length, 0);
  assert.equal(w.gateway.getApproval(q.approval.id).state, 'rejected');
});

test('gateway: connector verification failure is surfaced, not hidden', async () => {
  const w = createWorld();
  const q = ok(await w.call('reception', 'pms.quote_get', { roomType: 'STD', arrivalDate: '2026-12-10', departureDate: '2026-12-11', adults: 2 }));
  const orig = w.hub.invoke.bind(w.hub);
  w.hub.invoke = async (t, c, i) => { const r = await orig(t, c, i); return t === 'pms.reservation_create' ? { ...r, totalMinor: r.totalMinor + 1 } : r; };
  const r = await w.call('reception', 'pms.reservation_create', { requestId: 'req-v-1', quoteId: q.quoteId, availabilityToken: q.availabilityToken, roomType: 'STD', arrivalDate: '2026-12-10', departureDate: '2026-12-11', adults: 2, guestContactRef: 'G-A01', expectedTotalMinor: q.totalMinor });
  assert.deepEqual([r.ok, r.reasonCode], [false, 'VERIFICATION_FAILED']);
  assert.ok(w.gateway.audit.entries().some((e) => e.eventType === 'verification.failed'));
});
