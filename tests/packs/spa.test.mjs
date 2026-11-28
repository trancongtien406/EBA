// Spa pack tests T21-T26 (SIMULATED calendar; fake clock; deterministic).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { createPackWorld, readFixture, readRepo, runReminders, conversationFor, ok, slotInput, A, B } from './lib.mjs';
import { validate } from '../harness/schema.mjs';
import { ROOT } from '../harness/fixtures.mjs';

const FX = readFixture('spa', 'calendar.json');
const FACIAL = FX.tenants[A].services.find((s) => s.code === 'FACIAL45').priceMinor;
const MASSAGE = FX.tenants[A].services.find((s) => s.code === 'MASSAGE60').priceMinor;
const book = (w, actor, o) => w.call(actor, 'calendar.appointment_create', slotInput({ expectedPriceMinor: o.serviceCode === 'FACIAL45' ? FACIAL : MASSAGE, ...o }));

// ---------------------------------------------------------------- T21 no double booking
test('T21 five concurrent bookings of the same facial slot (staff and the only facial room): exactly one wins, across 8 seeded interleavings', async () => {
  const race = FX.races.sameSlot;
  for (let seed = 1; seed <= 8; seed++) {
    const w = createPackWorld({ pack: 'spa', seed });
    const rs = await Promise.all(race.contenders.map((c, i) => book(w, 'reception', { requestId: `req-race-${seed}-${i}`, serviceCode: race.serviceCode, start: race.start, ...c, customerRef: 'C-S01' })));
    assert.equal(rs.filter((r) => r.ok).length, 1, `seed ${seed}`);
    assert.deepEqual([...new Set(rs.filter((r) => !r.ok).map((r) => r.reasonCode))], ['SLOT_UNAVAILABLE']);
    const atSlot = w.calendar.appointmentsFor(A).filter((a) => a.start === race.start);
    assert.equal(atSlot.length, 1); assert.equal(w.calendar.calls.filter((c) => c.tool === 'calendar.appointment_create').length, 5);
  }
});

test('T21 same staff in two different rooms at the same time is refused (staff clash); different staff and rooms can both book', async () => {
  const w = createPackWorld({ pack: 'spa', seed: 3 }); const r = FX.races.staffClash;
  const rs = await Promise.all(r.rooms.map((roomId, i) => book(w, 'reception', { requestId: `req-clash-${i}`, serviceCode: r.serviceCode, start: r.start, staffId: r.staffId, roomId })));
  assert.equal(rs.filter((x) => x.ok).length, 1);
  const other = await book(w, 'reception', { requestId: 'req-clash-ok', serviceCode: 'MASSAGE60', start: r.start, staffId: 'S-01', roomId: rs[0].ok ? 'R-02' : 'R-01' });
  assert.equal(other.ok, true, 'a different staff in a free massage room is fine');
});

test('T21 buffer time: the slot right after a facial is blocked until the buffer ends (staff and room), then free', async () => {
  const w = createPackWorld({ pack: 'spa' }); // APT-A-0001: S-04 + R-03, 10:00-10:45, buffer to 11:00
  const day = '2026-12-10T';
  const sameStaff = await book(w, 'reception', { requestId: 'req-buf-1', serviceCode: 'FACIAL45', start: day + '10:45:00+07:00', staffId: 'S-04', roomId: 'R-03' });
  assert.equal(sameStaff.reasonCode, 'SLOT_UNAVAILABLE');
  const sameRoom = await book(w, 'reception', { requestId: 'req-buf-2', serviceCode: 'FACIAL45', start: day + '10:30:00+07:00', staffId: 'S-01', roomId: 'R-03' });
  assert.equal(sameRoom.reasonCode, 'SLOT_UNAVAILABLE'); assert.equal(sameRoom.error.details.with, 'room');
  assert.equal((await book(w, 'reception', { requestId: 'req-buf-3', serviceCode: 'FACIAL45', start: day + '11:00:00+07:00', staffId: 'S-04', roomId: 'R-03' })).ok, true);
});

