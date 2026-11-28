// M03 approvals: canonical hash binding, single use, TTL, replay, payload mismatch, RBAC, stale quote re-approval.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, A, PUBLISH, CANCEL, WRITE } from './helpers.mjs';
import { FakeClock } from '../../connectors/mock/common.mjs';
import { hashPayload } from '../../packages/policy-gateway/index.mjs';

test('approval request exposes a sha256 over {payload, toolId, tenantId, actor, policyVersion, scope}', async () => {
  const w = world(); const input = PUBLISH(); const r = await w.call('agent', 'social.post_publish', input);
  const m = w.manifests.get('social.post_publish');
  const expect = hashPayload({ canonical_payload: input, tool_id: m.id, tenant_id: A, actor: 'agent-1', policy_version: w.gw.policyVersion, scope: [...m.scopes].sort() });
  assert.equal(r.approval.actionHash, expect); assert.match(r.approval.actionHash, /^[0-9a-f]{64}$/);
  // key order of the payload is irrelevant (canonical JSON)
  const shuffled = Object.fromEntries(Object.entries(input).reverse());
  assert.equal((await w.call('agent', 'social.post_publish', shuffled)).approval.id, r.approval.id, 'same canonical payload reuses the pending approval');
  const other = await w.call('agent2', 'social.post_publish', input);
  assert.notEqual(other.approval.actionHash, r.approval.actionHash, 'bound to the actor');
});

test('replay: an approval executes exactly once; reuse (same or different payload) is APPROVAL_INVALID', async () => {
  const w = world(); const input = PUBLISH(1); const id = await w.approved('agent', 'social.post_publish', input);
  const r1 = await w.call('agent', 'social.post_publish', input, { approvalId: id });
  assert.deepEqual([r1.ok, r1.reasonCode], [true, 'APPROVED_EXECUTION']);
  assert.equal(w.adapter.callsTo('social.post_publish').length, 1);
  const again = await w.call('agent', 'social.post_publish', PUBLISH(2), { approvalId: id });
  assert.deepEqual([again.reasonCode, again.detail], ['APPROVAL_INVALID', 'replay']);
  assert.equal((await w.call('agent', 'social.post_publish', input, { approvalId: id })).replayed, true, 'identical retry is an idempotent replay, not a second execution');
  assert.equal(w.adapter.callsTo('social.post_publish').length, 1);
  assert.equal(w.gw.getApproval(id).state, 'consumed');
});

test('payload mismatch: any change after approval (caption, draft, requestId, media) voids it and never reaches the connector', async () => {
  const w = world(); const input = PUBLISH(1); const id = await w.approved('agent', 'social.post_publish', input);
  for (const t of [{ caption: 'edited' }, { draftId: 'DR-9999' }, { requestId: 'req-p-9999' }, { mediaRefs: ['evil'] }, { channel: 'zalo-oa-sim' }]) {
    const r = await w.call('agent', 'social.post_publish', { ...input, ...t }, { approvalId: id });
    assert.deepEqual([r.ok, r.reasonCode, r.detail], [false, 'APPROVAL_INVALID', 'payload_mismatch'], JSON.stringify(t));
  }
  assert.equal(w.adapter.calls.length, 0);
  assert.equal((await w.call('agent', 'social.post_publish', input, { approvalId: id })).ok, true, 'the exact payload still works');
});

test('binding: another actor, another tenant, another tool, unknown id, rejected and not-yet-approved approvals are unusable', async () => {
  const w = world(); const input = PUBLISH(1);
  const pending = await w.call('agent', 'social.post_publish', input);
  assert.equal((await w.call('agent', 'social.post_publish', input, { approvalId: pending.approval.id })).detail, 'not_approved');
  w.gw.approve(pending.approval.id, w.tokens.mgr);
  assert.equal((await w.call('agent2', 'social.post_publish', input, { approvalId: pending.approval.id })).detail, 'actor_mismatch');
  assert.equal((await w.call('agentB', 'social.post_publish', input, { approvalId: pending.approval.id })).detail, 'tenant_mismatch');
  assert.equal((await w.call('agent', 'pms.cancel_apply', CANCEL(1), { approvalId: pending.approval.id })).detail, 'tool_mismatch');
  assert.equal((await w.call('agent', 'social.post_publish', input, { approvalId: 'apr-9999' })).detail, 'not_found');
  const rej = await w.call('agent', 'social.post_publish', PUBLISH(5)); assert.equal(w.gw.reject(rej.approval.id, w.tokens.mgr, 'khong dung noi dung').ok, true);
  assert.equal((await w.call('agent', 'social.post_publish', PUBLISH(5), { approvalId: rej.approval.id })).detail, 'rejected');
  assert.equal(w.gw.approve(rej.approval.id, w.tokens.mgr).detail, 'state_rejected');
  assert.equal(w.gw.getApproval(rej.approval.id).rejectReason, 'khong dung noi dung');
});

