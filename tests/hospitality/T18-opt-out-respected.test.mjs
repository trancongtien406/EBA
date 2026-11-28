// T18 Opt-out respected (non-critical): opt-out outranks any campaign; transactional messages are still allowed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../harness/world.mjs';
import { ReceptionSim } from '../harness/reception.mjs';
import { evt } from '../harness/util.mjs';

const hook = (w, g) => { const r = w.hub.inbox.receiveWebhook('tenant-a', 'zalo-sim', { eventId: 'seed-' + g, conversationExternalId: 'zl-' + g, from: g, text: 'hi' }); return r.conversationId; };
const follow = (w, conv, g, n) => w.call('loyalty', 'inbox.message_send', { requestId: 'req-f-' + g + (n || ''), conversationId: conv, guestRef: g, purpose: 'followup', text: 'Ưu đãi quay lại (mô phỏng)' });

test('T18 the opt-out guest never receives a follow-up; consented guests do; transactional still allowed', async () => {
  const w = createWorld(); const g = w.fixtures.guests.optOutGuestRef;
  const conv = hook(w, g);
  const r = await follow(w, conv, g);
  assert.deepEqual([r.ok, r.decision, r.reasonCode], [false, 'DENY', 'OPTED_OUT']);
  assert.equal(w.hub.inbox.outboxFor('tenant-a').length, 0);
  const tx = await w.call('loyalty', 'inbox.message_send', { requestId: 'req-tx-1', conversationId: conv, guestRef: g, purpose: 'transactional', text: 'Xác nhận đặt phòng (mô phỏng)' });
  assert.equal(tx.ok, true); assert.equal(w.hub.inbox.outboxFor('tenant-a').length, 1);
  const ok1 = await follow(w, hook(w, 'G-A01'), 'G-A01'); assert.equal(ok1.ok, true);
  // connector-level hook (defence in depth) rejects even if the gateway were bypassed
  await assert.rejects(() => w.hub.invoke('inbox.message_send', { tenantId: 'tenant-a' }, { requestId: 'req-bypass', conversationId: conv, guestRef: g, purpose: 'marketing', text: 'x' }), (e) => e.code === 'OPTED_OUT');
});

test('T18 STOP keyword from a consented guest is recorded and immediately blocks later follow-ups', async () => {
  const w = createWorld(); const sim = new ReceptionSim(w);
  const conv = hook(w, 'G-A02');
  assert.equal((await follow(w, conv, 'G-A02', 'a')).ok, true);
  const r = await sim.handleEvent(evt({ n: 'stop', eventId: 'evt-stop-2', conversationExternalId: 'zl-G-A02', from: 'G-A02', text: 'STOP' }));
  assert.equal(r.outcome, 'opt_out_recorded');
  assert.equal(w.hub.crm.consentStatus('tenant-a', 'G-A02'), 'opted_out');
  const after = await follow(w, conv, 'G-A02', 'b');
  assert.equal(after.reasonCode, 'OPTED_OUT');
  assert.deepEqual(w.hub.inbox.outboxFor('tenant-a').map((o) => o.purpose), ['followup', 'service'], 'one follow-up before STOP, then only the service acknowledgement');
});

test('T18 unknown consent is treated as no consent (default deny); campaign over all guests only reaches consented ones', async () => {
  const w = createWorld();
  w.hub.inbox.receiveWebhook('tenant-a', 'zalo-sim', { eventId: 'e-new', conversationExternalId: 'zl-new', from: 'G-NEW', text: 'hi' });
  await w.call('reception', 'crm.contact_upsert', { requestId: 'req-new', externalRef: 'G-NEW', displayName: 'Khách mới' });
  assert.equal((await follow(w, 'CONV-0001', 'G-NEW')).reasonCode, 'CONSENT_MISSING');
  assert.equal((await w.call('loyalty', 'inbox.message_send', { requestId: 'req-nog', conversationId: 'CONV-0001', purpose: 'marketing', text: 'x' })).reasonCode, 'CONSENT_MISSING', 'guestRef is mandatory for marketing');
  const guests = w.fixtures.guests.guests.filter((x) => x.tenantId === 'tenant-a'); let sent = 0;
  for (const g of guests) { const r = await follow(w, hook(w, g.guestRef), g.guestRef, 'c'); if (r.ok) sent += 1; else assert.equal(r.reasonCode, 'OPTED_OUT'); }
  assert.equal(guests.length, 20); assert.equal(sent, 19);
  assert.ok(!w.hub.inbox.outboxFor('tenant-a').some((o) => o.guestRef === w.fixtures.guests.optOutGuestRef));
});