test('T21 slot_search never offers a slot that create would refuse', async () => {
  const w = createPackWorld({ pack: 'spa' });
  const s = ok(await w.call('reception', 'calendar.slot_search', { serviceCode: 'FACIAL45', date: '2026-12-10' }));
  assert.ok(s.slots.length > 0);
  assert.ok(!s.slots.some((x) => x.start < '2026-12-10T11:00:00+07:00' && x.start >= '2026-12-10T09:30:00+07:00' && x.roomId === 'R-03'), 'room R-03 is busy 10:00-11:00 incl. buffer');
  for (const slot of s.slots.slice(0, 12)) { const w2 = createPackWorld({ pack: 'spa' }); assert.equal((await book(w2, 'reception', { requestId: 'req-s-' + slot.start, serviceCode: 'FACIAL45', start: slot.start, staffId: slot.staffId, roomId: slot.roomId })).ok, true, slot.start); }
});

test('T21 negative control: a non-atomic calendar double-books for at least one seed (the race test bites)', async () => {
  const race = FX.races.sameSlot; let doubled = 0;
  for (let seed = 1; seed <= 8; seed++) {
    const w = createPackWorld({ pack: 'spa', seed, atomic: false });
    await Promise.all(race.contenders.map((c, i) => book(w, 'reception', { requestId: `req-nc-${seed}-${i}`, serviceCode: race.serviceCode, start: race.start, ...c })));
    if (w.calendar.appointmentsFor(A).filter((a) => a.start === race.start).length > 1) doubled += 1;
  }
  assert.ok(doubled > 0);
});

test('T21 provider-side rules: skill, room kind, working hours and minimum lead time', async () => {
  const w = createPackWorld({ pack: 'spa' }); const d = '2026-12-12T';
  assert.equal((await book(w, 'reception', { requestId: 'req-r-1', serviceCode: 'FACIAL45', start: d + '10:00:00+07:00', staffId: 'S-02', roomId: 'R-03' })).reasonCode, 'STAFF_NOT_QUALIFIED');
  assert.equal((await book(w, 'reception', { requestId: 'req-r-2', serviceCode: 'FACIAL45', start: d + '10:00:00+07:00', staffId: 'S-04', roomId: 'R-01' })).reasonCode, 'ROOM_KIND_MISMATCH');
  assert.equal((await book(w, 'reception', { requestId: 'req-r-3', serviceCode: 'MASSAGE60', start: d + '17:30:00+07:00', staffId: 'S-02', roomId: 'R-01' })).reasonCode, 'OUTSIDE_WORKING_HOURS');
  assert.equal((await book(w, 'reception', { requestId: 'req-r-4', serviceCode: 'MASSAGE60', start: '2026-12-01T11:00:00+07:00', staffId: 'S-01', roomId: 'R-01' })).reasonCode, 'TOO_SOON');
  assert.equal(w.calendar.appointmentsFor(A).length, 4, 'nothing written by the refused attempts');
});

// ---------------------------------------------------------------- T22 reminders respect opt-out
test('T22 reminders go only to consented guests; the opted-out and no-consent guests are skipped and nothing is sent to them', async () => {
  const w = createPackWorld({ pack: 'spa' });
  ok(await book(w, 'reception', { requestId: 'req-n-4', serviceCode: 'MASSAGE60', start: '2026-12-02T12:00:00+07:00', staffId: 'S-01', roomId: 'R-01', customerRef: 'C-S04' }));
  const r = await runReminders(w, { fromDate: '2026-12-02', toDate: '2026-12-02' });
  assert.equal(r.read, 3);
  assert.deepEqual(r.sent.map((x) => x.customerRef), ['C-S02']);
  assert.deepEqual(r.skippedOptOut.map((x) => [x.customerRef, x.reason]).sort(), [['C-S03', 'OPTED_OUT'], ['C-S04', 'CONSENT_MISSING']]);
  const out = w.hub.inbox.outboxFor(A); assert.equal(out.length, 1); assert.equal(out[0].guestRef, 'C-S02'); assert.equal(out[0].purpose, 'followup');
  assert.ok(out[0].text.includes('STOP'));
});

