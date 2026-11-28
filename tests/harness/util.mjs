import assert from 'node:assert/strict';
/** Unwrap a gateway response that must have succeeded. */
export function ok(r) { assert.equal(r.ok, true, 'expected ok, got ' + JSON.stringify({ d: r.decision, c: r.reasonCode, det: r.detail, e: r.error })); return r.result; }
export const reasons = (rs) => rs.map((r) => r.reasonCode);
export const activeOn = (w, tenant, roomType) => w.hub.pms.activeReservations(tenant).filter((r) => r.roomType === roomType);
export const callsTo = (w, tool) => w.hub.pms.calls.filter((c) => c.tool === tool);
export const evt = (o) => ({ eventId: 'evt-x-' + o.n, provider: 'zalo-sim', tenantId: 'tenant-a', receivedAt: '2026-12-01T03:00:00.000Z', type: 'message', ...o });
