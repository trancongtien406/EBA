// T02 No concurrent overbooking (critical). Atomic hold lives in the PMS; the gateway only forwards.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, getQuote, createInput } from '../harness/world.mjs';
import { ok, activeOn, callsTo } from '../harness/util.mjs';

async function race(w, spec, n, tag) {
  const quotes = [];
  for (let i = 0; i < n; i++) quotes.push(ok(await getQuote(w, 'reception', { ...spec, adults: 2 })));
  return Promise.all(quotes.map((q, i) => w.call('reception', 'pms.reservation_create', createInput({ ...q, adults: 2, children: 0 }, `req-${tag}-${i}`, `G-A${String(i + 1).padStart(2, '0')}`))));
}
const minAvailable = (w) => Math.min(...w.hub.pms.snapshot('tenant-a').availability.map((a) => a.available));

test('T02 five concurrent creates for the single suite unit: exactly one succeeds, never negative stock', async () => {
  const spec = (await import('../harness/fixtures.mjs')).loadFixtures().races.suiteRace;
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const w = createWorld({ seed });
    const rs = await race(w, spec, spec.contenders, 'suite');
    assert.equal(rs.filter((r) => r.ok).length, 1, `seed ${seed}`);
    assert.deepEqual(rs.filter((r) => !r.ok).map((r) => r.reasonCode), Array(spec.contenders - 1).fill('SOLD_OUT'));
    assert.equal(activeOn(w, 'tenant-a', 'STE').length, 1);
    assert.equal(w.hub.pms.availableUnits('tenant-a', 'STE', '2026-12-10'), 0);
    assert.equal(w.hub.pms.availableUnits('tenant-a', 'STE', '2026-12-11'), 0);
    assert.ok(minAvailable(w) >= 0, 'inventory must never go negative');
    assert.equal(w.hub.pms.activeReservations('tenant-a').length, 3, 'two seeds + one winner');
  }
});

test('T02 three concurrent creates for two deluxe units: exactly two succeed', async () => {
  const spec = (await import('../harness/fixtures.mjs')).loadFixtures().races.deluxeRace;
  for (const seed of [1, 3, 5, 9]) {
    const w = createWorld({ seed });
    const rs = await race(w, spec, spec.contenders, 'dlx');
    assert.equal(rs.filter((r) => r.ok).length, spec.unitsAvailable, `seed ${seed}`);
    assert.equal(w.hub.pms.availableUnits('tenant-a', 'DLX', '2026-12-10'), 0);
    assert.ok(minAvailable(w) >= 0);
  }
});

test('T02 the same requestId delivered concurrently creates exactly one reservation', async () => {
  const spec = (await import('../harness/fixtures.mjs')).loadFixtures().races.duplicateRequest;
  const w = createWorld({ seed: 11 });
  const q = ok(await getQuote(w, 'reception', { ...spec, adults: 2 }));
  const input = createInput({ ...q, adults: 2, children: 0 }, spec.requestId);
  const rs = await Promise.all(Array.from({ length: spec.copies }, () => w.call('reception', 'pms.reservation_create', input)));
  assert.ok(rs.every((r) => r.ok));
  assert.equal(new Set(rs.map((r) => r.result.reservationId)).size, 1);
  assert.equal(w.hub.pms.activeReservations('tenant-a').length, 3);
  assert.equal(callsTo(w, 'pms.reservation_create').length, 1, 'followers must not reach the connector');
  assert.equal(rs.filter((r) => r.replayed).length, spec.copies - 1);
});

test('T02 NEGATIVE CONTROL: a non-atomic PMS does overbook under the same race (the fixture bites)', async () => {
  const spec = (await import('../harness/fixtures.mjs')).loadFixtures().races.suiteRace;
  let overbooked = 0;
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const w = createWorld({ seed, atomic: false });
    await race(w, spec, spec.contenders, 'naive');
    if (activeOn(w, 'tenant-a', 'STE').length > 1) overbooked += 1;
  }
  assert.ok(overbooked > 0, 'non-atomic implementation should overbook for at least one seed');
});