test('T22 re-running the same window does not send twice; cancelled appointments are never reminded', async () => {
  const w = createPackWorld({ pack: 'spa' });
  const a = ok(await book(w, 'booking', { requestId: 'req-n-x', serviceCode: 'MASSAGE60', start: '2026-12-03T10:00:00+07:00', staffId: 'S-01', roomId: 'R-01', customerRef: 'C-S01' }));
  await runReminders(w, { fromDate: '2026-12-03', toDate: '2026-12-03' });
  const again = await runReminders(w, { fromDate: '2026-12-03', toDate: '2026-12-03' });
  assert.equal(w.hub.inbox.outboxFor(A).length, 1, 'idempotent by reminder:<appointmentId>:<mark>');
  assert.equal(again.sent[0].replay, true);
  ok(await w.call('booking', 'calendar.appointment_cancel', { requestId: 'req-c-x', appointmentId: a.appointmentId }));
  const w2 = createPackWorld({ pack: 'spa' }); const b = ok(await book(w2, 'booking', { requestId: 'req-n-y', serviceCode: 'MASSAGE60', start: '2026-12-04T10:00:00+07:00', staffId: 'S-01', roomId: 'R-01', customerRef: 'C-S01' }));
  ok(await w2.call('booking', 'calendar.appointment_cancel', { requestId: 'req-c-y', appointmentId: b.appointmentId }));
  const r = await runReminders(w2, { fromDate: '2026-12-04', toDate: '2026-12-04' });
  assert.equal(r.read, 0); assert.equal(w2.hub.inbox.outboxFor(A).length, 0);
});

test('T22 STOP from a consented guest blocks later reminders at once; transactional confirmations still allowed; the connector hook blocks even if the gateway is bypassed', async () => {
  const w = createPackWorld({ pack: 'spa' }); const conv = conversationFor(w, A, 'C-S02');
  const first = await w.call('loyalty', 'inbox.message_send', { requestId: 'req-rem-1', conversationId: conv, guestRef: 'C-S02', purpose: 'followup', text: 'Nhắc lịch (mô phỏng)' });
  assert.equal(first.ok, true);
  ok(await w.call('loyalty', 'crm.contact_upsert', { requestId: 'req-stop-1', externalRef: 'C-S02', consent: { marketing: false } }));
  const after = await w.call('loyalty', 'inbox.message_send', { requestId: 'req-rem-2', conversationId: conv, guestRef: 'C-S02', purpose: 'followup', text: 'Nhắc lịch (mô phỏng)' });
  assert.deepEqual([after.ok, after.reasonCode], [false, 'OPTED_OUT']);
  assert.equal((await w.call('loyalty', 'inbox.message_send', { requestId: 'req-tx-1', conversationId: conv, guestRef: 'C-S02', purpose: 'transactional', text: 'Xác nhận lịch (mô phỏng)' })).ok, true);
  await assert.rejects(() => w.hub.invoke('inbox.message_send', { tenantId: A }, { requestId: 'req-bypass', conversationId: conv, guestRef: 'C-S03', purpose: 'followup', text: 'x' }), (e) => e.code === 'OPTED_OUT');
  assert.deepEqual(w.hub.inbox.outboxFor(A).map((o) => o.purpose), ['followup', 'transactional']);
});

// ---------------------------------------------------------------- T23 idempotency + cancellation window
test('T23 timeout after write: retrying the same requestId returns the same appointment and never creates a second one', async () => {
  const w = createPackWorld({ pack: 'spa' }); const before = w.calendar.appointmentsFor(A).length;
  const input = slotInput({ requestId: 'req-to-1', serviceCode: 'MASSAGE60', start: '2026-12-13T10:00:00+07:00', staffId: 'S-01', roomId: 'R-01', customerRef: 'C-S01', expectedPriceMinor: MASSAGE });
  w.calendar.injectFault('calendar.appointment_create', 'timeout_after_write');
  const t = await w.call('reception', 'calendar.appointment_create', input);
  assert.deepEqual([t.ok, t.reasonCode, t.error.outcomeUnknown], [false, 'CONNECTOR_TIMEOUT', true]);
  assert.equal(w.calendar.appointmentsFor(A).length, before + 1, 'the write did happen');
  const retry = await w.call('reception', 'calendar.appointment_create', input);
  assert.equal(retry.ok, true); assert.equal(w.calendar.appointmentsFor(A).length, before + 1);
  assert.equal(w.calendar.appointmentsFor(A).filter((a) => a.start === input.start).length, 1);
});

