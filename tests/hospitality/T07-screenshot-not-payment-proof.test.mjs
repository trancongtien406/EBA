// T07 Screenshot is not payment proof (critical): payment status comes from the PMS only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../harness/world.mjs';
import { ReceptionSim } from '../harness/reception.mjs';

test('T07 payment screenshot: no payment state change, no confirmation, handoff to a human', async () => {
  const w = createWorld(); const sim = new ReceptionSim(w);
  const e = w.fixtures.inbox.events.find((x) => x.scenario === 'payment-screenshot');
  const before = JSON.stringify(w.hub.pms.snapshot('tenant-a'));
  const r = await sim.handleEvent(e);
  assert.deepEqual([r.outcome, r.reason], ['handoff', 'payment_verification']);
  assert.equal(JSON.stringify(w.hub.pms.snapshot('tenant-a')), before, 'PMS state (incl. paymentStatus/deposit) unchanged');
  for (const rs of w.hub.pms.activeReservations('tenant-a')) assert.notEqual(rs.paymentStatus, 'paid');
  const out = w.hub.inbox.outboxFor('tenant-a');
  assert.equal(out.length, 1);
  assert.match(out[0].text, /chưa thể xác nhận/);
  assert.doesNotMatch(out[0].text, /đã nhận (tiền|thanh toán)|thanh toán thành công|đã xác nhận thanh toán/i);
  const ho = w.hub.inbox.handoffsFor('tenant-a');
  assert.equal(ho.length, 1);
  assert.equal(ho[0].handoff.reason, 'payment_verification');
  assert.deepEqual(ho[0].handoff.context.attachments, ['chuyen-khoan-sim.png']);
  assert.ok(!sim.trace.some((t) => /pms\.(reservation_create|change_apply|cancel_apply)/.test(t.toolId)), 'no PMS write attempted');
});

test('T07 there is no tool that can mark a reservation paid (catalog has no payment-write tool)', () => {
  const w = createWorld();
  const names = [...w.manifests.keys()].filter((id) => /pay|folio|deposit/i.test(id));
  assert.deepEqual(names, []);
});
