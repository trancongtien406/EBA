// M05 core: envelope, webhook inbox (verify -> dedup -> outbox -> worker), run record shape, secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ENVELOPE_FIELDS, makeEnvelope, signBody, hmacVerifier, RUN_STATES, STEP_KEYS, RUN_RECORD_KEYS } from '../../packages/runtime/index.mjs';
import { DEMO_WEBHOOK_SECRET } from '../../packages/runtime/src/world.mjs';
import { world, ev, BOOK1, YES, tmpDir, readJsonl, tmpDir as td } from './helpers.mjs';

test('event envelope has exactly the M05 fields and rejects incomplete input', () => {
  const e = makeEnvelope({ eventId: 'e1', eventType: 'inbox.message.received', tenantId: 't', source: 'zalo-sim', occurredAt: '2026-12-01T03:00:00.000Z', correlationId: 'c1' });
  assert.deepEqual(Object.keys(e), ENVELOPE_FIELDS.slice());
  assert.equal(e.schemaVersion, '1'); assert.equal(e.causationId, null); assert.equal(e.payloadRef, null);
  assert.throws(() => makeEnvelope({ eventId: 'e1' }), /eventType|tenantId|required/);
  assert.throws(() => makeEnvelope({ eventId: 'e', eventType: 'x', tenantId: 't', source: 's', occurredAt: 'nope', correlationId: 'c' }), /ISO/);
});

test('every emitted event carries the full envelope', async () => {
  const w = world(); w.deliver(ev(w, 'evt-1001')); await w.runtime.runUntilIdle();
  const events = w.runtime.state.events();
  assert.ok(events.length > 5);
  for (const e of events) { for (const k of ENVELOPE_FIELDS) assert.ok(k in e, `${e.eventType} lacks ${k}`); assert.ok(e.eventId && e.tenantId && e.correlationId); }
  const inbound = events.find((e) => e.eventType === 'inbox.message.received');
  assert.equal(inbound.eventId, 'evt-1001'); assert.match(inbound.payloadRef, /^payload:/);
  assert.equal(w.runtime.state.payload(inbound.payloadRef).text.slice(0, 8), 'Cho mình');
});

test('duplicate event -> exactly one run (webhook redelivery, before and after the run finished)', async () => {
  const w = world(); const e = ev(w, 'evt-1001');
  assert.equal(w.deliver(e).duplicate, false);
  assert.equal(w.deliver(e).duplicate, true); // second delivery before the worker ran
  await w.runtime.runUntilIdle();
  assert.equal(w.deliver(e).duplicate, true); // and after
  await w.runtime.runUntilIdle();
  assert.equal(w.runtime.state.listRuns().length, 1);
  assert.equal(w.hub.pms.calls.filter((c) => c.tool === 'pms.quote_get').length, 1);
  assert.equal(w.runtime.state.tx.values('outbox').length, 1);
  assert.equal(w.runtime.state.events({ eventType: 'webhook.duplicate' }).length, 2);
});

test('same eventId from another provider or tenant is NOT a duplicate (unique provider+eventId+tenant)', async () => {
  const w = world();
  const a = { ...BOOK1(1), eventId: 'same-id', provider: 'web-chat-sim' }; const b = { ...BOOK1(2), eventId: 'same-id', provider: 'zalo-sim', conversationExternalId: 'z-1' };
  assert.equal(w.deliver(a).duplicate, false); assert.equal(w.deliver(b).duplicate, false);
  await w.runtime.runUntilIdle(); assert.equal(w.runtime.state.listRuns().length, 2);
});

test('webhook inbox: bad signature, unknown tenant secret and tenant-in-body mismatch are rejected and leave no inbox/outbox rows', () => {
  const w = world(); const rt = w.runtime;
  const body = JSON.stringify({ eventId: 'x1', conversationId: 'CONV-0001', from: 'G', text: 'hi' });
  assert.equal(rt.inbox.receive({ provider: 'zalo-sim', tenantId: 'tenant-a', rawBody: body, headers: { 'x-eba-signature': 'sha256=00' } }).reason, 'signature_mismatch');
  assert.equal(rt.inbox.receive({ provider: 'zalo-sim', tenantId: 'tenant-a', rawBody: body, headers: {} }).reason, 'missing_signature');
  assert.equal(rt.inbox.receive({ provider: 'zalo-sim', tenantId: 'tenant-b', rawBody: body, headers: { 'x-eba-signature': signBody(DEMO_WEBHOOK_SECRET, body) } }).reason, 'no_secret_for_tenant');
  const evil = JSON.stringify({ eventId: 'x2', tenantId: 'tenant-b', text: 'hi' });
  assert.equal(rt.inbox.receive({ provider: 'zalo-sim', tenantId: 'tenant-a', rawBody: evil, headers: { 'x-eba-signature': signBody(DEMO_WEBHOOK_SECRET, evil) } }).reason, 'tenant_mismatch');
  assert.equal(rt.state.tx.values('inbox').length + rt.state.tx.values('outbox').length, 0);
  assert.equal(rt.state.events({ eventType: 'webhook.rejected' }).length, 3);
  assert.equal(hmacVerifier({})({ tenantId: 'x', rawBody: '' }).ok, false);
});