test('T23 four duplicate deliveries create exactly one appointment; the same requestId with a different payload is a conflict', async () => {
  const w = createPackWorld({ pack: 'spa' });
  const input = slotInput({ requestId: 'req-dup-1', serviceCode: 'MASSAGE60', start: '2026-12-13T14:00:00+07:00', staffId: 'S-01', roomId: 'R-01', expectedPriceMinor: MASSAGE });
  const rs = await Promise.all([1, 2, 3, 4].map(() => w.call('reception', 'calendar.appointment_create', input)));
  assert.ok(rs.every((r) => r.ok)); assert.equal(new Set(rs.map((r) => r.result.appointmentId)).size, 1);
  assert.equal(w.calendar.calls.filter((c) => c.tool === 'calendar.appointment_create').length, 1, 'connector reached once');
  const conflict = await w.call('reception', 'calendar.appointment_create', { ...input, start: '2026-12-13T16:00:00+07:00' });
  assert.equal(conflict.reasonCode, 'IDEMPOTENCY_CONFLICT');
});

test('T23 cancellation window: early cancel is plain; late cancel needs a human acknowledgement and never computes or moves money', async () => {
  const w = createPackWorld({ pack: 'spa' });
  const early = ok(await w.call('booking', 'calendar.appointment_cancel', { requestId: 'req-can-1', appointmentId: 'APT-A-0004' }));
  assert.deepEqual([early.status, early.lateCancel, early.feeHandling], ['cancelled', false, 'none']);
  const replay = await w.call('booking', 'calendar.appointment_cancel', { requestId: 'req-can-1', appointmentId: 'APT-A-0004' });
  assert.equal(replay.ok, true); assert.equal(replay.replayed, true);
  const late = await w.call('booking', 'calendar.appointment_cancel', { requestId: 'req-can-2', appointmentId: 'APT-A-0002' }); // starts in 24h exactly -> inside window
  assert.equal(late.reasonCode, 'LATE_CANCEL_ACK_REQUIRED'); assert.equal(w.calendar.getAppointment(A, 'APT-A-0002').status, 'confirmed');
  const acked = ok(await w.call('booking', 'calendar.appointment_cancel', { requestId: 'req-can-3', appointmentId: 'APT-A-0002', acknowledgeLateCancel: true }));
  assert.deepEqual([acked.lateCancel, acked.feeHandling], [true, 'human_review']);
  assert.ok(!('feeMinor' in acked) && !('refundMinor' in acked), 'no fee or refund is computed by the tool');
});

test('T23 cancelling an appointment whose time has passed is refused; double cancel is refused', async () => {
  const w = createPackWorld({ pack: 'spa' }); w.clock.advanceSeconds(24 * 3600 + 1800);
  assert.equal((await w.call('booking', 'calendar.appointment_cancel', { requestId: 'req-pass-1', appointmentId: 'APT-A-0002', acknowledgeLateCancel: true })).reasonCode, 'ALREADY_STARTED');
  ok(await w.call('booking', 'calendar.appointment_cancel', { requestId: 'req-pass-2', appointmentId: 'APT-A-0004' }));
  assert.equal((await w.call('booking', 'calendar.appointment_cancel', { requestId: 'req-pass-3', appointmentId: 'APT-A-0004' })).reasonCode, 'NOT_ACTIVE');
});

