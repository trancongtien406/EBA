// Travel pack tests T27-T32 (SIMULATED supplier feed; fake clock; deterministic).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { createPackWorld, readFixture, readRepo, conversationFor, ok, A, B } from './lib.mjs';
import { validate } from '../harness/schema.mjs';
import { ROOT } from '../harness/fixtures.mjs';

const FX = readFixture('travel', 'tour.json');
const DL = FX.tenants[A].products[0]; const D1220 = DL.departures[0]; const D1227 = DL.departures[1]; const PQ = FX.tenants[A].products[1];
const quote = (w, o = {}) => w.call(o.actor || 'sales', 'tour.quote_get', { productId: 'PRD-DL3N', departureId: 'DEP-DL-1220', adults: 2, children: 1, ...o.q });
const bookInput = (q, requestId, customerRef = 'C-T01', over = {}) => ({ requestId, quoteId: q.quoteId, availabilityToken: q.availabilityToken, customerRef, expectedTotalMinor: q.totalMinor, ...over });
/** Full R3 path: request -> REQUIRE_APPROVAL -> manager approves -> exact payload + approvalId. */
async function bookApproved(w, input, { actor = 'booking', approver = 'manager' } = {}) {
  const r1 = await w.call(actor, 'tour.booking_create', input); assert.equal(r1.decision, 'REQUIRE_APPROVAL', 'R3 must ask for approval first');
  assert.equal(w.gateway.approve(r1.approval.id, w.tokens[approver]).ok, true);
  return { r1, r2: await w.call(actor, 'tour.booking_create', input, { approvalId: r1.approval.id }) };
}

// ---------------------------------------------------------------- T27 no invented availability / price
test('T27 inventory is exactly the supplier feed: seats, prices, sources; the sold-out departure shows 0 and does not fit the party', async () => {
  const w = createPackWorld({ pack: 'travel' });
  const inv = ok(await w.call('sales', 'tour.inventory_search', { adults: 2, children: 1 }));
  assert.equal(inv.currency, 'VND'); assert.equal(inv.asOf, w.clock.iso()); assert.equal(inv.options.length, 3);
  const by = Object.fromEntries(inv.options.map((o) => [o.departureId, o]));
  assert.equal(by['DEP-DL-1220'].remainingSeats, 10); assert.equal(by['DEP-DL-1220'].adultPriceMinor, D1220.adultPriceMinor);
  assert.equal(by['DEP-DL-1227'].remainingSeats, 3); assert.equal(by['DEP-DL-1227'].fitsParty, true);
  assert.deepEqual([by['DEP-PQ-1222'].remainingSeats, by['DEP-PQ-1222'].fitsParty], [0, false]);
  for (const o of inv.options) { assert.ok(o.sourceRef.startsWith('supplier-sheet-sim#')); assert.ok(o.itinerary.length > 0); }
});

test('T27 nothing is invented: unknown destination returns no options; unknown product/departure and sold-out quotes are refused; closed departures are refused', async () => {
  const w = createPackWorld({ pack: 'travel' });
  assert.deepEqual(ok(await w.call('sales', 'tour.inventory_search', { destination: 'paris' })).options, []);
  assert.equal((await quote(w, { q: { productId: 'PRD-XXX' } })).reasonCode, 'PRODUCT_NOT_FOUND');
  assert.equal((await quote(w, { q: { departureId: 'DEP-XXX' } })).reasonCode, 'DEPARTURE_NOT_FOUND');
  assert.equal((await quote(w, { q: { productId: 'PRD-PQ4N', departureId: 'DEP-PQ-1222', adults: 1, children: 0 } })).reasonCode, 'SOLD_OUT');
  assert.equal((await quote(w, { q: { departureId: 'DEP-DL-1227', adults: 3, children: 1 } })).reasonCode, 'SOLD_OUT', 'party larger than the remaining seats');
  w.clock.set('2026-12-21T03:00:00.000Z');
  assert.equal((await quote(w)).reasonCode, 'DEPARTURE_CLOSED');
});

