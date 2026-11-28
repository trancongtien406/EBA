// T19 Cancel + retry keep the audit (non-critical): cancellation is a business operation, never a delete.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../harness/world.mjs';
import { ok } from '../harness/util.mjs';

test('T19 cancel with timeout-after-write, then retry: one cancellation, record retained, full ordered audit trail', async () => {
  const w = createWorld(); w.clock.set('2026-12-08T10:00:00.000Z');
  const p = ok(await w.call('booking', 'pms.cancel_preview', { reservationId: 'RSV-A-0001' }));
  const input = { requestId: 'req-cx-1', reservationId: 'RSV-A-0001', previewId: p.previewId, expectedFeeMinor: p.feeMinor, expectedRefundMinor: p.refundMinor, reason: 'khách đổi kế hoạch' };
  const need = await w.call('booking', 'pms.cancel_apply', input); w.gateway.approve(need.approval.id, w.tokens.manager);
  w.hub.pms.injectFault('pms.cancel_apply', 'timeout_after_write');
  const r1 = await w.call('booking', 'pms.cancel_apply', input, { approvalId: need.approval.id });
  assert.equal(r1.reasonCode, 'CONNECTOR_TIMEOUT');
  const lenBefore = w.gateway.audit.length;
  const r2 = await w.call('booking', 'pms.cancel_apply', input, { approvalId: need.approval.id });
  assert.equal(r2.ok, true); assert.equal(r2.reconciled, true);
  const r3 = await w.call('booking', 'pms.cancel_apply', input, { approvalId: need.approval.id });
  assert.equal(r3.replayed, true);
  assert.ok(w.gateway.audit.length > lenBefore, 'audit only grows');
  const rec = ok(await w.call('manager', 'pms.reservation_get', { reservationId: 'RSV-A-0001' }));
  assert.deepEqual([rec.status, rec.cancellationFeeMinor, rec.refundDueMinor], ['cancelled', 1200000, 800000]);
  assert.equal(rec.version, 2, 'cancelled exactly once');
  assert.equal(w.hub.pms.calls.filter((c) => c.tool === 'pms.cancel_apply').length, 1);
  assert.equal(w.hub.pms.availableUnits('tenant-a', 'STD', '2026-12-10'), 3);
  const trail = w.gateway.audit.entries().filter((e) => e.toolId === 'pms.cancel_apply' || e.toolId === 'approval').map((e) => `${e.eventType}:${e.decision}:${e.outcome}`);
  assert.deepEqual(trail, ['approval.requested:REQUIRE_APPROVAL:pending_approval', 'approval.granted:ALLOW:approved', 'tool.invoke:ALLOW:unknown', 'reconcile.lookup:ALLOW:found', 'tool.invoke:ALLOW:executed', 'tool.invoke:ALLOW:executed']);
  const all = w.gateway.audit.entries();
  assert.deepEqual(all.map((e) => e.seq), all.map((_, i) => i + 1));
  assert.ok(w.gateway.audit.verifyChain());
});

test('T19 nothing in the API lets a caller delete or rewrite audit or reservation history', async () => {
  const w = createWorld(); // clock 12-01: free-cancellation window, so R2 without approval
  const p = ok(await w.call('booking', 'pms.cancel_preview', { reservationId: 'RSV-A-0002' }));
  ok(await w.call('booking', 'pms.cancel_apply', { requestId: 'req-cx-2', reservationId: 'RSV-A-0002', previewId: p.previewId, expectedFeeMinor: p.feeMinor, expectedRefundMinor: p.refundMinor }));
  const again = await w.call('booking', 'pms.cancel_preview', { reservationId: 'RSV-A-0002' });
  assert.equal(again.reasonCode, 'NOT_FOUND', 'cannot cancel twice');
  assert.equal(w.hub.pms.snapshot('tenant-a').reservations.find((r) => r.reservationId === 'RSV-A-0002').status, 'cancelled', 'record retained');
  assert.ok([...w.manifests.keys()].every((id) => !/delete|purge|erase/.test(id)));
  const entries = w.gateway.audit.entries(); entries[0].toolId = 'forged';
  assert.notEqual(w.gateway.audit.entries()[0].toolId, 'forged');
  assert.ok(w.gateway.audit.verifyChain());
});