test('expiry: approval expires after the policy TTL (900 s); a new request creates a NEW approval; expireStale audits', async () => {
  const w = world(); const input = PUBLISH(1); const id = await w.approved('agent', 'social.post_publish', input);
  w.clock.advanceSeconds(899); const peek = w.gw.listPending(); assert.equal(peek.length, 0, 'approved items are not pending');
  w.clock.advanceSeconds(2);
  const late = await w.call('agent', 'social.post_publish', input, { approvalId: id });
  assert.deepEqual([late.reasonCode, late.detail], ['APPROVAL_INVALID', 'expired']);
  const fresh = await w.call('agent', 'social.post_publish', input); assert.equal(fresh.decision, 'REQUIRE_APPROVAL'); assert.notEqual(fresh.approval.id, id);
  w.clock.advanceSeconds(901);
  assert.equal(w.gw.approve(fresh.approval.id, w.tokens.mgr).detail, 'expired', 'cannot approve an expired request');
  assert.ok(w.gw.expireStale() >= 1); assert.ok(w.gw.audit.entries().some((e) => e.eventType === 'approval.expired'));
});

test('stale quote: validUntil (e.g. the quote expiry) caps the approval lifetime below the TTL, forcing re-approval', async () => {
  const w = world(); const input = CANCEL(1, 50000); const validUntil = new Date(w.clock.now() + 120_000).toISOString();
  const r = await w.call('agent', 'pms.cancel_apply', input, { validUntil });
  assert.equal(r.expiresAt, validUntil); w.gw.approve(r.approval.id, w.tokens.mgr);
  w.clock.advanceSeconds(121);
  assert.equal((await w.call('agent', 'pms.cancel_apply', input, { approvalId: r.approval.id })).detail, 'expired');
  const w2c = new FakeClock('2026-12-01T03:00:00.000Z');
  const w2 = world({ clock: w2c, gw: { approvalExpiry: { 'pms.cancel_apply': (i) => (i.expectedFeeMinor === 1 ? new Date(w2c.now() + 5000).toISOString() : null) } } });
  assert.equal((await w2.call('agent', 'pms.cancel_apply', CANCEL(7, 1))).expiresAt, new Date(w2.clock.now() + 5000).toISOString(), 'server-side resolver caps expiry too');
});

test('quote change = payload change: a re-quoted amount needs a fresh approval', async () => {
  const w = world(); const id = await w.approved('agent', 'pms.cancel_apply', CANCEL(1, 50000));
  const r = await w.call('agent', 'pms.cancel_apply', CANCEL(1, 60000), { approvalId: id });
  assert.equal(r.detail, 'payload_mismatch');
  assert.equal((await w.call('agent', 'pms.cancel_apply', CANCEL(1, 60000))).decision, 'REQUIRE_APPROVAL');
});

test('policy rules decide approval: fee/refund > 0 needs approval (R3), zero-impact cancel does not; change with price delta needs approval', async () => {
  const w = world();
  assert.equal((await w.call('agent', 'pms.cancel_apply', CANCEL(1, 0))).ok, true);
  const need = await w.call('agent', 'pms.cancel_apply', CANCEL(2, 100)); assert.deepEqual([need.decision, need.reasonCode, need.approval.state], ['REQUIRE_APPROVAL', 'CANCEL_FINANCIAL_IMPACT', 'pending']);
  const refund = await w.call('agent', 'pms.cancel_apply', { ...CANCEL(3, 0), expectedRefundMinor: 5 }); assert.equal(refund.decision, 'REQUIRE_APPROVAL');
  const chg = (n, d) => ({ requestId: `req-x-${String(n).padStart(4, '0')}`, reservationId: 'RSV-A-0001', previewId: 'PRV-1', expectedPriceDeltaMinor: d });
  assert.equal((await w.call('agent', 'pms.change_apply', chg(1, 0))).ok, true);
  const nz = await w.call('agent', 'pms.change_apply', chg(2, 70000));
  assert.deepEqual([nz.decision, nz.reasonCode], ['REQUIRE_APPROVAL', 'PRICE_DELTA_NONZERO']);
});

