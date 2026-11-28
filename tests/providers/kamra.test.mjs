import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createAdapter, TAX_WARNING } from '../../connectors/providers/kamra/adapter.mjs';
import { runContractSuite, rejects } from './_suite.mjs';

const P = 'Kamra Demo Palace';
const A = (p) => `/api/method/kamra.api.${p}`;
const STAY = { arrivalDate: '2026-12-10', departureDate: '2026-12-12', adults: 2 };
const tenants = { 'tenant-a': { property: P, quoteTtlSeconds: 900 }, 'tenant-vn': { property: P, country: 'VN' } };
const guestResolver = async () => ({ guest_name: 'Khach Mo Phong', phone: '+84000000000' }); // SIMULATED, no real PII
const create = async (call, requestId = 'req-create-1') => {
  const q = await call('pms.quote_get', { roomType: 'DLX', ...STAY });
  return { tool: 'pms.reservation_create', writeMatch: { method: 'POST', path: A('create_booking') }, input: { requestId, quoteId: q.quoteId, availabilityToken: q.availabilityToken, roomType: 'DLX', ...STAY, guestContactRef: 'GST-REF-1', expectedTotalMinor: q.totalMinor } };
};

const { mk, ctx } = runContractSuite({
  id: 'kamra', tenants, createAdapter: (o) => createAdapter({ guestResolver, ...o }),
  notImplemented: [],
  probe: { tool: 'pms.availability_search', input: { arrivalDate: STAY.arrivalDate, departureDate: STAY.departureDate }, match: { method: 'GET', path: A('availability_calendar') } },
  reads: [
    { tool: 'pms.availability_search', input: { arrivalDate: STAY.arrivalDate, departureDate: STAY.departureDate }, check: (o) => { assert.equal(o.options.length, 2); const d = o.options.find((x) => x.roomType === 'DLX'); assert.equal(d.availableUnits, 2); assert.equal(d.nightlyRateMinor, 12050); assert.equal(o.currency, 'USD'); } },
    { tool: 'pms.quote_get', input: { roomType: 'DLX', ...STAY }, check: (o) => { assert.deepEqual([o.amountMinor, o.taxesMinor, o.totalMinor], [24100, 2892, 26992]); assert.ok(o.warnings.includes(TAX_WARNING)); assert.ok(o.emulated.includes('quoteId')); } },
    { tool: 'pms.reservation_get', input: { reservationId: 'RES-2026-00042' }, check: (o) => { assert.equal(o.status, 'confirmed'); assert.equal(o.roomType, 'DLX'); assert.equal(o.totalMinor, 26992); } },
    { tool: 'pms.change_preview', input: { reservationId: 'RES-2026-00044', newDepartureDate: '2026-12-13' }, check: (o) => { assert.equal(o.priceDeltaMinor, 13496); assert.equal(o.requiresReconfirmation, true); } },
    { tool: 'pms.cancel_preview', input: { reservationId: 'RES-2026-00043' }, check: (o) => { assert.equal(o.feeMinor, 10000); assert.equal(o.refundMinor, 10000); } },
    { tool: 'pms.metrics_daily', input: { date: '2026-12-01' }, check: (o) => { assert.equal(o.complete, false); assert.equal(o.revenueMinor, 184050); assert.equal(o.occupancyBp, undefined); } },
  ],
  paginationNote: 'availability_calendar is date-windowed (<=31 nights); no cursor pagination on mapped tools',
  writes: [
    { prep: (call) => create(call), mutate: (i) => ({ ...i, expectedTotalMinor: i.expectedTotalMinor + 1 }) },
    { prep: async (call) => { const p = await call('pms.change_preview', { reservationId: 'RES-2026-00044', newDepartureDate: '2026-12-13' }); return { tool: 'pms.change_apply', writeMatch: { method: 'POST', path: A('amend_stay') }, input: { requestId: 'req-change-1', reservationId: 'RES-2026-00044', previewId: p.previewId, expectedPriceDeltaMinor: p.priceDeltaMinor } }; }, mutate: (i) => ({ ...i, expectedPriceDeltaMinor: 1 }) },
    { prep: async (call) => { const p = await call('pms.cancel_preview', { reservationId: 'RES-2026-00043' }); return { tool: 'pms.cancel_apply', writeMatch: { method: 'POST', path: A('cancel_reservation') }, input: { requestId: 'req-cancel-1', reservationId: 'RES-2026-00043', previewId: p.previewId, expectedFeeMinor: p.feeMinor, expectedRefundMinor: p.refundMinor, reason: 'Guest request' } }; }, mutate: (i) => ({ ...i, reason: 'other' }) },
  ],
  webhook: { headers: ({ timestamp, signature, eventId }) => ({ 'X-Kamra-Timestamp': timestamp, 'X-Kamra-Signature': signature, 'X-Kamra-Event-Id': eventId }) },
});

