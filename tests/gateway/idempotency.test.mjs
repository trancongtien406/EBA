// Idempotency + reserve semantics: unique(tenant, tool, key), in-flight dedupe, UNKNOWN outcome reconcile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, A, B, WRITE, PUBLISH, ConnectorError } from './helpers.mjs';

test('idempotent retry returns the same result without a second execution', async () => {
  const w = world(); const a = await w.call('agent', 'crm.contact_upsert', WRITE(1)); const b = await w.call('agent', 'crm.contact_upsert', WRITE(1));
  assert.deepEqual([a.ok, b.ok, b.replayed, b.reasonCode], [true, true, true, 'IDEMPOTENT_REPLAY']); assert.deepEqual(b.result, a.result);
  assert.equal(w.adapter.callsTo('crm.contact_upsert').length, 1);
  const inv = w.gw.getInvocation(A, 'crm.contact_upsert', WRITE(1).requestId);
  assert.deepEqual([inv.state, inv.attempt, inv.tenantId], ['succeeded', 1, A]); assert.match(inv.resultDigest, /^[0-9a-f]{64}$/);
});

test('same key with a different payload is IDEMPOTENCY_CONFLICT; the key is unique per tenant and per tool', async () => {
  const w = world(); await w.call('agent', 'crm.contact_upsert', WRITE(1));
  assert.equal((await w.call('agent', 'crm.contact_upsert', WRITE(1, { displayName: 'changed' }))).reasonCode, 'IDEMPOTENCY_CONFLICT');
  assert.equal((await w.call('agentB', 'crm.contact_upsert', WRITE(1))).replayed, undefined, 'other tenant, same key: independent');
  assert.equal(w.adapter.callsTo('crm.contact_upsert').length, 2);
  assert.equal(w.gw.listInvocations({ tenantId: A }).length, 1);
});

test('concurrent identical calls (in flight) execute once and share one result', async () => {
  const w = world(); let release; const gate = new Promise((r) => { release = r; });
  w.adapter.handlers['crm.contact_upsert'] = async () => { await gate; return { id: 'C-1' }; };
  const p = [w.call('agent', 'crm.contact_upsert', WRITE(1)), w.call('agent', 'crm.contact_upsert', WRITE(1)), w.call('agent', 'crm.contact_upsert', WRITE(1))];
  await Promise.resolve(); release(); const rs = await Promise.all(p);
  assert.equal(w.adapter.callsTo('crm.contact_upsert').length, 1); assert.ok(rs.every((r) => r.ok && r.result.id === 'C-1')); assert.equal(rs.filter((r) => r.replayed).length, 2);
});

test('definitive failure frees the key for a corrected retry; the attempt counter is kept', async () => {
  const w = world(); w.adapter.handlers['crm.contact_upsert'] = () => { throw new ConnectorError('VALIDATION_FAILED', 'bad phone'); };
  const f = await w.call('agent', 'crm.contact_upsert', WRITE(1)); assert.deepEqual([f.ok, f.reasonCode], [false, 'VALIDATION_FAILED']);
  w.adapter.handlers['crm.contact_upsert'] = undefined;
  const ok = await w.call('agent', 'crm.contact_upsert', WRITE(1, { displayName: 'fixed' })); assert.equal(ok.ok, true);
  assert.equal(w.gw.getInvocation(A, 'crm.contact_upsert', WRITE(1).requestId).attempt, 2);
});

test('timeout after write = UNKNOWN: retry reconciles by lookup first and never double-writes', async () => {
  const w = world(); const store = new Map();
  const input = { requestId: 'req-rsv-0001', quoteId: 'Q1', availabilityToken: 'avt', roomType: 'STD', arrivalDate: '2026-12-10', departureDate: '2026-12-11', adults: 1, guestContactRef: 'G-1', expectedTotalMinor: 100 };
  w.adapter.handlers['pms.reservation_create'] = (ctx, i) => { store.set(i.requestId, { reservationId: 'RSV-1', status: 'confirmed', totalMinor: 100 }); throw new ConnectorError('TIMEOUT', 'late'); };
  w.adapter.handlers['pms.reservation_get'] = (ctx, i) => { const r = store.get(i.requestId); if (!r) throw new ConnectorError('NOT_FOUND', 'x'); return r; };
  const t = await w.call('agent', 'pms.reservation_create', input);
  assert.deepEqual([t.ok, t.reasonCode, t.error.outcomeUnknown], [false, 'CONNECTOR_TIMEOUT', true]);
  assert.equal(w.gw.getInvocation(A, 'pms.reservation_create', input.requestId).state, 'unknown');
  const retry = await w.call('agent', 'pms.reservation_create', input);
  assert.deepEqual([retry.ok, retry.reasonCode, retry.reconciled], [true, 'RECONCILED', true]);
  assert.equal(w.adapter.callsTo('pms.reservation_create').length, 1, 'no second write');
  assert.ok(w.gw.audit.entries().some((e) => e.eventType === 'reconcile.lookup' && e.outcome === 'found'));
});

test('UNKNOWN + lookup says not found: the retry executes; the budget is charged once for the logical operation', async () => {
  const w = world({ gw: { budgets: { [A]: 100 }, costs: { 'pms.reservation_create': 40 } } }); let n = 0;
  const input = { requestId: 'req-rsv-0002', quoteId: 'Q1', availabilityToken: 'avt', roomType: 'STD', arrivalDate: '2026-12-10', departureDate: '2026-12-11', adults: 1, guestContactRef: 'G-1', expectedTotalMinor: 100 };
  w.adapter.handlers['pms.reservation_create'] = () => { if (++n === 1) throw new ConnectorError('TIMEOUT', 'before write'); return { reservationId: 'RSV-2', status: 'confirmed', totalMinor: 100 }; };
  w.adapter.handlers['pms.reservation_get'] = () => { throw new ConnectorError('NOT_FOUND', 'none'); };
  await w.call('agent', 'pms.reservation_create', input);
  const r = await w.call('agent', 'pms.reservation_create', input); assert.equal(r.ok, true);
  assert.equal(w.gw.budgetSpent(A), 40); assert.equal(w.adapter.callsTo('pms.reservation_create').length, 2);
});

test('an approved action that times out can be retried with the SAME consumed approval, but not with a different payload', async () => {
  const w = world(); const input = PUBLISH(1); const id = await w.approved('agent', 'social.post_publish', input); let n = 0;
  w.adapter.handlers['social.post_publish'] = () => { if (++n === 1) throw new ConnectorError('TIMEOUT', 't'); return { postId: 'P1', status: 'published' }; };
  assert.equal((await w.call('agent', 'social.post_publish', input, { approvalId: id })).reasonCode, 'CONNECTOR_TIMEOUT');
  assert.equal((await w.call('agent', 'social.post_publish', PUBLISH(2), { approvalId: id })).detail, 'replay');
  assert.equal((await w.call('agent', 'social.post_publish', input, { approvalId: id })).ok, true);
});

test('approval + budget + idempotency are reserved before the first await: racing identical approved calls publish once', async () => {
  const w = world({ gw: { budgets: { [A]: 50 }, costs: { 'social.post_publish': 50 } } }); const input = PUBLISH(1); const id = await w.approved('agent', 'social.post_publish', input);
  const rs = await Promise.all([1, 2, 3, 4].map(() => w.call('agent', 'social.post_publish', input, { approvalId: id })));
  assert.equal(w.adapter.callsTo('social.post_publish').length, 1); assert.equal(rs.filter((r) => r.ok).length, 4); assert.equal(w.gw.budgetSpent(A), 50);
});
