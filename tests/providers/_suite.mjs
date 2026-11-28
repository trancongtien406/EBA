// Shared provider-adapter contract suite (master doc M04 DoD): canonical result shape, pagination, scope denied, timeout mapping,
// replay-safe idempotency, signature verify, no network, no secrets in logs. ALL against recorded hand-written fixtures (evidence E2 at most).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FakeClock } from '../../connectors/mock/common.mjs';
import { RecordedTransport, HttpTransport, loadFixtureFile } from '../../connectors/providers/_shared/transport.mjs';
import { ProviderError, ERROR_CLASSES } from '../../connectors/providers/_shared/errors.mjs';
import { loadConnector, loadToolManifest, PROVIDERS_DIR } from '../../connectors/providers/_shared/adapter-base.mjs';
import { signTimestampedHmac } from '../../connectors/providers/_shared/signature.mjs';

export const CANARY = 'canary-secret-9f3a7c1e5b';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const fixtureDoc = (id) => loadFixtureFile(path.join(PROVIDERS_DIR, id, 'fixtures', fs.readdirSync(path.join(PROVIDERS_DIR, id, 'fixtures')).find((f) => f.endsWith('.json'))));

const rejects = async (p, cls, code) => {
  try { await p; } catch (e) {
    assert.ok(e instanceof ProviderError, 'expected ProviderError, got ' + e?.stack);
    assert.equal(e.errorClass, cls, `${e.errorClass}/${e.code}: ${e.message}`);
    if (code) assert.equal(e.code, code);
    return e;
  }
  assert.fail('expected rejection ' + cls);
};

