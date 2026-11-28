import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { toMinor, fromMinor } from '../../connectors/providers/_shared/money.mjs';
import { IdempotencyLedger } from '../../connectors/providers/_shared/idempotency.mjs';
import { encodeCursor, decodeCursor, collectPages } from '../../connectors/providers/_shared/pagination.mjs';
import { verifyTimestampedHmac, signTimestampedHmac } from '../../connectors/providers/_shared/signature.mjs';
import { classifyHttp, ProviderError } from '../../connectors/providers/_shared/errors.mjs';
import { redactDeep, registerSecret, redactText } from '../../connectors/providers/_shared/redact.mjs';

describe('provider _shared', () => {
  it('money: integer minor units with ISO exponent', () => {
    assert.equal(toMinor(269.92, 'USD'), 26992); assert.equal(toMinor('1840.5', 'USD'), 184050); assert.equal(toMinor(1100000, 'VND'), 1100000);
    assert.equal(toMinor(0.1 + 0.2, 'USD'), 30); assert.equal(toMinor(-12.345, 'USD'), -1235); assert.equal(fromMinor(26992, 'USD'), 269.92);
    assert.throws(() => toMinor(1, 'usd')); assert.throws(() => toMinor('x', 'USD')); assert.throws(() => toMinor(1, 'XXX'));
  });
  it('ledger: replay, conflict, unknown -> reconcile', async () => {
    const l = new IdempotencyLedger(); let n = 0;
    const a = await l.run('k', { a: 1 }, async () => ++n); const b = await l.run('k', { a: 1 }, async () => ++n);
    assert.deepEqual([a.replayed, b.replayed, b.value, n], [false, true, 1, 1]);
    await assert.rejects(l.run('k', { a: 2 }, async () => 0), (e) => e.code === 'IDEMPOTENCY_CONFLICT');
    const seen = [];
    await assert.rejects(l.run('u', {}, async (f) => { seen.push(f.reconcile); throw new ProviderError('UNKNOWN_OUTCOME', 'X', 'x'); }));
    await l.run('u', {}, async (f) => { seen.push(f.reconcile); return 1; }); assert.deepEqual(seen, [false, true]);
    await assert.rejects(l.run('v', {}, async () => { throw new ProviderError('VALIDATION', 'X', 'x'); })); assert.equal(l.get('v'), undefined, 'definite failures are retryable');
    const c = new IdempotencyLedger(); let runs = 0; const p = [1, 2, 3].map(() => c.run('k', {}, async () => { runs++; await Promise.resolve(); return 'v'; }));
    await Promise.all(p); assert.equal(runs, 1, 'concurrent duplicates run once');
  });
  it('pagination helpers', async () => {
    assert.deepEqual(decodeCursor(encodeCursor({ before: 5 })), { before: 5 }); assert.equal(decodeCursor(undefined), null);
    assert.throws(() => decodeCursor('!!!'), (e) => e.code === 'BAD_CURSOR');
    const pages = [{ items: [1, 2], nextCursor: 'a' }, { items: [3], nextCursor: null }];
    assert.deepEqual((await collectPages(async (c) => pages[c ? 1 : 0])).items, [1, 2, 3]);
    assert.equal((await collectPages(async () => ({ items: [1], nextCursor: 'x' }), { maxPages: 3 })).truncated, true);
  });
  it('signature: timing-safe verify with tolerance and prefix', () => {
    const now = 1_800_000_000_000; const ts = String(now / 1000); const sig = signTimestampedHmac({ secret: 's', timestamp: ts, rawBody: 'body' });
    assert.equal(verifyTimestampedHmac({ secret: 's', timestamp: ts, rawBody: 'body', signature: sig, nowMs: now }).ok, true);
    assert.equal(verifyTimestampedHmac({ secret: 's', timestamp: ts, rawBody: 'bodyX', signature: sig, nowMs: now }).ok, false);
    assert.equal(verifyTimestampedHmac({ secret: 's', timestamp: ts, rawBody: 'body', signature: sig.slice(0, -2), nowMs: now }).ok, false);
    assert.equal(verifyTimestampedHmac({ secret: 's', timestamp: 'abc', rawBody: 'body', signature: sig, nowMs: now }).reason, 'bad_timestamp');
  });
  it('http status -> taxonomy', () => {
    const c = (s, w) => classifyHttp(s, { write: w }).errorClass;
    assert.deepEqual([c(401), c(403), c(429), c(404), c(409), c(422), c(503, false), c(503, true), c(408, true), c(418)], ['AUTH_REVOKED', 'POLICY_DENIED', 'RATE_LIMIT', 'PERMANENT', 'VALIDATION', 'VALIDATION', 'TRANSIENT', 'UNKNOWN_OUTCOME', 'UNKNOWN_OUTCOME', 'PERMANENT']);
  });
  it('redaction', () => {
    registerSecret('s3cr3t-value'); assert.equal(redactText('x s3cr3t-value y'), 'x [REDACTED] y');
    assert.deepEqual(redactDeep({ Authorization: 'Bearer abcdefgh12345', nested: { api_key: 'k', ok: 'fine s3cr3t-value' } }), { Authorization: '[REDACTED]', nested: { api_key: '[REDACTED]', ok: 'fine [REDACTED]' } });
  });
});

import { test as _t } from 'node:test';
import _assert from 'node:assert/strict';
import { createSapoAdapter as _mkSapo } from '../../connectors/providers/sapo/adapter.mjs';
_t('sapo: store slug that could redirect requests (host injection) is rejected', () => {
  for (const bad of ['evil.com/#', 'a.b', 'x@evil.com', '', '-x', 'A_B']) _assert.throws(() => _mkSapo({ transport: {}, clock: () => 0, config: { store: bad, accessToken: 'fake' }, mode: 'recorded' }), /invalid store slug/, bad);
});