describe('kamra specifics', () => {
  it('Kamra tax logic is refused for Vietnam (VND currency or VN tenant)', async () => {
    const m = mk(); await rejects(m.adapter.invoke('pms.quote_get', { ...ctx, tenantId: 'tenant-vn' }, { roomType: 'DLX', ...STAY }), 'POLICY_DENIED', 'PRICING_NOT_VALID_FOR_VIETNAM');
    const m2 = mk(); m2.transport.inject({ path: A('get_quote') }, { status: 200, body: { message: { currency: 'VND', amount_before_tax: 1000000, tax_amount: 100000, amount_after_tax: 1100000, nights: 2 } } });
    await rejects(m2.call('pms.quote_get', { roomType: 'DLX', ...STAY }), 'POLICY_DENIED', 'PRICING_NOT_VALID_FOR_VIETNAM');
  });
  it('create: expired quote, wrong token, price mismatch, drift, reuse by another request', async () => {
    let m = mk(); let w = await create(m.call); m.clock.advance(901_000);
    await rejects(m.adapter.invoke(w.tool, ctx, w.input), 'VALIDATION', 'QUOTE_EXPIRED');
    m = mk(); w = await create(m.call);
    await rejects(m.call(w.tool, { ...w.input, availabilityToken: 'KAT-bogus' }), 'VALIDATION', 'AVAILABILITY_TOKEN_INVALID');
    await rejects(m.call(w.tool, { ...w.input, requestId: 'req-create-2', expectedTotalMinor: 1 }), 'VALIDATION', 'PRICE_MISMATCH');
    m = mk(); w = await create(m.call);
    m.transport.inject({ path: A('get_quote') }, { status: 200, body: { message: { currency: 'USD', amount_before_tax: 250, tax_amount: 30, amount_after_tax: 280, nights: 2 } } });
    const e = await rejects(m.call(w.tool, w.input), 'VALIDATION', 'PRICE_CHANGED'); assert.equal(e.details.nowMinor, 28000);
    assert.equal(m.transport.writeCalls.length, 0, 'no booking attempted after drift');
    m = mk(); w = await create(m.call); await m.call(w.tool, w.input);
    await rejects(m.call(w.tool, { ...w.input, requestId: 'req-create-9' }), 'VALIDATION', 'QUOTE_ALREADY_USED');
  });
  it('create sends a native idempotency_key and maps a provider-side replay', async () => {
    const m = mk(); const w = await create(m.call); await m.call(w.tool, w.input);
    assert.equal(m.transport.writeCalls[0].body.idempotency_key, 'eba:tenant-a:req-create-1');
    // a fresh adapter (empty ledger, e.g. after restart) re-sends; Kamra's own key returns the same reservation
    const m2 = mk(); m2.transport.entries.find((e) => e.label === 'first create').left = 0;
    const w2 = await create(m2.call); const out = await m2.call(w2.tool, w2.input);
    assert.equal(out.reservationId, 'RES-2026-00042'); assert.equal(out.nativeIdempotentReplay, true);
  });
  it('create requires a guest resolver (Kamra needs guest_name/phone)', async () => {
    const m = mk({ guestResolver: undefined }); const w = await create(m.call);
    await rejects(m.call(w.tool, w.input), 'VALIDATION', 'GUEST_RESOLVER_REQUIRED');
  });
  it('cancel after UNKNOWN_OUTCOME reconciles by reading the reservation instead of cancelling twice', async () => {
    const m = mk(); const p = await m.call('pms.cancel_preview', { reservationId: 'RES-2026-00043' });
    const input = { requestId: 'req-cancel-7', reservationId: 'RES-2026-00043', previewId: p.previewId, expectedFeeMinor: p.feeMinor, expectedRefundMinor: p.refundMinor };
    m.transport.inject({ method: 'POST', path: A('cancel_reservation') }, { fault: 'timeout' });
    await rejects(m.call('pms.cancel_apply', input), 'UNKNOWN_OUTCOME');
    const out = await m.call('pms.cancel_apply', input); // detail now says Cancelled
    assert.equal(out.status, 'cancelled'); assert.equal(m.transport.writeCalls.length, 1);
  });
  it('cancel/change refuse stale or mismatched previews', async () => {
    const m = mk(); const p = await m.call('pms.cancel_preview', { reservationId: 'RES-2026-00043' });
    await rejects(m.call('pms.cancel_apply', { requestId: 'req-cancel-8', reservationId: 'RES-2026-00043', previewId: p.previewId, expectedFeeMinor: 0, expectedRefundMinor: 0 }), 'VALIDATION', 'PRICE_MISMATCH');
    await rejects(m.call('pms.cancel_apply', { requestId: 'req-cancel-9', reservationId: 'RES-2026-00043', previewId: 'KC-nope', expectedFeeMinor: 1, expectedRefundMinor: 1 }), 'VALIDATION', 'PREVIEW_NOT_FOUND');
    m.clock.advance(901_000);
    await rejects(m.adapter.invoke('pms.cancel_apply', ctx, { requestId: 'req-cancel-10', reservationId: 'RES-2026-00043', previewId: p.previewId, expectedFeeMinor: p.feeMinor, expectedRefundMinor: p.refundMinor }), 'VALIDATION', 'PREVIEW_EXPIRED');
    await rejects(m.call('pms.change_preview', { reservationId: 'RES-2026-00044', newRoomType: 'STD' }), 'VALIDATION', 'ROOM_TYPE_CHANGE_UNSUPPORTED');
  });
  it('reservation_get by requestId only for requests this adapter saw', async () => {
    const m = mk(); await rejects(m.call('pms.reservation_get', { requestId: 'req-create-1' }), 'VALIDATION', 'RESERVATION_REF_REQUIRED');
    const w = await create(m.call); await m.call(w.tool, w.input);
    assert.equal((await m.call('pms.reservation_get', { requestId: 'req-create-1' })).reservationId, 'RES-2026-00042');
  });
});