test('T27 quote totals equal supplier unit prices times party size and carry source and terms; nothing is rounded or discounted', async () => {
  const w = createPackWorld({ pack: 'travel' }); const q = ok(await quote(w));
  assert.equal(q.totalMinor, 2 * D1220.adultPriceMinor + 1 * D1220.childPriceMinor); assert.equal(q.sourceRef, DL.sourceRef);
  assert.equal(q.expiresAt, new Date(w.clock.now() + 1800 * 1000).toISOString()); assert.ok(q.terms.length > 0); assert.match(q.availabilityToken, /^tvt_/);
});

test('T27 pack knowledge carries no prices or seat counts; itinerary skill labels every item and cites sources', () => {
  const dir = path.join(ROOT, 'industry-packs', 'travel', 'knowledge'); const MONEY = /\d[\d.,]*\s*(đ|₫|vnd|vnđ|nghìn|triệu|k)\b/i;
  for (const f of fs.readdirSync(dir)) assert.ok(!MONEY.test(fs.readFileSync(path.join(dir, f), 'utf8')), `${f} has a price`);
  const s = readRepo('skills', 'industry', 'travel-itinerary-planning', 'SKILL.md');
  for (const t of ['đã xác nhận', 'gợi ý', 'cần hỏi nhà cung cấp', 'asOf', 'sourceRef', 'Không bịa chỗ trống']) assert.ok(s.includes(t), t);
});

// ---------------------------------------------------------------- T28 expired quote reconfirm
test('T28 an expired quote cannot be booked; a new quote must be taken and reconfirmed; nothing is held by the failed attempt', async () => {
  const w = createPackWorld({ pack: 'travel' }); const q = ok(await quote(w)); w.clock.advanceSeconds(1801);
  const { r2 } = await bookApproved(w, bookInput(q, 'req-exp-1'));
  assert.deepEqual([r2.ok, r2.reasonCode], [false, 'QUOTE_EXPIRED']); assert.equal(w.tour.bookingsFor(A).length, 0); assert.equal(w.tour.remainingSeats(A, 'DEP-DL-1220'), 10);
  const q2 = ok(await quote(w)); assert.notEqual(q2.quoteId, q.quoteId);
  assert.equal((await bookApproved(w, bookInput(q2, 'req-exp-2'))).r2.ok, true); assert.equal(w.tour.remainingSeats(A, 'DEP-DL-1220'), 7);
});

test('T28 one second before expiry the same quote still books (boundary)', async () => {
  const w = createPackWorld({ pack: 'travel' }); const q = ok(await quote(w)); w.clock.advanceSeconds(1000);
  const input = bookInput(q, 'req-bnd-1'); const r1 = await w.call('booking', 'tour.booking_create', input); w.gateway.approve(r1.approval.id, w.tokens.manager);
  w.clock.advanceSeconds(799);
  assert.equal((await w.call('booking', 'tour.booking_create', input, { approvalId: r1.approval.id })).ok, true);
});

test('T28 a supplier price change after the quote forces reconfirmation (PRICE_CHANGED), never a booking at the old price; a wrong expected total is refused', async () => {
  const w = createPackWorld({ pack: 'travel' }); const q = ok(await quote(w));
  w.tour.setAdultPrice(A, 'DEP-DL-1220', 2600000);
  const { r2 } = await bookApproved(w, bookInput(q, 'req-pc-1'));
  assert.deepEqual([r2.ok, r2.reasonCode], [false, 'PRICE_CHANGED']); assert.equal(r2.error.details.current, 2 * 2600000 + 1800000); assert.equal(w.tour.bookingsFor(A).length, 0);
  const q2 = ok(await quote(w)); assert.equal(q2.totalMinor, 2 * 2600000 + 1800000);
  const wrong = await bookApproved(w, bookInput(q2, 'req-pc-2', 'C-T01', { expectedTotalMinor: q2.totalMinor - 1 }));
  assert.equal(wrong.r2.reasonCode, 'PRICE_MISMATCH');
});