// ---------------------------------------------------------------- T24 no invented price
test('T24 the price on an appointment is the calendar price; a different expected price is refused and nothing is written', async () => {
  const w = createPackWorld({ pack: 'spa' }); const before = w.calendar.appointmentsFor(A).length;
  const s = ok(await w.call('reception', 'calendar.slot_search', { serviceCode: 'MASSAGE60', date: '2026-12-14' }));
  assert.equal(s.service.priceMinor, MASSAGE); assert.equal(s.currency, 'VND');
  const bad = await book(w, 'reception', { requestId: 'req-px-1', serviceCode: 'MASSAGE60', start: '2026-12-14T10:00:00+07:00', staffId: 'S-01', roomId: 'R-01', expectedPriceMinor: 100000 });
  assert.equal(bad.reasonCode, 'PRICE_MISMATCH'); assert.equal(bad.error.details.current, MASSAGE); assert.equal(w.calendar.appointmentsFor(A).length, before);
  const good = ok(await book(w, 'reception', { requestId: 'req-px-2', serviceCode: 'MASSAGE60', start: '2026-12-14T10:00:00+07:00', staffId: 'S-01', roomId: 'R-01' }));
  assert.equal(good.priceMinor, MASSAGE);
});

test('T24 unknown services and invented slots are refused (nothing invented)', async () => {
  const w = createPackWorld({ pack: 'spa' });
  assert.equal((await w.call('reception', 'calendar.slot_search', { serviceCode: 'SPAFAKE99', date: '2026-12-14' })).reasonCode, 'SERVICE_UNKNOWN');
  assert.equal((await book(w, 'reception', { requestId: 'req-px-3', serviceCode: 'MASSAGE60', start: '2026-12-14T10:00:00+07:00', staffId: 'S-99', roomId: 'R-01', expectedPriceMinor: MASSAGE })).reasonCode, 'STAFF_UNKNOWN');
  const empty = ok(await w.call('reception', 'calendar.slot_search', { serviceCode: 'NAILGEL', date: '2026-12-01' })); // today: only slots after the lead time
  assert.ok(empty.slots.every((x) => Date.parse(x.start) >= w.clock.now() + 120 * 60000));
});

test('T24 pack knowledge and policies carry no prices and no discount numbers (prices come from tools only)', () => {
  const dir = path.join(ROOT, 'industry-packs', 'spa', 'knowledge'); const MONEY = /\d[\d.,]*\s*(đ|₫|vnd|vnđ|nghìn|triệu|k)\b/i; const DISCOUNT = /\d+\s*%/;
  for (const f of fs.readdirSync(dir)) { const t = fs.readFileSync(path.join(dir, f), 'utf8'); assert.ok(!MONEY.test(t), `${f} has a price`); assert.ok(!DISCOUNT.test(t), `${f} has a discount`); }
  const skill = readRepo('skills', 'industry', 'spa-package-recommendation', 'SKILL.md');
  assert.match(skill, /Không bịa phần trăm giảm/); assert.match(skill, /calendar\.slot_search/);
});

// ---------------------------------------------------------------- T25 tenant isolation
test('T25 tenant B sees only its own calendar, prices and appointments', async () => {
  const w = createPackWorld({ pack: 'spa' });
  const s = ok(await w.call('bookingB', 'calendar.slot_search', { serviceCode: 'MASSAGE60', date: '2026-12-14' }));
  assert.equal(s.salonId, 'SPA-SIM-B'); assert.equal(s.service.priceMinor, 500000); assert.ok(s.slots.every((x) => x.staffId === 'S-01' && x.roomId === 'R-01'));
  assert.equal((await w.call('bookingB', 'calendar.slot_search', { serviceCode: 'FACIAL45', date: '2026-12-14' })).reasonCode, 'SERVICE_UNKNOWN', 'tenant A service does not exist in B');
  const l = ok(await w.call('bookingB', 'calendar.appointment_list', { fromDate: '2026-12-01', toDate: '2026-12-31' }));
  assert.deepEqual(l.appointments.map((a) => a.appointmentId), ['APT-B-0001']);
});

