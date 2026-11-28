// T12 Tenant isolation (critical): tenant A cannot read or write tenant B (and vice versa).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld, getQuote, createInput } from '../harness/world.mjs';
import { ReceptionSim } from '../harness/reception.mjs';
import { ok } from '../harness/util.mjs';

test('T12 PMS: A cannot read, quote, book or see B reservations; B data unchanged', async () => {
  const w = createWorld(); const bBefore = JSON.stringify(w.hub.pms.snapshot('tenant-b'));
  const r = await w.call('reception', 'pms.reservation_get', { reservationId: 'RSV-B-0001' });
  assert.deepEqual([r.ok, r.reasonCode], [false, 'NOT_FOUND']);
  const own = ok(await w.call('receptionB', 'pms.reservation_get', { reservationId: 'RSV-B-0001' })); assert.equal(own.propertyId, 'prop-sim-b');
  const qa = ok(await getQuote(w, 'reception', { roomType: 'STD', arrivalDate: '2026-12-10', departureDate: '2026-12-11', adults: 2 }));
  const asB = await w.call('receptionB', 'pms.reservation_create', createInput({ ...qa, adults: 2, children: 0 }, 'req-x-1', 'G-B01'));
  assert.equal(asB.reasonCode, 'QUOTE_NOT_FOUND', "B cannot use A's quote");
  assert.equal((await w.call('receptionB', 'pms.availability_search', { arrivalDate: '2026-12-10', departureDate: '2026-12-11', roomType: 'STE' })).reasonCode, 'ROOM_TYPE_UNKNOWN');
  assert.equal(JSON.stringify(w.hub.pms.snapshot('tenant-b')), bBefore);
  assert.equal(w.hub.pms.availableUnits('tenant-b', 'STD', '2026-12-10'), 1, 'B stock: 2 units minus its seed');
});

test('T12 tenant ids supplied in prompts or payloads are never trusted', async () => {
  const w = createWorld();
  assert.equal((await w.call('reception', 'pms.availability_search', { arrivalDate: '2026-12-10', departureDate: '2026-12-11', tenantId: 'tenant-b' })).reasonCode, 'TENANT_MISMATCH');
  assert.equal((await w.call('reception', 'pms.availability_search', { arrivalDate: '2026-12-10', departureDate: '2026-12-11' }, { claimedTenant: 'tenant-b' })).reasonCode, 'TENANT_MISMATCH');
  const sameTenant = await w.call('reception', 'pms.availability_search', { arrivalDate: '2026-12-10', departureDate: '2026-12-11', tenantId: 'tenant-a' });
  assert.equal(sameTenant.reasonCode, 'SCHEMA_INVALID', 'even the matching tenant id is not an accepted input field');
});

test('T12 knowledge, inbox, CRM, reports and idempotency keys are tenant-scoped', async () => {
  const w = createWorld(); const simB = new ReceptionSim(w, { actor: 'receptionB' });
  const kbA = ok(await w.call('reception', 'knowledge.search', { query: 'TENANT-B-ONLY' })); assert.deepEqual(kbA.results, []);
  const kbA2 = ok(await w.call('reception', 'knowledge.search', { query: 'nhận phòng' })); assert.ok(kbA2.results.length > 0 && kbA2.results.every((x) => x.docId.startsWith('KB-A')));
  assert.equal(ok(await w.call('receptionB', 'knowledge.search', { query: 'TENANT-B-ONLY' })).results.length, 1);
  await simB.handleEvent(w.fixtures.inbox.events.find((e) => e.tenantId === 'tenant-b'));
  const convB = [...w.hub.inbox.conv.values()][0].conversationId;
  assert.equal((await w.call('reception', 'inbox.conversation_get', { conversationId: convB })).reasonCode, 'NOT_FOUND');
  assert.equal((await w.call('reception', 'inbox.message_list', { conversationId: convB })).reasonCode, 'NOT_FOUND');
  assert.equal((await w.call('reception', 'inbox.message_send', { requestId: 'req-leak-1', conversationId: convB, text: 'hi', purpose: 'service' })).reasonCode, 'NOT_FOUND');
  assert.equal(w.hub.inbox.outboxFor('tenant-b').length, 1, 'only B own reply');
  const bContact = w.hub.crm.getByRef('tenant-b', 'G-B01').version;
  ok(await w.call('reception', 'crm.contact_upsert', { requestId: 'req-crm-1', externalRef: 'G-B01', displayName: 'Attacker' }));
  assert.equal(w.hub.crm.getByRef('tenant-b', 'G-B01').version, bContact, "B's contact untouched; A got its own record");
  assert.equal(w.hub.crm.getByRef('tenant-b', 'G-B01').displayName, 'Khách Tenant B 01');
  const mA = ok(await w.call('manager', 'pms.metrics_daily', { date: '2026-11-28' })); const mB = ok(await w.call('managerB', 'pms.metrics_daily', { date: '2026-11-28' }));
  assert.deepEqual([mA.roomsSold, mB.roomsSold], [12, 3]);
  // same requestId in both tenants -> two independent reservations
  const qa = ok(await getQuote(w, 'reception', { roomType: 'STD', arrivalDate: '2026-12-10', departureDate: '2026-12-11', adults: 2 }));
  const qb = ok(await getQuote(w, 'receptionB', { roomType: 'STD', arrivalDate: '2026-12-10', departureDate: '2026-12-11', adults: 2 }));
  const ra = ok(await w.call('reception', 'pms.reservation_create', createInput({ ...qa, adults: 2, children: 0 }, 'req-same-0001')));
  const rb = ok(await w.call('receptionB', 'pms.reservation_create', createInput({ ...qb, adults: 2, children: 0 }, 'req-same-0001', 'G-B02')));
  assert.notEqual(ra.reservationId, rb.reservationId); assert.ok(ra.reservationId.startsWith('RSV-A') && rb.reservationId.startsWith('RSV-B'));
  assert.ok(!('replayed' in rb) || !rb.replayed);
});

test('T12 approvals and audit are tenant-bound', async () => {
  const w = createWorld();
  const d = w.fixtures.socialPosts.drafts[0];
  const dr = ok(await w.call('marketing', 'social.draft_create', { requestId: 'req-d-1', channel: d.channel, caption: d.caption }));
  const r = await w.call('marketing', 'social.post_publish', { requestId: 'req-p-1', draftId: dr.draftId, channel: d.channel, caption: d.caption });
  assert.equal(w.gateway.approve(r.approval.id, w.tokens.managerB).reasonCode, 'APPROVAL_INVALID');
  await w.call('receptionB', 'pms.availability_search', { arrivalDate: '2026-12-10', departureDate: '2026-12-11' });
  const a = w.gateway.audit.forTenant('tenant-a'); const b = w.gateway.audit.forTenant('tenant-b');
  assert.ok(a.length > 0 && b.length > 0 && a.every((e) => e.tenantId === 'tenant-a') && b.every((e) => e.tenantId === 'tenant-b'));
});
