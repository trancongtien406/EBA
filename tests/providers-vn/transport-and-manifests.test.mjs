import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Ajv from 'ajv/dist/2020.js';
import { parse } from 'yaml';
import { PROVIDERS_DIR, clock, sleeper } from './_helpers.mjs';
import { redact, requestWithRetry, TokenManager, mapHttpError, createRecordedTransport, parseRetryAfterMs, ERROR_CODES } from '../../connectors/providers/_vn/transport.mjs';

const ROOT = path.resolve(PROVIDERS_DIR, '../..');
const ids = ['zalo-oa', 'kiotviet', 'sapo', 'haravan', 'misa', 'meta-graph', 'booking-com'];
const KEYS = 'endpoint_schema read_write_scopes token_refresh webhook_signature idempotency rate_limit pagination sandbox versioning tenant_mapping retries error_taxonomy audit data_retention license_terms test_fixtures'.split(' ');
const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schemas/connector.schema.json'), 'utf8'));
const ajv = new Ajv({ allErrors: true, strict: false });
const validate = ajv.compile(schema);

for (const id of ids) {
  test(`connector.yaml ${id}: schema-valid, honest, locked`, () => {
    const dir = path.join(PROVIDERS_DIR, id); const c = parse(fs.readFileSync(path.join(dir, 'connector.yaml'), 'utf8'));
    assert.ok(validate(c), JSON.stringify(validate.errors));
    assert.equal(c.providerId, id); assert.equal(c.live_writes_locked, true); assert.notEqual(c.mode, 'live'); assert.equal(c.status, 'draft');
    assert.ok(['E0', 'E1', 'E2'].includes(c.source.evidence), 'no E3+ without a real sandbox run');
    for (const k of KEYS) assert.ok(k in c.checklist, `checklist.${k}`);
    for (const f of ['adapter.mjs', 'README.md']) assert.ok(fs.existsSync(path.join(dir, f)), f);
    const readme = fs.readFileSync(path.join(dir, 'README.md'), 'utf8');
    assert.match(readme, /verified in docs/i); assert.match(readme, /inferred/i);
    const fx = path.join(dir, 'fixtures/recorded.json');
    if (fs.existsSync(fx)) assert.match(JSON.parse(fs.readFileSync(fx, 'utf8')).source, /@2026-11-28/);
  });
}

test('redact removes tokens/secrets/bearer values recursively', () => {
  const r = redact({ headers: { Authorization: 'Bearer abc.def', access_token: 'x', ok: 'y' }, nested: [{ client_secret: 's', note: 'Bearer zzz123' }] });
  assert.equal(r.headers.Authorization, '[REDACTED]'); assert.equal(r.headers.access_token, '[REDACTED]'); assert.equal(r.headers.ok, 'y');
  assert.equal(r.nested[0].client_secret, '[REDACTED]'); assert.equal(r.nested[0].note, 'Bearer [REDACTED]');
});

const fx = (...responses) => createRecordedTransport({ source: 'inline', interactions: responses.map((response, i) => ({ id: 'i' + i, request: { method: 'GET', url: 'https://x.test/a' }, response })) });
const R = (status, headers = {}, body = {}) => ({ status, headers, body });

test('retry: reads retry 5xx, writes do NOT retry 5xx (unknown outcome), both retry 429', async () => {
  const s = sleeper();
  const ok = await requestWithRetry(fx(R(503), R(200)), 'GET', 'https://x.test/a', {}, { provider: 'p', sleep: s, mode: 'read' });
  assert.equal(ok.status, 200); assert.deepEqual(s.waits, [500]);
  const t = fx(R(503), R(200)); const s2 = sleeper();
  await assert.rejects(requestWithRetry(t, 'GET', 'https://x.test/a', {}, { provider: 'p', sleep: s2, mode: 'write' }), (e) => e.code === 'UNAVAILABLE');
  assert.equal(t.calls.length, 1); assert.deepEqual(s2.waits, []);
  const s3 = sleeper();
  await requestWithRetry(fx(R(429, { 'retry-after': '7' }), R(200)), 'GET', 'https://x.test/a', {}, { provider: 'p', sleep: s3, mode: 'write' });
  assert.deepEqual(s3.waits, [7000]);
});

test('retry: gives up after maxAttempts and caps absurd Retry-After', async () => {
  const s = sleeper();
  await assert.rejects(requestWithRetry(fx(R(429, { 'Retry-After': '9999' }), R(429, { 'Retry-After': '1' }), R(429)), 'GET', 'https://x.test/a', {}, { provider: 'p', sleep: s, maxAttempts: 3 }), (e) => e.code === 'RATE_LIMITED');
  assert.equal(s.waits[0], 60000);
});

test('error taxonomy: HTTP status table, all codes are declared', () => {
  const table = { 401: 'AUTH_EXPIRED', 403: 'FORBIDDEN_SCOPE', 404: 'NOT_FOUND', 400: 'INVALID_REQUEST', 422: 'INVALID_REQUEST', 429: 'RATE_LIMITED', 504: 'TIMEOUT', 500: 'UNAVAILABLE' };
  for (const [st, code] of Object.entries(table)) { const e = mapHttpError('p', R(Number(st))); assert.equal(e.code, code); assert.ok(ERROR_CODES.includes(e.code)); }
  assert.equal(parseRetryAfterMs({ 'Retry-After': '3' }), 3000); assert.equal(parseRetryAfterMs({}), null);
});

test('TokenManager: single-flight refresh, skew, no refresh flow -> AUTH_EXPIRED', async () => {
  const c = clock(); let n = 0;
  const tm = new TokenManager({ provider: 'p', clock: c, state: {}, refresh: async () => { n++; return { accessToken: 'T' + n, expiresInSec: 100 }; } });
  const [x, y] = await Promise.all([tm.get(), tm.get()]); assert.equal(x, y); assert.equal(n, 1);
  c.advance(39e3); assert.equal(tm.expired(), false); c.advance(2e3); assert.equal(tm.expired(), true); // 60s skew
  await assert.rejects(new TokenManager({ provider: 'p', clock: c, state: {} }).get(), (e) => e.code === 'AUTH_EXPIRED');
});

test('recorded transport: unmatched -> throws; consumed interactions are not replayed', async () => {
  const t = fx(R(200)); await t.request('GET', 'https://x.test/a');
  await assert.rejects(t.request('GET', 'https://x.test/a'), /NO_RECORDING/);
  await assert.rejects(t.request('GET', 'https://x.test/other'), /NO_RECORDING/);
});