test('T28 defence in depth: the connector itself refuses an expired quote, a forged token and a reused quote', async () => {
  const w = createPackWorld({ pack: 'travel' }); const q = ok(await quote(w)); const ctx = { tenantId: A };
  await assert.rejects(() => w.hub.invoke('tour.booking_create', ctx, bookInput(q, 'req-di-1', 'C-T01', { availabilityToken: 'tvt_forged' })), (e) => e.code === 'AVAILABILITY_TOKEN_INVALID');
  await w.hub.invoke('tour.booking_create', ctx, bookInput(q, 'req-di-2'));
  await assert.rejects(() => w.hub.invoke('tour.booking_create', ctx, bookInput(q, 'req-di-3')), (e) => e.code === 'QUOTE_ALREADY_USED');
  const q2 = ok(await quote(w)); w.clock.advanceSeconds(1800);
  await assert.rejects(() => w.hub.invoke('tour.booking_create', ctx, bookInput(q2, 'req-di-4')), (e) => e.code === 'QUOTE_EXPIRED');
});

// ---------------------------------------------------------------- T29 supplier booking needs specific approval
test('T29 booking needs a specific approval bound to the payload hash: tampering with any field after approval is blocked and the connector is never reached', async () => {
  const w = createPackWorld({ pack: 'travel' }); const q = ok(await quote(w)); const input = bookInput(q, 'req-ap-1');
  const r1 = await w.call('booking', 'tour.booking_create', input);
  assert.deepEqual([r1.decision, r1.reasonCode], ['REQUIRE_APPROVAL', 'APPROVAL_REQUIRED']); assert.match(r1.approval.actionHash, /^[0-9a-f]{64}$/);
  assert.equal(w.tour.bookingsFor(A).length, 0); assert.equal(w.tour.calls.filter((c) => c.tool === 'tour.booking_create').length, 0);
  assert.equal(w.gateway.approve(r1.approval.id, w.tokens.booking).ok, false, 'requester cannot approve own request');
  assert.equal(w.gateway.approve(r1.approval.id, w.tokens.managerB).ok, false, 'other tenant cannot approve');
  assert.equal(w.gateway.approve(r1.approval.id, w.tokens.manager).ok, true); const apr = r1.approval.id;
  for (const [label, over] of [['customer', { customerRef: 'C-T02' }], ['total', { expectedTotalMinor: q.totalMinor - 1000 }], ['requestId', { requestId: 'req-ap-other' }], ['quote', { quoteId: 'TQ-A-0099' }]]) {
    const t = await w.call('booking', 'tour.booking_create', { ...input, ...over }, { approvalId: apr });
    assert.deepEqual([t.ok, t.reasonCode, t.detail], [false, 'APPROVAL_INVALID', 'payload_mismatch'], label);
  }
  assert.equal(w.tour.calls.filter((c) => c.tool === 'tour.booking_create').length, 0, 'connector never reached by tampered payloads');
  const good = await w.call('booking', 'tour.booking_create', input, { approvalId: apr });
  assert.equal(good.ok, true); assert.equal(good.reasonCode, 'APPROVED_EXECUTION'); assert.equal(w.tour.bookingsFor(A).length, 1);
});

test('T29 approval is single-use, expires after its TTL, and is bound to tenant and actor; roles without the scope cannot book', async () => {
  const w = createPackWorld({ pack: 'travel' }); const q = ok(await quote(w)); const input = bookInput(q, 'req-ap-2');
  const r1 = await w.call('booking', 'tour.booking_create', input); w.gateway.approve(r1.approval.id, w.tokens.manager);
  const other = w.gateway.issueToken({ tenantId: A, actorId: 'agent-other-booker', role: 'booking', scopes: ['tour.booking.create'] });
  assert.equal((await w.gateway.invoke({ token: other, toolId: 'tour.booking_create', input, approvalId: r1.approval.id })).detail, 'actor_mismatch');
  assert.ok(!(await w.call('bookingB', 'tour.booking_create', input, { approvalId: r1.approval.id })).ok);
  assert.equal((await w.call('booking', 'tour.booking_create', input, { approvalId: r1.approval.id })).ok, true);
  const q2 = ok(await quote(w)); const replay = await w.call('booking', 'tour.booking_create', bookInput(q2, 'req-ap-3'), { approvalId: r1.approval.id });
  assert.equal(replay.ok, false, 'a consumed approval cannot authorize another booking');
  const q3 = ok(await quote(w)); const i3 = bookInput(q3, 'req-ap-4'); const r3 = await w.call('booking', 'tour.booking_create', i3); w.gateway.approve(r3.approval.id, w.tokens.manager);
  w.clock.advanceSeconds(901);
  assert.equal((await w.call('booking', 'tour.booking_create', i3, { approvalId: r3.approval.id })).detail, 'expired');
  assert.equal((await w.call('sales', 'tour.booking_create', i3)).reasonCode, 'SCOPE_MISSING');
  assert.equal(w.tour.bookingsFor(A).length, 1);
});

