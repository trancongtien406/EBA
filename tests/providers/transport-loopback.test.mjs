// Proves the test-only `allowInsecureLoopbackForTests` option of HttpTransport cannot be used against anything but loopback. Deterministic: fetch is faked.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { HttpTransport, isLoopbackHost } from '../../connectors/providers/_shared/transport.mjs';
import { ProviderError } from '../../connectors/providers/_shared/errors.mjs';

const env = { EBA_ALLOW_NETWORK: '1', EBA_TEST_CRED: 'canary-loopback-cred-1234' };
const mk = (o = {}) => {
  const seen = [];
  const fetchImpl = async (url, init) => { seen.push({ url: String(url), method: init.method }); return { status: 200, text: async () => '{"ok":true}', headers: new Map() }; };
  return { seen, t: new HttpTransport({ baseUrl: 'http://127.0.0.1:3100', mode: 'sandbox', credentialRef: 'EBA_TEST_CRED', authHeader: (s) => ({ api_access_token: s }), env, fetchImpl, allowInsecureLoopbackForTests: true, ...o }) };
};
const refused = async (p, code = 'EGRESS_REFUSED') => { await assert.rejects(p, (e) => e instanceof ProviderError && e.code === code, 'expected ' + code); };

describe('HttpTransport allowInsecureLoopbackForTests', () => {
  it('isLoopbackHost is literal-only', () => {
    for (const h of ['127.0.0.1', '[::1]', 'localhost']) assert.equal(isLoopbackHost(h), true);
    for (const h of ['127.0.0.2', '0.0.0.0', 'localhost.evil.com', 'evil.localhost', '10.0.0.1', '192.168.1.5', 'example.com', '127.0.0.1.nip.io', '']) assert.equal(isLoopbackHost(h), false, h);
  });
  it('allows plain http reads and writes on loopback in sandbox mode', async () => {
    const { t, seen } = mk();
    assert.equal((await t.request({ method: 'GET', path: '/api', intent: 'read' })).status, 200);
    assert.equal((await t.request({ method: 'POST', path: '/x', intent: 'write', body: {} })).status, 200);
    assert.deepEqual(seen.map((s) => s.url), ['http://127.0.0.1:3100/api', 'http://127.0.0.1:3100/x']);
  });
  it('refuses non-loopback base URLs at construction', () => {
    for (const baseUrl of ['http://example.com', 'https://api.chatwoot.example', 'http://10.0.0.5:3000', 'http://127.0.0.1.nip.io', 'http://localhost.evil.com', 'not a url', 'http://0.0.0.0:3000']) {
      assert.throws(() => mk({ baseUrl }), (e) => e instanceof ProviderError && e.code === 'EGRESS_REFUSED', baseUrl);
    }
  });
  it('refuses mode live and mode recorded with the option', () => {
    assert.throws(() => mk({ mode: 'live' }), (e) => e.code === 'EGRESS_REFUSED');
    assert.throws(() => mk({ mode: 'recorded' }), (e) => e.code === 'EGRESS_REFUSED');
  });
  it('cannot be steered to another host through the request path', async () => {
    const { t, seen } = mk();
    await refused(t.request({ method: 'GET', path: '@evil.example.com/x', intent: 'read' }));
    await refused(t.request({ method: 'GET', path: 'evil.example.com/x', intent: 'read' }));
    assert.equal(seen.length, 0, 'no request left the process');
  });
  it('still requires EBA_ALLOW_NETWORK=1 and the credential', async () => {
    await refused(mk({ env: { EBA_TEST_CRED: 'x-credential-1' } }).t.request({ method: 'GET', path: '/api', intent: 'read' }), 'NETWORK_REFUSED_FLAG');
    await refused(mk({ env: { EBA_ALLOW_NETWORK: '1' } }).t.request({ method: 'GET', path: '/api', intent: 'read' }), 'CREDENTIAL_MISSING');
  });
  it('without the option nothing changes: http refused, writes locked, https required', async () => {
    const { t } = mk({ allowInsecureLoopbackForTests: undefined });
    await refused(t.request({ method: 'GET', path: '/api', intent: 'read' }));
    const h = mk({ allowInsecureLoopbackForTests: undefined, baseUrl: 'https://127.0.0.1:3100' }).t;
    await refused(h.request({ method: 'POST', path: '/x', intent: 'write', body: {} }), 'LIVE_WRITES_LOCKED');
  });
  it('liveWritesLocked:false is still rejected', () => assert.throws(() => mk({ liveWritesLocked: false })));
});
