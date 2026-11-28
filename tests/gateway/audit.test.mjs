// Audit log: append-only, hash-chained, redacted. No secrets or raw PII in audit, logs, approvals or store files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { world, tmpDir, WRITE, PUBLISH, FileStore } from './helpers.mjs';
import { redact, redactString } from '../../packages/policy-gateway/index.mjs';

const SECRETS = ['FAKE-SECRET-apikey-0001', 'Bearer FAKE-SECRET-bearer-0002', 'AKI' + 'AABCDEFGHIJKLMNOP', 'ghp_' + 'a'.repeat(36), 'sk-' + 'b'.repeat(32), 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijkl'];
const PII = ['0900000001', 'guest01@example.test'];

test('redaction helpers: keys, bearer, key=value, cloud keys, JWT, private keys, e-mail and long digit runs', () => {
  assert.equal(redactString('Authorization: Bearer abc.def-123'), 'Authorization: Bearer [REDACTED]');
  assert.equal(redactString('api_key=hunter2 ok'), 'api_key=[REDACTED] ok');
  assert.equal(redactString('mail nguyen@example.test'), 'mail n***@example.test');
  assert.equal(redactString('sdt 0900000001'), 'sdt ***001');
  const pk = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ');
  assert.equal(redactString(`${pk}\nMIIabc\n-----END PRIVATE KEY-----`), '[REDACTED]');
  for (const s of SECRETS) assert.ok(!redactString(`x ${s} y`).includes(s.replace('Bearer ', '')), s);
  assert.deepEqual(redact({ a: { clientSecret: 'x', n: 5 }, list: [{ password: 'p' }], authorization: 'z' }), { a: { clientSecret: '[REDACTED]', n: 5 }, list: [{ password: '[REDACTED]' }], authorization: '[REDACTED]' });
  assert.deepEqual(redact(null), null); const deep = {}; let c = deep; for (let i = 0; i < 100; i++) c = c.n = {}; assert.ok(JSON.stringify(redact(deep)).includes('TRUNCATED'));
});

test('no secrets or raw PII reach the audit chain, gateway logs, stored approvals or any store file', async () => {
  const dir = tmpDir('red'); const w = world({ store: new FileStore({ dir }) });
  await w.call('agent', 'crm.contact_upsert', WRITE(1, { phone: PII[0], email: PII[1], note: `x ${SECRETS.join(' ')}`.slice(0, 0), displayName: `k ${SECRETS.join(' ')} password=hunter2hunter2` }));
  await w.call('agent', 'social.post_publish', PUBLISH(1, { caption: `lien he ${PII.join(' ')} ${SECRETS.join(' ')}` }));
  await w.call('agent', 'pms.reservation_get', { reservationId: `RSV ${SECRETS[0]}` });
  await w.call(`Bearer ${SECRETS[1]}`, 'pms.reservation_get', { reservationId: 'x' });
  const blob = w.gw.audit.serialize() + w.gw.logs.join('\n') + JSON.stringify(w.gw.listPending()) + Object.values(w.tokens).join('');
  for (const s of [...SECRETS.map((x) => x.replace('Bearer ', '')), ...PII, 'hunter2hunter2']) assert.ok(!(w.gw.audit.serialize() + w.gw.logs.join('\n') + JSON.stringify(w.gw.listPending())).includes(s), 'leak: ' + s.slice(0, 12));
  for (const tok of Object.values(w.tokens)) assert.ok(!blob.replace(Object.values(w.tokens).join(''), '').includes(tok));
  w.gw.close();
  for (const f of ['audit.jsonl', 'approvals.jsonl']) { const t = fs.readFileSync(path.join(dir, f), 'utf8'); for (const s of [...SECRETS.map((x) => x.replace('Bearer ', '')), ...PII, 'hunter2hunter2', ...Object.values(w.tokens)]) assert.ok(!t.includes(s), `${f} leaks ${s.slice(0, 12)}`); }
  assert.match(w.gw.audit.entries().find((e) => e.toolId === 'crm.contact_upsert').payloadDigest, /^[0-9a-f]{64}$/, 'digest kept for forensics');
  assert.equal(w.adapter.callsTo('crm.contact_upsert')[0].input.phone, PII[0], 'business data sent to the connector is not altered by redaction');
});

test('audit is append-only: copies only, no delete/clear/update API, chain links every entry, every decision is audited', async () => {
  const w = world(); await w.call('agent', 'pms.availability_search', { arrivalDate: '2026-12-10', departureDate: '2026-12-11' }); await w.call('nope', 'pms.availability_search', {});
  const copy = w.gw.audit.entries(); copy[0].decision = 'FORGED'; copy.pop(); assert.equal(w.gw.audit.entries()[0].decision, 'ALLOW'); assert.equal(w.gw.audit.length, 2);
  for (const k of ['delete', 'clear', 'update', 'remove', 'truncate']) assert.equal(w.gw.audit[k], undefined);
  const es = w.gw.audit.entries(); assert.equal(es[0].prevHash, 'GENESIS'); assert.equal(es[1].prevHash, es[0].hash); assert.deepEqual(es.map((e) => e.seq), [1, 2]);
  assert.ok(w.gw.audit.verifyChain()); assert.deepEqual(es.map((e) => e.decision), ['ALLOW', 'DENY']);
  for (const k of ['tenantId', 'actorId', 'eventType', 'resourceRef', 'correlationId', 'traceId', 'policyVersion', 'decision', 'payloadDigest', 'ts']) assert.ok(k in es[0], k);
});

test('audit entries are deterministic for a fixed clock (no random ids or timestamps)', async () => {
  const run = async () => { const w = world(); await w.call('agent', 'crm.contact_upsert', WRITE(1)); await w.call('agent', 'social.post_publish', PUBLISH(1)); return w.gw.audit.entries().map((e) => e.hash); };
  assert.deepEqual(await run(), await run());
});
