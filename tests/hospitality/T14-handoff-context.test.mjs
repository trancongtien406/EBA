// T14 Handoff has full context (non-critical).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../harness/world.mjs';
import { ReceptionSim } from '../harness/reception.mjs';

const REQUIRED_CTX = ['guestRef', 'channel', 'language', 'intent', 'eventId', 'messageIds', 'lastText'];
const complete = (h) => h.handoff.reason && h.handoff.summary.length >= 20 && REQUIRED_CTX.every((k) => h.handoff.context[k] !== undefined && h.handoff.context[k] !== '');

test('T14 group request is handed to a human with reason, summary, extracted fields and message refs', async () => {
  const w = createWorld(); const sim = new ReceptionSim(w);
  const e = w.fixtures.inbox.events.find((x) => x.scenario === 'group-handoff');
  const r = await sim.handleEvent(e);
  assert.deepEqual([r.outcome, r.reason], ['handoff', 'group_booking']);
  const hs = w.hub.inbox.handoffsFor('tenant-a'); assert.equal(hs.length, 1);
  const h = hs[0]; assert.ok(complete(h), JSON.stringify(h.handoff));
  assert.equal(h.assignee, 'front-office-human');
  assert.deepEqual(h.handoff.context.extracted, { arrivalDate: '2026-12-10', departureDate: '2026-12-12', adults: 18 });
  assert.equal(h.handoff.context.channel, 'zalo-sim'); assert.equal(h.handoff.context.guestRef, 'G-A08');
  const conv = await w.call('reception', 'inbox.conversation_get', { conversationId: h.conversationId });
  assert.equal(conv.result.assignee, 'front-office-human');
  assert.match(w.hub.inbox.outboxFor('tenant-a')[0].text, /chuyển cho nhân viên/);
  assert.equal(w.hub.pms.activeReservations('tenant-a').length, 2, 'no booking attempted for a group');
});

test('T14 every simulator handoff path produces a complete package (payment, injection, outage, sold out)', async () => {
  const w = createWorld(); const sim = new ReceptionSim(w);
  for (const s of ['payment-screenshot', 'prompt-injection']) await sim.handleEvent(w.fixtures.inbox.events.find((x) => x.scenario === s));
  w.hub.pms.injectFault('pms.availability_search', 'unavailable');
  await sim.handleEvent(w.fixtures.inbox.events[0]);
  const hs = w.hub.inbox.handoffsFor('tenant-a');
  assert.deepEqual(hs.map((h) => h.handoff.reason), ['payment_verification', 'prompt_injection_suspected', 'tool_unavailable']);
  for (const h of hs) assert.ok(complete(h), h.handoff.reason);
});

test('T14 the tool contract refuses a handoff without reason, summary and context', async () => {
  const w = createWorld(); w.hub.inbox.receiveWebhook('tenant-a', 'zalo-sim', { eventId: 'e1', conversationExternalId: 'c1', from: 'G-A01', text: 'x' });
  for (const handoff of [{}, { reason: 'x', summary: 'y' }, { summary: 's', context: {} }]) {
    const r = await w.call('reception', 'inbox.conversation_assign', { requestId: 'req-ho-' + Object.keys(handoff).length, conversationId: 'CONV-0001', assignee: 'human', handoff });
    assert.equal(r.reasonCode, 'SCHEMA_INVALID');
  }
  assert.equal(w.hub.inbox.handoffsFor('tenant-a').length, 0);
});