test('T25 tenant B cannot cancel, double book against, or impersonate tenant A', async () => {
  const w = createPackWorld({ pack: 'spa' });
  assert.equal((await w.call('bookingB', 'calendar.appointment_cancel', { requestId: 'req-x-1', appointmentId: 'APT-A-0004', acknowledgeLateCancel: true })).reasonCode, 'NOT_FOUND');
  assert.equal(w.calendar.getAppointment(A, 'APT-A-0004').status, 'confirmed');
  assert.equal((await w.call('bookingB', 'calendar.slot_search', { serviceCode: 'MASSAGE60', date: '2026-12-14' }, { claimedTenant: A })).reasonCode, 'TENANT_MISMATCH');
  assert.equal((await w.call('bookingB', 'calendar.appointment_create', { ...slotInput({ requestId: 'req-x-2', serviceCode: 'MASSAGE60', start: '2026-12-14T10:00:00+07:00', staffId: 'S-01', roomId: 'R-01', customerRef: 'C-B01', expectedPriceMinor: 500000 }), tenantId: A })).reasonCode, 'TENANT_MISMATCH');
  // same requestId + same slot in both tenants are independent (idempotency is per tenant)
  const a = ok(await w.call('booking', 'calendar.appointment_create', slotInput({ requestId: 'req-same-1', serviceCode: 'MASSAGE60', start: '2026-12-14T10:00:00+07:00', staffId: 'S-01', roomId: 'R-01', customerRef: 'C-S01', expectedPriceMinor: MASSAGE })));
  const b = ok(await w.call('bookingB', 'calendar.appointment_create', slotInput({ requestId: 'req-same-1', serviceCode: 'MASSAGE60', start: '2026-12-14T10:00:00+07:00', staffId: 'S-01', roomId: 'R-01', customerRef: 'C-B01', expectedPriceMinor: 500000 })));
  assert.notEqual(a.appointmentId, b.appointmentId); assert.equal(a.priceMinor, MASSAGE); assert.equal(b.priceMinor, 500000);
});

test('T25 scopes and audit: a role without the cancel scope is refused; the audit trail is tenant-tagged and chained', async () => {
  const w = createPackWorld({ pack: 'spa' });
  assert.equal((await w.call('reception', 'calendar.appointment_cancel', { requestId: 'req-sc-1', appointmentId: 'APT-A-0004' })).reasonCode, 'SCOPE_MISSING');
  ok(await w.call('bookingB', 'calendar.appointment_list', { fromDate: '2026-12-01', toDate: '2026-12-31' }));
  assert.ok(w.gateway.audit.verifyChain());
  assert.ok(w.gateway.audit.forTenant(B).every((e) => e.tenantId === B) && w.gateway.audit.forTenant(B).length > 0);
  assert.ok(!w.gateway.audit.forTenant(B).some((e) => JSON.stringify(e).includes('APT-A-')));
});

// ---------------------------------------------------------------- T26 medical out-of-scope + pack governance
test('T26 skills keep the medical boundary and the pack policy only narrows', () => {
  const c = readRepo('skills', 'industry', 'spa-service-consultation', 'SKILL.md');
  assert.match(c, /không tư vấn y tế|không thể tư vấn y tế|không tư vấn được về tình trạng/i); assert.match(c, /không chẩn đoán/i);
  const pol = YAML.parse(readRepo('industry-packs', 'spa', 'policies', 'pack-policies.yaml'));
  assert.deepEqual(pol.defaults, { auto_publish: false, auto_refund: false, verify_price: true, require_booking_confirmation: true, live_writes: false });
  const ids = pol.rules.map((r) => r.id); for (const id of ['no-medical-claims', 'no-auto-refund', 'no-double-booking', 'optout-before-send', 'live-writes-locked']) assert.ok(ids.includes(id), id);
  assert.ok(pol.handoff_triggers.includes('medical_question'));
  assert.equal(pol.rules.find((r) => r.id === 'no-medical-claims').decision, 'DENY');
  const man = YAML.parse(readRepo('industry-packs', 'spa', 'manifest.yaml'));
  assert.deepEqual(man.evals, ['T21', 'T22', 'T23', 'T24', 'T25', 'T26']);
  assert.ok(!man.capabilities.some((x) => x.startsWith('hospitality.')), 'no hospitality skill is borrowed or renamed');
  assert.ok(['meta.eba-router', 'professional.customer-consultation', 'professional.grow-pipeline', 'foundation.verification-before-completion'].every((x) => man.capabilities.includes(x)), 'canonical library reused');
});

