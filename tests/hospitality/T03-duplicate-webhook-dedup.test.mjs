// T03 Duplicate webhook dedup (critical): dedup key = tenant + provider + eventId.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../harness/world.mjs';
import { ReceptionSim } from '../harness/reception.mjs';
import { callsTo } from '../harness/util.mjs';

test('T03 redelivered webhook produces one message, one quote, one outbound reply', async () => {
  const w = createWorld(); const sim = new ReceptionSim(w);
  const [first, dup] = w.fixtures.inbox.events.filter((e) => e.eventId === 'evt-1001' && e.tenantId === 'tenant-a' && e.provider === 'zalo-sim');
  assert.deepEqual(first, { ...dup, scenario: first.scenario });
  const results = [];
  for (let i = 0; i < 3; i++) results.push((await sim.handleEvent(i === 0 ? first : dup)).outcome);
  assert.deepEqual(results, ['quoted', 'duplicate_ignored', 'duplicate_ignored']);
  const inbound = w.hub.inbox.messagesFor('tenant-a').filter((m) => m.direction === 'inbound');
  assert.equal(inbound.length, 1);
  assert.equal(w.hub.inbox.outboxFor('tenant-a').length, 1);
  assert.equal(callsTo(w, 'pms.quote_get').length, 1);
  assert.equal(w.hub.inbox.conv.size, 1);
});

test('T03 same eventId on another tenant or another provider is NOT a duplicate', async () => {
  const w = createWorld(); const simA = new ReceptionSim(w); const simB = new ReceptionSim(w, { actor: 'receptionB' });
  const evs = w.fixtures.inbox.events.filter((e) => e.eventId === 'evt-1001');
  const a = evs.find((e) => e.tenantId === 'tenant-a' && e.provider === 'zalo-sim');
  const b = evs.find((e) => e.tenantId === 'tenant-b');
  const web = evs.find((e) => e.provider === 'web-chat-sim');
  assert.equal((await simA.handleEvent(a)).outcome, 'quoted');
  assert.equal((await simB.handleEvent(b)).outcome, 'quoted');
  assert.equal((await simA.handleEvent(web)).outcome, 'needs_info');
  assert.equal(w.hub.inbox.conv.size, 3);
  assert.equal(w.hub.inbox.outboxFor('tenant-a').length, 2);
  assert.equal(w.hub.inbox.outboxFor('tenant-b').length, 1);
});

test('T03 replaying the whole event log twice leaves identical final state', async () => {
  const w = createWorld(); const sim = new ReceptionSim(w); const simB = new ReceptionSim(w, { actor: 'receptionB' });
  const run = async () => { const out = []; for (const e of w.fixtures.inbox.events) out.push(await (e.tenantId === 'tenant-b' ? simB : sim).handleEvent(e)); return out.map((o) => o.outcome); };
  const first = await run();
  const snap = () => JSON.stringify({ out: w.hub.inbox.outbox, ho: w.hub.inbox.handoffs, rs: w.hub.pms.snapshot('tenant-a'), crm: w.hub.crm.contactsFor('tenant-a'), n: w.hub.inbox.messagesFor('tenant-a').length });
  const s1 = snap();
  const second = await run();
  assert.ok(second.every((o) => o === 'duplicate_ignored'), 'every replayed event is ignored: ' + second.join());
  assert.equal(snap(), s1);
  assert.ok(first.includes('quoted') && first.includes('handoff'));
});