test('outbox worker: failing handler is retried with backoff, then dead-lettered (never dropped)', async () => {
  const w = world(); const rt = w.runtime; let calls = 0;
  rt.onEvent('inbox.message.received', async () => { calls += 1; throw new Error('boom'); });
  w.deliver(BOOK1(1));
  for (let i = 0; i < 5; i++) { await rt.tick(); w.clock.advanceSeconds(120); }
  assert.equal(calls, rt.maxOutboxAttempts);
  const m = rt.state.tx.values('outbox')[0]; assert.equal(m.state, 'dead');
  const dl = rt.state.dlq(); assert.equal(dl.length, 1); assert.equal(dl[0].kind, 'message'); assert.equal(dl[0].state, 'open');
});

test('run records: exact shape, valid states, latest record per runId wins, JSONL on disk', async () => {
  const dir = tmpDir('rec'); const w = world({ stateDir: dir });
  w.deliver(BOOK1(1)); await w.runtime.runUntilIdle();
  const conv = [...w.hub.inbox.conv.values()][0].conversationId; assert.ok(conv);
  w.deliver(YES(2, 'c-1')); await w.runtime.runUntilIdle();
  const recs = readJsonl(path.join(dir, 'runs.jsonl'));
  assert.ok(recs.length > 10);
  for (const r of recs) {
    assert.deepEqual(Object.keys(r).sort(), [...RUN_RECORD_KEYS].sort());
    assert.ok(RUN_STATES.includes(r.state)); assert.deepEqual(Object.keys(r.cost), ['minor', 'currency']); assert.deepEqual(Object.keys(r.usage).sort(), ['estimated', 'tokensIn', 'tokensOut']);
    for (const s of r.steps) assert.deepEqual(Object.keys(s).sort(), [...STEP_KEYS].sort());
    assert.match(r.definitionVersion, /^\d+\.\d+\.\d+\+[0-9a-f]{8}$/);
  }
  const last = recs.filter((r) => r.runId === recs[0].runId).at(-1);
  assert.equal(last.state, 'SUCCEEDED'); assert.equal(last.currentStep, null);
  assert.deepEqual(w.runtime.state.latestRun(last.runId), last);
  const sig = last.steps.find((s) => s.stepId === 'create-reservation');
  assert.match(sig.idempotencyKey, /^req-[0-9a-f]{20}$/); assert.match(sig.resultRef, /^res:run-/); assert.equal(sig.attempt, 1); assert.equal(sig.errorCode, null);
  assert.ok(readJsonl(path.join(dir, 'events.jsonl')).length > 5);
});

test('no secrets in any persisted runtime record: tokens, webhook secret, secret-looking text', async () => {
  const dir = tmpDir('sec'); const w = world({ stateDir: dir });
  const tokens = ['reception', 'booking', 'manager'].map((r) => w.tokenFor('tenant-a', r));
  const e = { ...BOOK1(1), text: 'Cho mình đặt phòng Standard cho 2 người từ 10/12 đến 12/12. api_key=sk-LIVE-ABCDEFGHIJKLMNOPQRSTUV Authorization: Bearer abc.def.ghi' };
  w.deliver(e); await w.runtime.runUntilIdle(); w.deliver(YES(2, 'c-1')); await w.runtime.runUntilIdle();
  assert.equal(w.runtime.state.listRuns()[0].state, 'SUCCEEDED');
  for (const f of ['runs.jsonl', 'events.jsonl', 'rt_tx.jsonl']) {
    const text = (await import('node:fs')).readFileSync(path.join(dir, f), 'utf8');
    for (const t of tokens) assert.ok(!text.includes(t), `${f} contains a token`);
    assert.ok(!/eba_tok_/.test(text), `${f} has token-shaped text`);
    assert.ok(!text.includes(DEMO_WEBHOOK_SECRET), `${f} has the webhook secret`);
    assert.ok(!text.includes('sk-LIVE-ABCDEFGHIJKLMNOPQRSTUV'), `${f} has an api key`);
    assert.ok(!/Bearer abc\.def\.ghi/.test(text), `${f} has a bearer token`);
  }
});

test('toRunRecord never carries internal fields (input, vars, tokens)', async () => {
  const w = world(); w.deliver(BOOK1(1)); await w.runtime.runUntilIdle();
  const rec = w.runtime.state.listRuns()[0]; assert.ok(!('input' in rec) && !('vars' in rec) && !('pending' in rec));
  assert.ok(!JSON.stringify(rec).includes('G-A01'));
  td();
});
