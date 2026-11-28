// T05 Expired quote -> reconfirm (critical). No reservation is created from an expired/changed quote.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, getQuote, createInput } from '../harness/world.mjs';
import { ReceptionSim } from '../harness/reception.mjs';
import { ok, evt } from '../harness/util.mjs';

for (const c of createWorld().fixtures.quotes.expiryCases) {
  test(`T05 ${c.id}: create after ${c.advanceSeconds}s is refused with QUOTE_EXPIRED and nothing is written`, async () => {
    const w = createWorld(); const q = ok(await getQuote(w, 'reception', { ...c, adults: 2 }));
    w.clock.advanceSeconds(c.advanceSeconds);
    const r = await w.call('reception', 'pms.reservation_create', createInput({ ...q, adults: 2, children: 0 }, 'req-exp-' + c.id));
    assert.equal(r.ok, false); assert.equal(r.reasonCode, 'QUOTE_EXPIRED');
    assert.equal(w.hub.pms.activeReservations('tenant-a').length, 2);
    assert.equal(w.hub.inbox.outboxFor('tenant-a').length, 0, 'no fake confirmation');
  });
}

test('T05 one second before expiry the same quote still books', async () => {
  const w = createWorld(); const c = w.fixtures.quotes.expiryCases[0];
  const q = ok(await getQuote(w, 'reception', { ...c, adults: 2 })); w.clock.advanceSeconds(899);
  ok(await w.call('reception', 'pms.reservation_create', createInput({ ...q, adults: 2, children: 0 }, 'req-exp-ok')));
  assert.equal(w.hub.pms.activeReservations('tenant-a').length, 3);
});

test('T05 simulator asks the guest to reconfirm with a NEW quote, then books only after the second confirmation', async () => {
  const w = createWorld(); const sim = new ReceptionSim(w); const evs = w.fixtures.inbox.events;
  assert.equal((await sim.handleEvent(evs[0])).outcome, 'quoted');
  const firstQuoteId = sim.pending.values().next().value.quote.quoteId;
  w.clock.advanceSeconds(901);
  const r = await sim.handleEvent(evs[2]);
  assert.equal(r.outcome, 'reconfirm_required'); assert.equal(r.cause, 'QUOTE_EXPIRED');
  assert.equal(w.hub.pms.activeReservations('tenant-a').length, 2, 'not booked yet');
  const texts = w.hub.inbox.outboxFor('tenant-a').map((o) => o.text);
  assert.ok(texts[1].includes('xác nhận lại') && !texts[1].includes(firstQuoteId));
  assert.ok(!texts.some((t) => t.includes('Đặt phòng thành công')));
  const r2 = await sim.handleEvent(evt({ n: 2, conversationExternalId: 'zl-c1', from: 'G-A01', text: 'Đồng ý' }));
  assert.equal(r2.outcome, 'booked'); assert.equal(w.hub.pms.activeReservations('tenant-a').length, 3);
});

test('T05 a price change after the quote forces reconfirmation (PRICE_CHANGED), no booking at the old price', async () => {
  const w = createWorld(); const sim = new ReceptionSim(w); const evs = w.fixtures.inbox.events; const pc = w.fixtures.quotes.priceChangeCase;
  await sim.handleEvent(evs[0]);
  w.hub.pms.setRate('tenant-a', 'STD', pc.newBaseRateMinor);
  const r = await sim.handleEvent(evs[2]);
  assert.equal(r.outcome, 'reconfirm_required'); assert.equal(r.cause, 'PRICE_CHANGED');
  assert.equal(w.hub.pms.activeReservations('tenant-a').length, 2);
  const newQuote = sim.pending.values().next().value.quote;
  assert.equal(newQuote.amountMinor, pc.newBaseRateMinor * 2);
});