test('RBAC: approver needs approval.grant AND a role allowed for the risk level; self-approval is forbidden', async () => {
  const w = world(); const input = PUBLISH(1); const r = await w.call('agent', 'social.post_publish', input);
  const roleBad = w.gw.approve(r.approval.id, w.tokens.viewer); assert.deepEqual([roleBad.ok, roleBad.reasonCode, roleBad.detail], [false, 'SCOPE_MISSING', 'approver_role_insufficient_for_R3']);
  assert.equal(w.gw.approve(r.approval.id, w.tokens.agent).reasonCode, 'SCOPE_MISSING', 'requesting agent lacks approval.grant');
  const selfTok = w.authenticator.issueToken({ tenantId: A, actorId: 'agent-1', role: 'manager', scopes: ['approval.grant'] }); // same actor identity with a granting token
  assert.equal(w.gw.approve(r.approval.id, selfTok).detail, 'self_approval');
  assert.equal(w.gw.approve(r.approval.id, 'bogus').reasonCode, 'CREDENTIAL_REVOKED');
  assert.equal(w.gw.getApproval(r.approval.id).state, 'pending');
  assert.equal(w.gw.approve(r.approval.id, w.tokens.mgr2).ok, true, 'owner role may approve R3');
  assert.equal(w.gw.getApproval(r.approval.id).approvedBy, 'mgr-2');
  assert.equal(w.gw.approve(r.approval.id, w.tokens.mgr).detail, 'state_approved', 'cannot decide twice');
});

test('RBAC can be reconfigured or disabled (role table is data, not code)', async () => {
  const w = world({ gw: { approverRoles: { R3: ['viewer'] } } }); const r = await w.call('agent', 'social.post_publish', PUBLISH());
  assert.equal(w.gw.approve(r.approval.id, w.tokens.mgr).ok, false); assert.equal(w.gw.approve(r.approval.id, w.tokens.viewer).ok, true);
  const w2 = world({ gw: { approverRoles: null } }); const r2 = await w2.call('agent', 'social.post_publish', PUBLISH());
  assert.equal(w2.gw.approve(r2.approval.id, w2.tokens.viewer).ok, true);
});

test('listPending / approve / reject surface: only unexpired pending requests, redacted payloads, audited decisions', async () => {
  const w = world(); const a = await w.call('agent', 'social.post_publish', PUBLISH(1, { caption: 'lien he 0900000001 hoac a@b.test' })); const b = await w.call('agent', 'social.post_publish', PUBLISH(2));
  const list = w.gw.listPending({ tenantId: A }); assert.deepEqual(list.map((x) => x.id), [a.approval.id, b.approval.id]);
  assert.ok(!JSON.stringify(list).includes('0900000001') && !JSON.stringify(list).includes('a@b.test'), 'stored payload is redacted');
  w.gw.reject(a.approval.id, w.tokens.mgr, 'no'); w.gw.approve(b.approval.id, w.tokens.mgr);
  assert.deepEqual(w.gw.listPending({ tenantId: A }), []);
  const kinds = w.gw.audit.entries().map((e) => e.eventType); assert.ok(kinds.includes('approval.rejected') && kinds.includes('approval.granted') && kinds.includes('approval.requested'));
});

test('write calls with approval ids but no approval need are unaffected; reads never create approvals', async () => {
  const w = world(); const r = await w.call('agent', 'crm.contact_upsert', WRITE(1), { approvalId: 'apr-0001' });
  assert.equal(r.ok, true); assert.equal(w.gw.listPending().length, 0);
});