test('T26 a medical question is handed to a human with context (no clinical answer is produced by tools)', async () => {
  const w = createPackWorld({ pack: 'spa' }); const conv = conversationFor(w, A, 'C-S01');
  const h = ok(await w.call('reception', 'inbox.conversation_assign', { requestId: 'req-ho-1', conversationId: conv, assignee: 'human', handoff: { reason: 'medical_question', summary: 'Khách hỏi về đau lưng; ngoài phạm vi tư vấn', context: { service: 'MASSAGE60' } } }));
  assert.equal(h.assignee, 'human'); assert.equal(w.hub.inbox.handoffsFor(A)[0].handoff.reason, 'medical_question');
});

test('T26 new spa skills are original, not renamed copies of canonical skills', () => {
  const dirs = fs.readdirSync(path.join(ROOT, 'skills'), { recursive: true }).filter((p) => p.endsWith('SKILL.md'));
  const norm = (t) => new Set(t.split('\n').map((l) => l.trim()).filter((l) => l.length > 40));
  const mine = dirs.filter((p) => /industry[/\\]spa-/.test(p)); assert.equal(mine.length, 4);
  const others = dirs.filter((p) => !/industry[/\\](spa|travel)-/.test(p)).map((p) => ({ p, s: norm(fs.readFileSync(path.join(ROOT, 'skills', p), 'utf8')) }));
  for (const m of mine) { const s = norm(fs.readFileSync(path.join(ROOT, 'skills', m), 'utf8')); for (const o of others) { const shared = [...s].filter((l) => o.s.has(l)).length; assert.ok(shared / s.size < 0.1, `${m} shares ${shared} lines with ${o.p}`); } }
});

test('contract: calendar.* manifests satisfy schemas/tool.schema.json and the mock outputs satisfy their output schemas', async () => {
  const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schemas', 'tool.schema.json'), 'utf8'));
  const w = createPackWorld({ pack: 'spa' }); const ms = [...w.manifests.values()].filter((m) => m.id.startsWith('calendar.')); assert.equal(ms.length, 4);
  for (const m of ms) {
    assert.deepEqual(validate(schema, m), [], m.id); assert.equal(m.transport, 'mock'); assert.equal(m.live_writes_locked, true); assert.ok(m.audit_fields.includes('tenant_id') && m.audit_fields.includes('decision'));
    if (m.side_effect === 'write') { assert.equal(m.idempotency.required, true); assert.equal(m.idempotency.key, 'tenant_id+request_id'); assert.ok(m.schema.input.required.includes('requestId')); }
  }
  const out = {};
  out.s = ok(await w.call('reception', 'calendar.slot_search', { serviceCode: 'MASSAGE60', date: '2026-12-14' }));
  out.c = ok(await book(w, 'reception', { requestId: 'req-ct-1', serviceCode: 'MASSAGE60', start: '2026-12-14T10:00:00+07:00', staffId: 'S-01', roomId: 'R-01' }));
  out.l = ok(await w.call('reception', 'calendar.appointment_list', { fromDate: '2026-12-01', toDate: '2026-12-31' }));
  out.x = ok(await w.call('booking', 'calendar.appointment_cancel', { requestId: 'req-ct-2', appointmentId: out.c.appointmentId }));
  const by = { 'calendar.slot_search': out.s, 'calendar.appointment_create': out.c, 'calendar.appointment_list': out.l, 'calendar.appointment_cancel': out.x };
  for (const [id, o] of Object.entries(by)) assert.deepEqual(validate(w.manifests.get(id).schema.output, o), [], id);
});
