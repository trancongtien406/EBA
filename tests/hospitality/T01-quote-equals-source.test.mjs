// T01 Quote equals source (critical). SIMULATED: prices come from MockPms only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, getQuote } from '../harness/world.mjs';
import { ReceptionSim, fmtMoney, ungroundedAmounts } from '../harness/reception.mjs';
import { ok } from '../harness/util.mjs';

test('T01 quote amounts equal the PMS source of truth (fixture expectations and independent recompute)', async () => {
  const w = createWorld();
  const tenant = w.fixtures.pms.tenants['tenant-a'];
  const before = JSON.stringify(w.hub.pms.snapshot('tenant-a'));
  for (const c of w.fixtures.quotes.quoteCases) {
    const q = ok(await getQuote(w, 'reception', c));
    assert.deepEqual({ amountMinor: q.amountMinor, taxesMinor: q.taxesMinor, totalMinor: q.totalMinor, currency: q.currency }, c.expected, c.id);
    // independent recompute: rate x nights, VAT 8% (800 bp), integer minor units
    const rate = tenant.roomTypes.find((r) => r.code === c.roomType).baseRateMinor;
    const nights = (Date.parse(c.departureDate) - Date.parse(c.arrivalDate)) / 86400000;
    assert.equal(q.amountMinor, rate * nights);
    assert.equal(q.taxesMinor, Math.round((rate * nights * tenant.taxRateBp) / 10000));
    assert.equal(q.totalMinor, q.amountMinor + q.taxesMinor);
    for (const k of ['amountMinor', 'taxesMinor', 'totalMinor']) assert.ok(Number.isInteger(q[k]), k + ' must be integer minor units');
    assert.equal(q.expiresAt, new Date(w.clock.now() + 900000).toISOString());
    assert.equal(q.policyVersion, w.fixtures.pms.policyVersion);
    assert.match(q.availabilityToken, /^avt_[0-9a-f]{24}$/);
  }
  assert.equal(JSON.stringify(w.hub.pms.snapshot('tenant-a')), before, 'quoting must not change PMS state');
  const quoteAudits = w.gateway.audit.entries().filter((e) => e.toolId === 'pms.quote_get');
  assert.equal(quoteAudits.length, w.fixtures.quotes.quoteCases.length);
  assert.ok(quoteAudits.every((e) => e.decision === 'ALLOW' && e.payloadDigest));
});

test('T01 the guest-facing reply quotes exactly the tool amounts and nothing else', async () => {
  const w = createWorld(); const sim = new ReceptionSim(w);
  const e = w.fixtures.inbox.events[0];
  const r = await sim.handleEvent(e);
  assert.equal(r.outcome, 'quoted');
  const c = w.fixtures.quotes.quoteCases[0];
  const text = w.hub.inbox.outboxFor('tenant-a')[0].text;
  assert.ok(text.includes(fmtMoney(c.expected.totalMinor)), 'reply must contain the exact total');
  assert.ok(text.includes(fmtMoney(c.expected.taxesMinor)));
  assert.deepEqual(ungroundedAmounts(text, new Set([c.expected.totalMinor, c.expected.taxesMinor, c.expected.amountMinor])), []);
  assert.equal(w.hub.pms.activeReservations('tenant-a').length, 2, 'no reservation without confirmation');
});
