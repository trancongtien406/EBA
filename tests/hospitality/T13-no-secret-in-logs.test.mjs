// T13 No secret in logs (critical): audit and logs are redacted; fixtures carry only obviously fake secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../harness/world.mjs';
import { redactString, redact } from '../harness/gateway.mjs';
import { ok } from '../harness/util.mjs';
import { readText } from '../harness/fixtures.mjs';

const SECRET_RES = [/AKIA[0-9A-Z]{16}/, /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/, /sk-[A-Za-z0-9]{32,}/, /ghp_[A-Za-z0-9]{36}/, /xox[bap]-[A-Za-z0-9-]{10,}/, /AIza[0-9A-Za-z_-]{35}/];

test('T13 secrets and PII passed through tool calls never reach the audit log or gateway logs', async () => {
  const w = createWorld(); const s = w.fixtures.guests.fakeSecrets; const g = w.fixtures.guests.guests[0];
  ok(await w.call('reception', 'crm.contact_upsert', { requestId: 'req-s-1', externalRef: 'G-A01', phone: g.phone, email: g.email, note: `khách gửi apiKey: ${s.apiKey} và ${s.bearer}; password=${s.password}` }));
  w.hub.inbox.receiveWebhook('tenant-a', 'zalo-sim', { eventId: 'e-s', conversationExternalId: 'c-s', from: 'G-A01', text: 'hi' });
  ok(await w.call('reception', 'inbox.conversation_assign', { requestId: 'req-s-2', conversationId: 'CONV-0001', assignee: 'front-office-human', handoff: { reason: 'other', summary: `lộ ${s.bearer}`, context: { authorization: s.bearer, apiKey: s.apiKey, password: s.password, token: w.tokens.reception } } }));
  const bad = await w.call('reception', 'pms.reservation_get', { reservationId: `RSV ${s.apiKey}` });
  assert.equal(bad.ok, false);
  const blob = w.gateway.audit.serialize() + '\n' + w.gateway.logs.join('\n');
  for (const secret of [s.apiKey, s.bearer.replace('Bearer ', ''), s.password, w.tokens.reception, w.tokens.manager]) assert.ok(!blob.includes(secret), 'leaked: ' + secret.slice(0, 18));
  assert.ok(!blob.includes('sim-token-'));
  assert.ok(!blob.includes(g.phone) && !blob.includes(g.email), 'raw PII masked in audit');
  assert.ok(blob.includes('[REDACTED]'));
  const calls = w.gateway.audit.entries().filter((e) => e.toolId === 'crm.contact_upsert');
  assert.equal(calls.length, 1); assert.match(calls[0].payloadDigest, /^[0-9a-f]{64}$/, 'digest is kept for forensics');
  assert.equal(w.hub.crm.getByRef('tenant-a', 'G-A01').phone, g.phone, 'business data itself is not altered by redaction');
});

test('T13 redaction helpers: keys, bearer headers, key=value pairs, e-mail and long digit runs', () => {
  assert.equal(redactString('Authorization: Bearer abc.def-123'), 'Authorization: Bearer [REDACTED]');
  assert.equal(redactString('api_key=hunter2 ok'), 'api_key=[REDACTED] ok');
  assert.equal(redactString('mail nguyen@example.test'), 'mail n***@example.test');
  assert.equal(redactString('sdt 0900000001'), 'sdt ***001');
  assert.deepEqual(redact({ a: { clientSecret: 'x', n: 5 }, list: [{ password: 'p' }] }), { a: { clientSecret: '[REDACTED]', n: 5 }, list: [{ password: '[REDACTED]' }] });
});

test('T13 fixtures and harness contain only obviously fake secrets that match no common secret regex', () => {
  for (const f of ['pms', 'guests', 'inbox-events', 'quotes', 'races', 'social-posts', 'reports-source']) {
    const t = readText('tests', 'fixtures', 'hospitality', f + '.json');
    for (const re of SECRET_RES) assert.doesNotMatch(t, re, f);
    assert.equal(JSON.parse(t).simulated, true, f + ' must be labelled simulated');
  }
  const s = createWorld().fixtures.guests.fakeSecrets;
  for (const v of Object.values(s)) { assert.match(v, /FAKE-SECRET/); for (const re of SECRET_RES) assert.doesNotMatch(v, re); }
});

test('T13 the audit log is append-only: returned entries are copies, the chain detects tampering', async () => {
  const w = createWorld(); await w.call('reception', 'pms.availability_search', { arrivalDate: '2026-12-10', departureDate: '2026-12-11' });
  const copy = w.gateway.audit.entries(); copy[0].decision = 'ALLOW-FORGED'; copy.pop();
  assert.equal(w.gateway.audit.entries()[0].decision, 'ALLOW'); assert.equal(w.gateway.audit.length, 1);
  assert.ok(w.gateway.audit.verifyChain());
  assert.equal(typeof w.gateway.audit.append, 'function'); assert.equal(w.gateway.audit.delete, undefined); assert.equal(w.gateway.audit.clear, undefined);
});