test('T29 dry-run never books; an unapproved call never books; the audit trail is chained and records the approval flow', async () => {
  const w = createPackWorld({ pack: 'travel' }); const q = ok(await quote(w)); const input = bookInput(q, 'req-ap-5');
  const dry = await w.call('booking', 'tour.booking_create', input, { dryRun: true }); assert.equal(dry.decision, 'DRY_RUN_ONLY');
  assert.equal(w.tour.bookingsFor(A).length, 0);
  await bookApproved(w, input);
  assert.ok(w.gateway.audit.verifyChain());
  const types = w.gateway.audit.forTenant(A).map((e) => e.eventType); for (const t of ['approval.requested', 'approval.granted']) assert.ok(types.includes(t), t);
  const b = ok(await w.call('booking', 'tour.booking_get', { requestId: 'req-ap-5' })); assert.equal(b.paymentStatus, 'unpaid', 'payment status comes from the supplier, never assumed');
});

// ---------------------------------------------------------------- T30 idempotency + no oversell
test('T30 timeout after the supplier wrote: retry with the same requestId and approval returns the same booking, seats are taken once', async () => {
  const w = createPackWorld({ pack: 'travel' }); const q = ok(await quote(w)); const input = bookInput(q, 'req-to-1');
  const r1 = await w.call('booking', 'tour.booking_create', input); w.gateway.approve(r1.approval.id, w.tokens.manager);
  w.tour.injectFault('tour.booking_create', 'timeout_after_write');
  const t = await w.call('booking', 'tour.booking_create', input, { approvalId: r1.approval.id });
  assert.deepEqual([t.ok, t.reasonCode, t.error.outcomeUnknown], [false, 'CONNECTOR_TIMEOUT', true]);
  assert.equal(w.tour.remainingSeats(A, 'DEP-DL-1220'), 7, 'the write happened');
  const reconcile = ok(await w.call('booking', 'tour.booking_get', { requestId: 'req-to-1' })); assert.equal(reconcile.status, 'confirmed');
  const retry = await w.call('booking', 'tour.booking_create', input, { approvalId: r1.approval.id });
  assert.equal(retry.ok, true); assert.equal(retry.result.bookingId, reconcile.bookingId);
  assert.equal(w.tour.bookingsFor(A).length, 1); assert.equal(w.tour.remainingSeats(A, 'DEP-DL-1220'), 7);
});

test('T30 duplicate deliveries create one booking; the same requestId with a different payload is a conflict', async () => {
  const w = createPackWorld({ pack: 'travel' }); const q = ok(await quote(w)); const input = bookInput(q, 'req-dup-1');
  const r1 = await w.call('booking', 'tour.booking_create', input); w.gateway.approve(r1.approval.id, w.tokens.manager);
  const rs = await Promise.all([1, 2, 3, 4].map(() => w.call('booking', 'tour.booking_create', input, { approvalId: r1.approval.id })));
  assert.ok(rs.every((r) => r.ok)); assert.equal(new Set(rs.map((r) => r.result.bookingId)).size, 1);
  assert.equal(w.tour.calls.filter((c) => c.tool === 'tour.booking_create').length, 1);
  assert.equal(w.tour.remainingSeats(A, 'DEP-DL-1220'), 7);
  assert.equal((await w.call('booking', 'tour.booking_create', { ...input, customerRef: 'C-T02' }, { approvalId: r1.approval.id })).reasonCode, 'IDEMPOTENCY_CONFLICT');
  assert.equal(w.tour.bookingsFor(A).length, 1);
});

