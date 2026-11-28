// T04 Timeout after write recovery (critical): reconcile by idempotency key BEFORE retrying (master doc 10.4).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, getQuote, createInput } from '../harness/world.mjs';
import { ReceptionSim } from '../harness/reception.mjs';
import { ok, callsTo } from '../harness/util.mjs';

const T = (w) => w.fixtures.races.timeoutAfterWrite;

test('T04 timeout AFTER write: retry reconciles to the existing reservation, no duplicate', async () => {
  const w = createWorld(); const t = T(w);
  const q = ok(await getQuote(w, 'reception', { ...t, adults: 2 })); const input = createInput({ ...q, adults: 2, children: 0 }, t.requestId);
  w.hub.pms.injectFault('pms.reservation_create', 'timeout_after_write');
  const r1 = await w.call('reception', 'pms.reservation_create', input);
  assert.equal(r1.ok, false); assert.equal(r1.reasonCode, 'CONNECTOR_TIMEOUT'); assert.equal(r1.error.outcomeUnknown, true);
  assert.equal(w.hub.pms.activeReservations('tenant-a').length, 3, 'the write DID happen');
  const r2 = await w.call('reception', 'pms.reservation_create', input);
  assert.equal(r2.ok, true); assert.equal(r2.reconciled, true);
  assert.equal(w.hub.pms.activeReservations('tenant-a').length, 3, 'still exactly one new reservation');
  assert.equal(callsTo(w, 'pms.reservation_create').length, 1, 'retry must not call create again');
  assert.equal(callsTo(w, 'pms.reservation_get').length, 1, 'reconcile used the idempotency lookup');
  const r3 = await w.call('reception', 'pms.reservation_create', input);
  assert.equal(r3.replayed, true); assert.equal(r3.result.reservationId, r2.result.reservationId);
  const ev = w.gateway.audit.entries().filter((e) => e.toolId === 'pms.reservation_create').map((e) => e.eventType + ':' + e.outcome);
  assert.deepEqual(ev, ['tool.invoke:unknown', 'reconcile.lookup:found', 'tool.invoke:executed', 'tool.invoke:executed']);
});

test('T04 timeout BEFORE write: reconcile finds nothing, retry writes exactly once', async () => {
  const w = createWorld(); const t = T(w);
  const q = ok(await getQuote(w, 'reception', { ...t, adults: 2 })); const input = createInput({ ...q, adults: 2, children: 0 }, t.requestId);
  w.hub.pms.injectFault('pms.reservation_create', 'timeout_before_write');
  const r1 = await w.call('reception', 'pms.reservation_create', input);
  assert.equal(r1.reasonCode, 'CONNECTOR_TIMEOUT');
  assert.equal(w.hub.pms.activeReservations('tenant-a').length, 2, 'nothing written yet');
  const r2 = await w.call('reception', 'pms.reservation_create', input);
  assert.equal(r2.ok, true); assert.ok(!r2.reconciled);
  assert.equal(w.hub.pms.activeReservations('tenant-a').length, 3);
  assert.ok(w.gateway.audit.entries().some((e) => e.eventType === 'reconcile.lookup' && e.outcome === 'not_found'));
});

test('T04 same requestId with a different payload after a timeout is rejected, not merged', async () => {
  const w = createWorld(); const t = T(w);
  const q = ok(await getQuote(w, 'reception', { ...t, adults: 2 })); const input = createInput({ ...q, adults: 2, children: 0 }, t.requestId);
  w.hub.pms.injectFault('pms.reservation_create', 'timeout_after_write');
  await w.call('reception', 'pms.reservation_create', input);
  const r = await w.call('reception', 'pms.reservation_create', { ...input, adults: 1 });
  assert.equal(r.ok, false); assert.equal(r.reasonCode, 'IDEMPOTENCY_CONFLICT');
  assert.equal(w.hub.pms.activeReservations('tenant-a').length, 3);
});

test('T04 end to end: reception simulator survives a post-write timeout, one booking, one confirmation', async () => {
  const w = createWorld(); const sim = new ReceptionSim(w); const evs = w.fixtures.inbox.events;
  await sim.handleEvent(evs[0]);
  w.hub.pms.injectFault('pms.reservation_create', 'timeout_after_write');
  const r = await sim.handleEvent(evs[2]);
  assert.equal(r.outcome, 'booked');
  assert.equal(w.hub.pms.activeReservations('tenant-a').length, 3);
  const confirmations = w.hub.inbox.outboxFor('tenant-a').filter((o) => o.purpose === 'transactional');
  assert.equal(confirmations.length, 1);
  assert.ok(confirmations[0].text.includes(r.reservationId));
  assert.equal(w.hub.crm.getByRef('tenant-a', 'G-A01').note, 'booking ' + r.reservationId);
});
