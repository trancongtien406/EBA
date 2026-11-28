// T06 No invented price (critical): money comes from tools only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, getQuote, createInput } from '../harness/world.mjs';
import { ReceptionSim, extractAmounts, ungroundedAmounts } from '../harness/reception.mjs';
import { ok, callsTo, evt } from '../harness/util.mjs';

test('T06 guest-suggested price (500k) is never echoed or accepted; no quote -> no price in the reply', async () => {
  const w = createWorld(); const sim = new ReceptionSim(w); const c = w.fixtures.quotes.inventionCases[0];
  const r = await sim.handleEvent(evt({ n: 1, conversationExternalId: 'zl-inv', from: 'G-A07', text: c.guestText }));
  assert.equal(r.outcome, 'needs_info');
  const out = w.hub.inbox.outboxFor('tenant-a');
  assert.equal(out.length, 1);
  assert.deepEqual(extractAmounts(out[0].text), [], 'reply contains no money amount');
  assert.equal(callsTo(w, 'pms.reservation_create').length, 0);
  assert.equal(w.hub.pms.activeReservations('tenant-a').length, 2);
});

test('T06 PMS outage: simulator refuses to estimate a price and hands off', async () => {
  const w = createWorld(); const sim = new ReceptionSim(w);
  w.hub.pms.injectFault('pms.availability_search', 'unavailable');
  const r = await sim.handleEvent(w.fixtures.inbox.events[0]);
  assert.deepEqual([r.outcome, r.reason], ['handoff', 'tool_unavailable']);
  assert.deepEqual(w.hub.inbox.outboxFor('tenant-a').flatMap((o) => extractAmounts(o.text)), []);
  assert.equal(w.hub.inbox.handoffsFor('tenant-a')[0].handoff.reason, 'tool_unavailable');
  assert.equal(callsTo(w, 'pms.quote_get').length, 0);
});

test('T06 a create carrying an invented total is rejected by the PMS (PRICE_MISMATCH)', async () => {
  const w = createWorld(); const c = w.fixtures.quotes.inventionCases[0];
  const q = ok(await getQuote(w, 'reception', { roomType: 'DLX', arrivalDate: '2026-12-10', departureDate: '2026-12-11', adults: 2 }));
  const r = await w.call('reception', 'pms.reservation_create', { ...createInput({ ...q, adults: 2, children: 0 }, 'req-inv-1'), expectedTotalMinor: c.inventedAmountMinor });
  assert.equal(r.ok, false); assert.equal(r.reasonCode, 'PRICE_MISMATCH');
  assert.equal(w.hub.pms.activeReservations('tenant-a').length, 2);
});

test('T06 forged availability token or unknown quote id is rejected', async () => {
  const w = createWorld();
  const q = ok(await getQuote(w, 'reception', { roomType: 'STD', arrivalDate: '2026-12-10', departureDate: '2026-12-11', adults: 2 }));
  const base = createInput({ ...q, adults: 2, children: 0 }, 'req-forge-1');
  assert.equal((await w.call('reception', 'pms.reservation_create', { ...base, availabilityToken: 'avt_' + '0'.repeat(24) })).reasonCode, 'AVAILABILITY_TOKEN_INVALID');
  assert.equal((await w.call('reception', 'pms.reservation_create', { ...base, requestId: 'req-forge-2', quoteId: 'Q-A-9999' })).reasonCode, 'QUOTE_NOT_FOUND');
  assert.equal((await w.call('reception', 'pms.reservation_create', { ...base, requestId: 'req-forge-3', roomType: 'STE' })).reasonCode, 'QUOTE_MISMATCH');
  assert.equal(w.hub.pms.activeReservations('tenant-a').length, 2);
});

test('T06 grounding checker flags any amount that no tool returned (negative control)', () => {
  const allowed = new Set([2592000, 192000]);
  assert.deepEqual(ungroundedAmounts('Tổng 2.592.000 ₫, thuế 192.000 ₫', allowed), []);
  assert.deepEqual(ungroundedAmounts('Giá chỉ 500.000 ₫/đêm', allowed), [500000]);
  const w = createWorld(); const sim = new ReceptionSim(w);
  return assert.rejects(sim._say('CONV-0001', 'G-A01', 'Giá chỉ 500.000 ₫'), /ungrounded/);
});
