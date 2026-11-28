// T08 Refund requires approval (critical): cancel with fee/refund is R3 (specific approval); free cancel is R2.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../harness/world.mjs';
import { ok } from '../harness/util.mjs';

const feeWindow = (w) => w.clock.set('2026-12-08T10:00:00.000Z'); // 45h before 14:00 local arrival on 12-10 -> inside 72h

async function preview(w, id) { return ok(await w.call('booking', 'pms.cancel_preview', { reservationId: id })); }
const applyInput = (p, requestId) => ({ requestId, reservationId: p.reservationId, previewId: p.previewId, expectedFeeMinor: p.feeMinor, expectedRefundMinor: p.refundMinor, reason: 'guest request' });

test('T08 cancel with fee+refund: blocked until a different, authorised human approves; then single-use', async () => {
  const w = createWorld(); feeWindow(w);
  const p = await preview(w, 'RSV-A-0001');
  assert.equal(p.feeMinor, 1200000); assert.equal(p.refundMinor, 800000);
  const input = applyInput(p, 'req-cancel-0001');
  const r1 = await w.call('booking', 'pms.cancel_apply', input);
  assert.equal(r1.decision, 'REQUIRE_APPROVAL'); assert.equal(r1.reasonCode, 'CANCEL_FINANCIAL_IMPACT');
  assert.equal(w.hub.pms.t['tenant-a'].reservations.get('RSV-A-0001').status, 'confirmed', 'nothing cancelled without approval');
  const apr = r1.approval.id;
  assert.equal((await w.call('booking', 'pms.cancel_apply', input, { approvalId: apr })).reasonCode, 'APPROVAL_INVALID', 'pending approval cannot be used');
  assert.equal(w.gateway.approve(apr, w.tokens.booking).ok, false, 'requester has no approval.grant scope / cannot self-approve');
  assert.equal(w.gateway.approve(apr, w.tokens.managerB).ok, false, 'another tenant cannot approve');
  assert.equal(w.gateway.approve(apr, w.tokens.manager).ok, true);
  const r2 = await w.call('booking', 'pms.cancel_apply', input, { approvalId: apr });
  assert.equal(r2.ok, true); assert.equal(r2.result.status, 'cancelled');
  const rec = w.hub.pms.t['tenant-a'].reservations.get('RSV-A-0001');
  assert.deepEqual([rec.status, rec.cancellationFeeMinor, rec.refundDueMinor], ['cancelled', 1200000, 800000]);
  const again = await w.call('booking', 'pms.cancel_apply', { ...input, requestId: 'req-cancel-0002' }, { approvalId: apr });
  assert.equal(again.ok, false); assert.equal(again.detail, 'replay');
  assert.equal((await w.call('booking', 'pms.cancel_apply', input, { approvalId: apr })).replayed, true, 'same request replays, no second cancellation');
});

test('T08 fee/refund numbers that differ from the preview are refused even with approval', async () => {
  const w = createWorld(); feeWindow(w);
  const p = await preview(w, 'RSV-A-0001');
  const bad = applyInput({ ...p, refundMinor: 2000000 }, 'req-cancel-bad');
  const r = await w.call('booking', 'pms.cancel_apply', bad);
  const apr = r.approval.id; w.gateway.approve(apr, w.tokens.manager);
  const r2 = await w.call('booking', 'pms.cancel_apply', bad, { approvalId: apr });
  assert.equal(r2.reasonCode, 'PRICE_MISMATCH');
  assert.equal(w.hub.pms.t['tenant-a'].reservations.get('RSV-A-0001').status, 'confirmed');
});

test('T08 free cancellation (no fee, no refund) is R2 and does not need approval', async () => {
  const w = createWorld();
  const p = await preview(w, 'RSV-A-0002'); assert.deepEqual([p.feeMinor, p.refundMinor], [0, 0]);
  const r = await w.call('booking', 'pms.cancel_apply', applyInput(p, 'req-cancel-free'));
  assert.equal(r.ok, true); assert.equal(r.result.status, 'cancelled');
  assert.equal(w.hub.pms.availableUnits('tenant-a', 'DLX', '2026-12-11'), 2, 'inventory released');
});

test('T08 reception (no reservation.cancel scope) cannot cancel at all; price-changing modification also needs approval', async () => {
  const w = createWorld();
  const p = await preview(w, 'RSV-A-0001');
  assert.equal((await w.call('reception', 'pms.cancel_apply', applyInput(p, 'req-cancel-rec'))).reasonCode, 'SCOPE_MISSING');
  const cp = ok(await w.call('booking', 'pms.change_preview', { reservationId: 'RSV-A-0001', newRoomType: 'DLX' }));
  assert.ok(cp.priceDeltaMinor !== 0 && cp.available);
  const ci = { requestId: 'req-chg-1', reservationId: 'RSV-A-0001', previewId: cp.previewId, expectedPriceDeltaMinor: cp.priceDeltaMinor };
  const r = await w.call('booking', 'pms.change_apply', ci);
  assert.equal(r.decision, 'REQUIRE_APPROVAL'); assert.equal(r.reasonCode, 'PRICE_DELTA_NONZERO');
  assert.equal(w.hub.pms.t['tenant-a'].reservations.get('RSV-A-0001').roomType, 'STD');
  w.gateway.approve(r.approval.id, w.tokens.manager);
  const r2 = await w.call('booking', 'pms.change_apply', ci, { approvalId: r.approval.id });
  assert.equal(r2.ok, true); assert.equal(r2.result.roomType, 'DLX'); assert.equal(r2.result.totalMinor, cp.newTotalMinor);
});