export function runContractSuite(profile) {
  const { id } = profile;
  const connector = loadConnector(id);
  const allScopes = [...new Set(connector.supportedTools.flatMap((t) => loadToolManifest(t).scopes))];
  const ctx = { tenantId: 'tenant-a', actorId: 'actor-1', correlationId: 'corr-1', scopes: allScopes };

  function mk(extra = {}) {
    const transport = new RecordedTransport([fixtureDoc(id)]);
    const clock = new FakeClock('2026-12-01T03:00:00.000Z');
    const logs = [];
    const logger = { info: (r) => logs.push(r), warn: (r) => logs.push(r), error: (r) => logs.push(r) };
    const adapter = profile.createAdapter({ transport, clock, logger, sleep: async () => {}, tenants: profile.tenants, ...extra });
    const call = async (tool, input, c = ctx) => { clock.advance(61_000); return adapter.invoke(tool, c, input); };
    return { adapter, transport, clock, logs, call };
  }

  describe(`provider contract: ${id}`, () => {
    it('connector.yaml is honest and safe', () => {
      assert.equal(connector.live_writes_locked, true);
      assert.notEqual(connector.mode, 'live');
      assert.ok(['recorded', 'sandbox'].includes(connector.mode));
      assert.ok(connector.source.evidence <= 'E2', 'evidence must not exceed E2');
      for (const k of ['endpoint_schema', 'read_write_scopes', 'token_refresh', 'webhook_signature', 'idempotency', 'rate_limit', 'pagination', 'sandbox', 'versioning', 'tenant_mapping', 'retries', 'error_taxonomy', 'audit', 'data_retention', 'license_terms', 'test_fixtures']) {
        assert.match(connector.checklist[k] || '', /^(done|partial|n\/a|unknown)/, `checklist.${k}`);
      }
      const { adapter } = mk();
      assert.deepEqual([...adapter.supportedTools].sort(), [...connector.supportedTools].sort(), 'every supportedTool has a handler');
      for (const t of profile.notImplemented || []) assert.ok(!connector.supportedTools.includes(t), `${t} must stay unsupported`);
    });

    it('fixtures are labelled source <url>@<sha>', () => {
      const d = fixtureDoc(id);
      assert.match(d.source, /^https?:\/\/.+@([0-9a-f]{7,40}|unverified)$/);
      assert.match(d.note, /(HAND-WRITTEN|INFERRED)/);
      assert.match(d.note, /SIMULATED/);
    });

    for (const r of profile.reads || []) {
      it(`canonical result shape: ${r.tool}`, async () => {
        const { call, transport } = mk();
        const out = await call(r.tool, r.input);
        assert.equal(out.providerRef?.provider, id, 'providerRef present');
        const walk = (v, k = '') => {
          if (Array.isArray(v)) return v.forEach((x) => walk(x, k));
          if (v && typeof v === 'object') return Object.entries(v).forEach(([kk, x]) => walk(x, kk));
          if (/Minor$/.test(k)) assert.ok(Number.isInteger(v), `${k} must be integer minor units`);
          if (/(At|expiresAt)$/.test(k) && typeof v === 'string') assert.match(v, /(Z|[+-]\d\d:\d\d)$/, `${k} needs a timezone`);
        };
        walk(out);
        r.check?.(out);
        assert.equal(transport.writeCalls.length, 0, 'reads never write');
      });
    }

    it('input validation → VALIDATION, no provider call', async () => {
      const { call, transport } = mk();
      const tool = (profile.reads?.[0] ?? profile.writes[0]).tool ?? profile.probe.tool;
      await rejects(call(tool, { totallyUnknown: 1 }), 'VALIDATION', 'INPUT_INVALID');
      assert.equal(transport.calls.length, 0);
    });

    it('scope denied locally → POLICY_DENIED, no provider call; missing scopes array fails closed', async () => {
      const { call, transport } = mk();
      await rejects(call(profile.probe.tool, profile.probe.input, { ...ctx, scopes: [] }), 'POLICY_DENIED', 'SCOPE_DENIED');
      const { scopes, ...noScopes } = ctx;
      await rejects(call(profile.probe.tool, profile.probe.input, noScopes), 'POLICY_DENIED', 'SCOPE_DENIED');
      assert.equal(transport.calls.length, 0);
    });

    it('tenant without mapping → POLICY_DENIED', async () => {
      const { call } = mk();
      await rejects(call(profile.probe.tool, profile.probe.input, { ...ctx, tenantId: 'tenant-unknown' }), 'POLICY_DENIED', 'TENANT_UNMAPPED');
    });

    it('provider 403 → POLICY_DENIED; 401 → AUTH_REVOKED; 429 → RATE_LIMIT (retry-after); 400 → VALIDATION', async () => {
      for (const [status, cls, headers] of [[403, 'POLICY_DENIED'], [401, 'AUTH_REVOKED'], [429, 'RATE_LIMIT', { 'retry-after': '2' }], [400, 'VALIDATION'], [422, 'VALIDATION']]) {
        const { call, transport } = mk();
        transport.inject(profile.probe.match, { status, headers, body: { message: 'x' } }, 10);
        const e = await rejects(call(profile.probe.tool, profile.probe.input), cls);
        if (status === 429) assert.equal(e.retryAfterMs, 2000);
      }
    });

    it('read timeout/5xx → TRANSIENT (bounded retries, no write)', async () => {
      for (const resp of [{ fault: 'timeout' }, { status: 503, body: {} }, { fault: 'network' }]) {
        const { call, transport } = mk();
        transport.inject(profile.probe.match, resp, 10);
        await rejects(call(profile.probe.tool, profile.probe.input), 'TRANSIENT');
        assert.equal(transport.writeCalls.length, 0);
      }
    });

    it('fails closed on unrecorded requests', async () => {
      const { transport } = mk();
      await rejects(transport.request({ method: 'GET', path: '/not/recorded', intent: 'read' }), 'PERMANENT', 'UNRECORDED_REQUEST');
    });

    it('pagination', async (t) => {
      if (!profile.pagination) return t.skip('provider has no paginated canonical tool: ' + (profile.paginationNote || 'n/a'));
      const { call } = mk();
      await profile.pagination(call, assert);
    });

    describe('writes', () => {
      for (const [i, w] of (profile.writes || []).entries()) {
        it(`write #${i + 1}: replay-safe, conflict, timeout → UNKNOWN_OUTCOME (no blind retry)`, async () => {
          // replay-safe: same requestId twice -> provider written once
          let m = mk(); let { tool, input, writeMatch } = await w.prep(m.call);
          const first = await m.call(tool, input);
          const writesAfterFirst = m.transport.writeCalls.length; assert.ok(writesAfterFirst >= 1, 'a write reached the provider');
          const second = await m.call(tool, input);
          assert.equal(second.replayed, true); assert.equal(m.transport.writeCalls.length, writesAfterFirst, 'replay caused no second provider write');
          assert.deepEqual({ ...second, replayed: undefined }, { ...first, replayed: undefined });
          // same requestId, different payload
          await rejects(m.call(tool, w.mutate(input)), 'VALIDATION', 'IDEMPOTENCY_CONFLICT');
          // timeout after sending the write
          m = mk(); ({ tool, input, writeMatch } = await w.prep(m.call));
          m.transport.inject(writeMatch, { fault: 'timeout' }, 1);
          const e = await rejects(m.call(tool, input), 'UNKNOWN_OUTCOME', 'WRITE_OUTCOME_UNKNOWN');
          assert.ok(e.retryable === false);
          assert.equal(m.transport.writeCalls.length, 1, 'adapter did not blind-retry the write');
          // provider 5xx on write is also UNKNOWN_OUTCOME; 4xx validation is not
          m = mk(); ({ tool, input, writeMatch } = await w.prep(m.call));
          m.transport.inject(writeMatch, { status: 502, body: {} }, 1);
          await rejects(m.call(tool, input), 'UNKNOWN_OUTCOME');
          m = mk(); ({ tool, input, writeMatch } = await w.prep(m.call));
          m.transport.inject(writeMatch, { status: 422, body: {} }, 1);
          await rejects(m.call(tool, input), 'VALIDATION');
          // writes need a requestId
          const { requestId, ...noReq } = input;
          await rejects(m.call(tool, noReq), 'VALIDATION');
        });
      }
    });

    it('local rate limiter → RATE_LIMIT', async () => {
      const m = mk(); const per = connector.rateLimit.per_minute;
      for (let i = 0; i < per; i++) await m.adapter.invoke(profile.probe.tool, ctx, profile.probe.input);
      const e = await rejects(m.adapter.invoke(profile.probe.tool, ctx, profile.probe.input), 'RATE_LIMIT', 'LOCAL_RATE_LIMIT');
      assert.ok(e.retryAfterMs > 0);
    });

    for (const t of profile.notImplemented || []) {
      it(`${t} is not implemented (locked/unsupported)`, async () => {
        const { call, transport } = mk();
        await rejects(call(t, {}), 'PERMANENT', 'UNSUPPORTED_TOOL');
        assert.equal(transport.calls.length, 0);
      });
    }

    describe('webhook signature', () => {
      if (!profile.webhook) {
        it('no scheme defined by provider → fails closed', () => {
          const { adapter } = mk();
          const r = adapter.verifyWebhook({ secret: 's', headers: {}, rawBody: '{}' });
          assert.equal(r.ok, false); assert.match(r.reason, /no_signature_scheme/);
        });
        return;
      }
      const wh = profile.webhook; const nowMs = Date.parse('2026-12-01T03:00:00Z');
      const body = '{"id":"evt_1","event":"x","data":{"a":1}}'; const ts = String(Math.floor(nowMs / 1000));
      const headers = (b = body, t = ts, secret = 'whsec_test_secret') => wh.headers({ timestamp: t, signature: signTimestampedHmac({ secret, timestamp: t, rawBody: b }), eventId: 'evt_1' });
      it('valid signature accepted (+event id for dedupe)', () => {
        const r = mk().adapter.verifyWebhook({ secret: 'whsec_test_secret', headers: headers(), rawBody: body, nowMs });
        assert.equal(r.ok, true); assert.equal(r.eventId, 'evt_1');
      });
      it('tampered body, wrong secret, stale timestamp, missing headers → rejected', () => {
        const { adapter } = mk(); const v = (o) => adapter.verifyWebhook({ secret: 'whsec_test_secret', nowMs, ...o });
        assert.equal(v({ headers: headers(), rawBody: body.replace('"a":1', '"a":2') }).ok, false);
        assert.equal(v({ headers: headers(body, ts, 'other'), rawBody: body }).ok, false);
        const old = String(Math.floor(nowMs / 1000) - 3600);
        assert.equal(v({ headers: headers(body, old), rawBody: body }).reason, 'timestamp_outside_tolerance');
        assert.equal(v({ headers: {}, rawBody: body }).ok, false);
        assert.equal(v({ headers: headers(), rawBody: body, secret: '' }).ok, false);
      });
    });

    describe('no network, no secrets', () => {
      const fakeRes = (status, text) => ({ status, text: async () => text, headers: { forEach() {} } });
      it('recorded adapter never touches fetch', async () => {
        const real = globalThis.fetch; let hit = 0; globalThis.fetch = () => { hit++; throw new Error('network!'); };
        try { const m = mk(); for (const r of profile.reads || []) await m.call(r.tool, r.input); await m.call(profile.probe.tool, profile.probe.input).catch(() => {}); } finally { globalThis.fetch = real; }
        assert.equal(hit, 0);
      });
      it('HttpTransport refuses unless sandbox|live AND credential AND EBA_ALLOW_NETWORK=1; writes always refused', async () => {
        let calls = 0; const fetchImpl = async () => { calls++; return fakeRes(200, '{}'); };
        const base = { baseUrl: 'https://provider.invalid', credentialRef: 'EBA_TEST_CRED', authHeader: (s) => ({ authorization: `Bearer ${s}` }), fetchImpl };
        const read = { method: 'GET', path: '/x', intent: 'read' };
        const env = { EBA_ALLOW_NETWORK: '1', EBA_TEST_CRED: CANARY };
        await rejects(new HttpTransport({ ...base, mode: 'recorded', env }).request(read), 'POLICY_DENIED', 'NETWORK_REFUSED_MODE');
        await rejects(new HttpTransport({ ...base, mode: 'sandbox', env: { EBA_TEST_CRED: CANARY } }).request(read), 'POLICY_DENIED', 'NETWORK_REFUSED_FLAG');
        await rejects(new HttpTransport({ ...base, mode: 'sandbox', env: { EBA_ALLOW_NETWORK: '1' } }).request(read), 'AUTH_REVOKED', 'CREDENTIAL_MISSING');
        await rejects(new HttpTransport({ ...base, mode: 'sandbox', env }).request({ ...read, method: 'POST', intent: 'write', body: {} }), 'POLICY_DENIED', 'LIVE_WRITES_LOCKED');
        assert.throws(() => new HttpTransport({ ...base, mode: 'sandbox', env, liveWritesLocked: false }));
        assert.equal(calls, 0, 'fetch never called on a refused request');
        const ok = await new HttpTransport({ ...base, mode: 'sandbox', env }).request(read);
        assert.equal(ok.status, 200); assert.equal(calls, 1);
      });
      it('secrets never appear in logs, errors or recorded call headers (even if the provider echoes them)', async () => {
        const seen = [];
        const fetchImpl = async (url, init) => { seen.push(init.headers); return fakeRes(500, JSON.stringify({ message: `boom token ${CANARY}`, echo: CANARY })); };
        const http = new HttpTransport({ baseUrl: 'https://provider.invalid', mode: 'sandbox', credentialRef: 'EBA_TEST_CRED', authHeader: (s) => ({ authorization: `Bearer ${s}`, 'x-api-key': s }), fetchImpl, env: { EBA_ALLOW_NETWORK: '1', EBA_TEST_CRED: CANARY } });
        const logs = []; const lg = { info: (r) => logs.push(r), warn: (r) => logs.push(r), error: (r) => logs.push(r) };
        const adapter = profile.createAdapter({ transport: http, clock: new FakeClock(), logger: lg, sleep: async () => {}, tenants: profile.tenants });
        const e = await rejects(adapter.invoke(profile.probe.tool, ctx, profile.probe.input), 'TRANSIENT');
        assert.ok(seen.length >= 1 && seen[0].authorization.includes(CANARY), 'credential was actually sent to the (fake) provider');
        const dump = JSON.stringify({ m: e.message, d: e.details, c: e.code, logs, stack: String(e.stack).split('\n')[0] });
        assert.ok(!dump.includes(CANARY), 'canary leaked: ' + dump);
        const m = mk(); await m.call(profile.probe.tool, profile.probe.input).catch(() => {});
        assert.ok(!JSON.stringify(m.transport.calls).includes(CANARY));
      });
    });

    it('error classes are in the M05 taxonomy', () => {
      assert.deepEqual([...ERROR_CLASSES].sort(), ['AUTH_REVOKED', 'PERMANENT', 'POLICY_DENIED', 'RATE_LIMIT', 'TRANSIENT', 'UNKNOWN_OUTCOME', 'VALIDATION']);
    });
  });
  return { mk, ctx };
}
export { rejects, ROOT };