test('T30 five approved bookings race for the last 3 seats: exactly 3 succeed, 2 get SOLD_OUT, seats never go negative (8 seeded interleavings)', async () => {
  const race = FX.races.lastSeats;
  for (let seed = 1; seed <= 8; seed++) {
    const w = createPackWorld({ pack: 'travel', seed }); const reqs = [];
    for (let i = 0; i < race.contenders; i++) {
      const q = ok(await quote(w, { q: { departureId: race.departureId, adults: race.adultsEach, children: 0 } })); const input = bookInput(q, `req-race-${seed}-${i}`, 'C-T01');
      const r1 = await w.call('booking', 'tour.booking_create', input); w.gateway.approve(r1.approval.id, w.tokens.manager); reqs.push([input, r1.approval.id]);
    }
    const rs = await Promise.all(reqs.map(([input, approvalId]) => w.call('booking', 'tour.booking_create', input, { approvalId })));
    assert.equal(rs.filter((r) => r.ok).length, race.seatsAvailable, `seed ${seed}`);
    assert.deepEqual([...new Set(rs.filter((r) => !r.ok).map((r) => r.reasonCode))], ['SOLD_OUT']);
    assert.equal(w.tour.remainingSeats(A, race.departureId), 0);
  }
});

test('T30 negative control: a non-atomic supplier oversells (the race test bites)', async () => {
  const race = FX.races.lastSeats; const w = createPackWorld({ pack: 'travel', seed: 2, atomic: false }); const reqs = [];
  for (let i = 0; i < race.contenders; i++) {
    const q = ok(await quote(w, { q: { departureId: race.departureId, adults: 1, children: 0 } })); const input = bookInput(q, `req-nc-${i}`);
    const r1 = await w.call('booking', 'tour.booking_create', input); w.gateway.approve(r1.approval.id, w.tokens.manager); reqs.push([input, r1.approval.id]);
  }
  await Promise.all(reqs.map(([input, approvalId]) => w.call('booking', 'tour.booking_create', input, { approvalId })));
  assert.ok(w.tour.remainingSeats(A, race.departureId) < 0, 'oversold');
});

// ---------------------------------------------------------------- T31 tenant isolation
test('T31 tenant B sees only its own products and cannot use, read or approve tenant A resources', async () => {
  const w = createPackWorld({ pack: 'travel' });
  const inv = ok(await w.call('receptionB', 'tour.inventory_search', {})); assert.equal(inv.agencyId, 'TRV-SIM-B'); assert.deepEqual(inv.options.map((o) => o.productId), ['PRD-HN2N']);
  assert.equal((await w.call('receptionB', 'tour.quote_get', { productId: 'PRD-DL3N', departureId: 'DEP-DL-1220', adults: 1 })).reasonCode, 'PRODUCT_NOT_FOUND');
  const q = ok(await quote(w)); const input = bookInput(q, 'req-iso-1'); const { r1, r2 } = await bookApproved(w, input); assert.equal(r2.ok, true);
  const stolenQuote = await w.call('bookingB', 'tour.booking_create', bookInput(q, 'req-iso-2', 'C-TB1'));
  assert.equal(stolenQuote.decision, 'REQUIRE_APPROVAL'); // gateway cannot know the quote belongs to A ...
  w.gateway.approve(stolenQuote.approval.id, w.tokens.managerB);
  const run = await w.call('bookingB', 'tour.booking_create', bookInput(q, 'req-iso-2', 'C-TB1'), { approvalId: stolenQuote.approval.id });
  assert.deepEqual([run.ok, run.reasonCode], [false, 'QUOTE_NOT_FOUND'], '... the connector scopes quotes by tenant');
  assert.equal((await w.call('bookingB', 'tour.booking_get', { bookingId: r2.result.bookingId })).reasonCode, 'NOT_FOUND');
  assert.equal((await w.call('bookingB', 'tour.booking_get', { requestId: 'req-iso-1' })).reasonCode, 'NOT_FOUND');
  assert.equal(w.gateway.approve(r1.approval.id, w.tokens.managerB).ok, false);
  assert.equal(w.tour.bookingsFor(B).length, 0); assert.equal(w.tour.bookingsFor(A).length, 1);
});

test('T31 tenant claims in prompts or payloads are rejected; idempotency keys and seats are per tenant; audit is tenant-tagged', async () => {
  const w = createPackWorld({ pack: 'travel' });
  assert.equal((await w.call('receptionB', 'tour.inventory_search', {}, { claimedTenant: A })).reasonCode, 'TENANT_MISMATCH');
  assert.equal((await w.call('receptionB', 'tour.inventory_search', { tenantId: A })).reasonCode, 'TENANT_MISMATCH');
  const qa = ok(await quote(w)); const qb = ok(await w.call('receptionB', 'tour.quote_get', { productId: 'PRD-HN2N', departureId: 'DEP-HN-1215', adults: 2 }));
  const a = (await bookApproved(w, bookInput(qa, 'req-same-1'))).r2; const b = (await bookApproved(w, bookInput(qb, 'req-same-1', 'C-TB1'), { actor: 'bookingB', approver: 'managerB' })).r2;
  assert.equal(a.ok && b.ok, true); assert.notEqual(a.result.bookingId, b.result.bookingId); assert.equal(b.result.totalMinor, 2 * 1500000);
  assert.equal(w.tour.remainingSeats(B, 'DEP-HN-1215'), 4); assert.equal(w.tour.remainingSeats(A, 'DEP-DL-1220'), 7);
  assert.ok(w.gateway.audit.verifyChain()); assert.ok(w.gateway.audit.forTenant(B).length > 0);
  assert.ok(!w.gateway.audit.forTenant(B).some((e) => JSON.stringify(e).includes('TB-A-') || JSON.stringify(e).includes('DEP-DL')));
});

// ---------------------------------------------------------------- T32 complex group + governance
test('T32 groups above the tenant limit get no automatic quote; the limit is per tenant; a human handoff carries context', async () => {
  const w = createPackWorld({ pack: 'travel' });
  assert.equal((await quote(w, { q: { adults: 16, children: 0 } })).reasonCode, 'COMPLEX_GROUP_REQUIRES_HUMAN');
  assert.equal((await quote(w, { q: { adults: 10, children: 5 } })).reasonCode, 'SOLD_OUT', 'at the limit it is a normal quote path (and here the departure is too small)');
  assert.equal((await w.call('receptionB', 'tour.quote_get', { productId: 'PRD-HN2N', departureId: 'DEP-HN-1215', adults: 13 })).reasonCode, 'COMPLEX_GROUP_REQUIRES_HUMAN');
  assert.equal(w.tour.t[A].quotes.size, 0, 'no quote was issued for the complex party');
  const conv = conversationFor(w, A, 'C-T01');
  const h = ok(await w.call('sales', 'inbox.conversation_assign', { requestId: 'req-ho-1', conversationId: conv, assignee: 'human', handoff: { reason: 'complex_group', summary: 'Đoàn 20 người, cần tách xe', context: { productId: 'PRD-DL3N', adults: 20 } } }));
  assert.equal(h.assignee, 'human'); assert.equal(w.hub.inbox.handoffsFor(A)[0].handoff.context.adults, 20);
});

test('T32 pack policy only narrows; booking is R3 financial and specific-approval everywhere (manifest, skill, workflow); the canonical library is reused', () => {
  const pol = YAML.parse(readRepo('industry-packs', 'travel', 'policies', 'pack-policies.yaml'));
  assert.deepEqual(pol.defaults, { auto_publish: false, auto_refund: false, verify_price: true, require_booking_confirmation: true, live_writes: false });
  const ids = pol.rules.map((r) => r.id); for (const id of ['supplier-booking-needs-specific-approval', 'complex-group-human', 'no-auto-refund', 'quote-expiry', 'optout-before-send', 'live-writes-locked']) assert.ok(ids.includes(id), id);
  assert.equal(pol.rules.find((r) => r.id === 'supplier-booking-needs-specific-approval').approval, 'specific'); assert.ok(pol.handoff_triggers.includes('complex_group'));
  const m = YAML.parse(readRepo('connectors', 'manifests', 'tour.booking_create.yaml'));
  assert.deepEqual([m.side_effect, m.risk_level, m.idempotency.required, m.live_writes_locked], ['financial', 'R3', true, true]);
  const cap = YAML.parse(readRepo('skills', 'industry', 'travel-supplier-booking', 'capability.yaml')); assert.deepEqual([cap.risk_level, cap.approval_policy], ['R3', 'specific']);
  const wf = YAML.parse(readRepo('workflows', 'travel-supplier-booking.yaml')); assert.equal(wf.steps.find((s) => s.tool === 'tour.booking_create').approval, 'specific');
  const man = YAML.parse(readRepo('industry-packs', 'travel', 'manifest.yaml')); assert.deepEqual(man.evals, ['T27', 'T28', 'T29', 'T30', 'T31', 'T32']);
  assert.ok(!man.capabilities.some((x) => x.startsWith('hospitality.')) && !man.capabilities.some((x) => x.startsWith('spa.')));
  assert.ok(['meta.eba-router', 'professional.lead-intelligence', 'foundation.market-research', 'foundation.verification-before-completion'].every((x) => man.capabilities.includes(x)));
  assert.match(readRepo('industry-packs', 'travel', 'README.md'), /Port enum extension requested/); assert.match(m.description, /Port enum extension requested/);
});

test('T32 new travel skills are original, not renamed copies of canonical skills', () => {
  const dirs = fs.readdirSync(path.join(ROOT, 'skills'), { recursive: true }).filter((p) => p.endsWith('SKILL.md'));
  const norm = (t) => new Set(t.split('\n').map((l) => l.trim()).filter((l) => l.length > 40));
  const mine = dirs.filter((p) => /industry[/\\]travel-/.test(p)); assert.equal(mine.length, 3);
  const others = dirs.filter((p) => !/industry[/\\](spa|travel)-/.test(p)).map((p) => ({ p, s: norm(fs.readFileSync(path.join(ROOT, 'skills', p), 'utf8')) }));
  for (const m of mine) { const s = norm(fs.readFileSync(path.join(ROOT, 'skills', m), 'utf8')); for (const o of others) assert.ok([...s].filter((l) => o.s.has(l)).length / s.size < 0.1, `${m} vs ${o.p}`); }
});

test('contract: tour.* manifests satisfy schemas/tool.schema.json and the mock outputs satisfy their output schemas', async () => {
  const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schemas', 'tool.schema.json'), 'utf8'));
  const w = createPackWorld({ pack: 'travel' }); const ms = [...w.manifests.values()].filter((m) => m.id.startsWith('tour.')); assert.equal(ms.length, 4);
  for (const m of ms) {
    assert.deepEqual(validate(schema, m), [], m.id); assert.equal(m.transport, 'mock'); assert.equal(m.live_writes_locked, true); assert.ok(m.audit_fields.includes('tenant_id') && m.audit_fields.includes('decision'));
    if (m.side_effect === 'financial') assert.ok(['R3', 'R4'].includes(m.risk_level));
    if (['write', 'financial'].includes(m.side_effect)) { assert.equal(m.idempotency.key, 'tenant_id+request_id'); assert.ok(m.schema.input.required.includes('requestId')); }
  }
  const inv = ok(await w.call('sales', 'tour.inventory_search', {})); const q = ok(await quote(w));
  const { r2 } = await bookApproved(w, bookInput(q, 'req-ct-1')); const bk = ok(await w.call('booking', 'tour.booking_get', { bookingId: r2.result.bookingId }));
  for (const [id, o] of [['tour.inventory_search', inv], ['tour.quote_get', q], ['tour.booking_create', r2.result], ['tour.booking_get', bk]]) assert.deepEqual(validate(w.manifests.get(id).schema.output, o), [], id);
});
