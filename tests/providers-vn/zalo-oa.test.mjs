import test from 'node:test';
import assert from 'node:assert/strict';
import { createZaloOaAdapter, CS_WINDOW_MS } from '../../connectors/providers/zalo-oa/adapter.mjs';
import { recorded, clock, sleeper, ctx, noSecrets, sha256Hex } from './_helpers.mjs';

const config = { appId: 'APP_FIXTURE', appSecret: 'APP_SECRET_FIXTURE', oaSecret: 'OA_SECRET_FIXTURE' };
const SECRETS = ['APP_SECRET_FIXTURE', 'OA_SECRET_FIXTURE', 'FIXTURE_ACCESS_1', 'FIXTURE_ACCESS_2', 'FIXTURE_REFRESH_1', 'FIXTURE_REFRESH_2'];
const mk = (ids, opts = {}) => {
  const c = opts.clock ?? clock(); const transport = recorded('zalo-oa', ids); const sleep = sleeper();
  const a = createZaloOaAdapter({ transport, clock: c, config, sleep, tokens: opts.tokens ?? { accessToken: 'FIXTURE_ACCESS_1', refreshToken: 'FIXTURE_REFRESH_1', expiresAt: c.now() + 10 * 86400e3 }, ...opts.extra });
  return { a, c, transport, sleep };
};
function signed(c, ev, { key = config.oaSecret } = {}) {
  const raw = JSON.stringify({ ...ev, timestamp: ev.timestamp ?? String(c.now()) });
  return { rawBody: raw, headers: { 'X-ZEvent-Signature': sha256Hex(config.appId + raw + JSON.parse(raw).timestamp + key) } };
}
const userMsg = (c, ageMs = 0, id = 'w1') => signed(c, { event_name: 'user_send_text', sender: { id: 'U100' }, message: { msg_id: id, text: 'hi' }, timestamp: String(c.now() - ageMs) });
const send = (a, o = {}) => a.tools['inbox.message_send'](ctx, { requestId: 'req-0001', conversationId: 'U100', text: 'Xin chao anh', purpose: 'service', ...o });

test('live mode is rejected (live_writes_locked)', () => {
  assert.throws(() => createZaloOaAdapter({ transport: recorded('zalo-oa'), clock: clock(), config, mode: 'live' }), (e) => e.code === 'LIVE_WRITES_LOCKED');
});

test('send inside 48h window: request shape + output', async () => {
  const { a, c, transport } = mk(['zalo.cs.send.ok']);
  a.ingestWebhook(userMsg(c)); c.advance(3600e3);
  const out = await send(a);
  assert.equal(out.outboundId, 'zmsg-0001'); assert.equal(out.channel, 'zalo-oa'); assert.equal(out.simulated, true);
  const call = transport.calls[0];
  assert.equal(call.method, 'POST'); assert.equal(call.url, 'https://openapi.zalo.me/v3.0/oa/message/cs');
  assert.deepEqual(call.body, { recipient: { user_id: 'U100' }, message: { text: 'Xin chao anh' } });
  assert.equal(call.headers.access_token, '[REDACTED]');
});

test('send outside 48h window is denied without any network call', async () => {
  const { a, c, transport } = mk([]);
  a.ingestWebhook(userMsg(c)); c.advance(CS_WINDOW_MS + 1000);
  await assert.rejects(send(a), (e) => e.code === 'POLICY_WINDOW_CLOSED');
  assert.equal(transport.calls.length, 0);
});

test('window boundary: exactly 48h still allowed', async () => {
  const { a, c } = mk(['zalo.cs.send.ok']);
  a.ingestWebhook(userMsg(c)); c.advance(CS_WINDOW_MS);
  assert.equal((await send(a)).status, 'sent');
});

test('unknown window fails closed; transactional out-of-window needs ZNS (not implemented)', async () => {
  const { a, transport } = mk([]);
  await assert.rejects(send(a), (e) => e.code === 'POLICY_WINDOW_UNKNOWN');
  await assert.rejects(send(a, { purpose: 'transactional', requestId: 'req-0002' }), (e) => e.code === 'PURPOSE_NOT_SUPPORTED');
  assert.equal(transport.calls.length, 0);
});

test('marketing: consent required, then still unsupported (promotion/ZNS template not implemented)', async () => {
  const { a, c, transport } = mk([]);
  a.ingestWebhook(userMsg(c));
  await assert.rejects(send(a, { purpose: 'marketing' }), (e) => e.code === 'CONSENT_REQUIRED');
  await assert.rejects(a.tools['inbox.message_send']({ ...ctx, consent: true }, { requestId: 'req-0003', conversationId: 'U100', text: 'KM 50%', purpose: 'marketing' }), (e) => e.code === 'PURPOSE_NOT_SUPPORTED');
  assert.equal(transport.calls.length, 0);
});

test('opt-out and unfollow block sends', async () => {
  const { a, c, transport } = mk([], { extra: { isOptedOut: (t, u) => u === 'U100' } });
  a.ingestWebhook(userMsg(c));
  await assert.rejects(send(a), (e) => e.code === 'CONSENT_DENIED');
  const m = mk([]); m.a.ingestWebhook(userMsg(m.c));
  m.a.ingestWebhook(signed(m.c, { event_name: 'unfollow', follower: { id: 'U100' }, sender: { id: 'U100' } }));
  await assert.rejects(send(m.a), (e) => e.code === 'RECIPIENT_UNAVAILABLE');
  assert.equal(transport.calls.length + m.transport.calls.length, 0);
});

test('idempotent replay does not call the API twice', async () => {
  const { a, c, transport } = mk(['zalo.cs.send.ok']);
  a.ingestWebhook(userMsg(c));
  const o1 = await send(a); const o2 = await send(a);
  assert.equal(o2.idempotentReplay, true); assert.equal(o2.outboundId, o1.outboundId); assert.equal(transport.calls.length, 1);
});

test('token refresh before send when access token expired; refresh token rotates', async () => {
  const c = clock(); const { a, transport } = mk(['zalo.token.refresh', 'zalo.cs.send.ok'], { clock: c, tokens: { accessToken: 'FIXTURE_ACCESS_1', refreshToken: 'FIXTURE_REFRESH_1', expiresAt: c.now() - 1 } });
  a.ingestWebhook(userMsg(c));
  await send(a);
  const [r, s] = transport.calls;
  assert.equal(r.url, 'https://oauth.zaloapp.com/v4/oa/access_token'); assert.equal(r.body.grant_type, 'refresh_token'); assert.equal(r.body.app_id, 'APP_FIXTURE');
  assert.equal(r.headers.secret_key, '[REDACTED]'); assert.equal(r.body.refresh_token, '[REDACTED]');
  assert.equal(a.tokenManager.state.refreshToken, 'FIXTURE_REFRESH_2'); assert.equal(a.tokenManager.refreshCount, 1);
  assert.equal(s.matched, 'zalo.cs.send.ok');
});

test('error -216 triggers exactly one refresh + one retry', async () => {
  const c = clock(); const { a, transport } = mk(['zalo.cs.send.token_invalid', 'zalo.token.refresh', 'zalo.cs.send.ok'], { clock: c });
  a.ingestWebhook(userMsg(c));
  assert.equal((await send(a)).status, 'sent');
  assert.deepEqual(transport.calls.map((x) => x.matched), ['zalo.cs.send.token_invalid', 'zalo.token.refresh', 'zalo.cs.send.ok']);
});

test('429 with Retry-After is retried after the advertised wait', async () => {
  const c = clock(); const { a, sleep } = mk(['zalo.cs.send.429', 'zalo.cs.send.ok'], { clock: c });
  a.ingestWebhook(userMsg(c));
  await send(a);
  assert.deepEqual(sleep.waits, [2000]); assert.equal(a.retryLog[0].code, 'RATE_LIMITED');
});

test('error taxonomy: -223 maps to QUOTA_EXCEEDED, no blind retry', async () => {
  const c = clock(); const { a, transport } = mk(['zalo.cs.send.quota'], { clock: c });
  a.ingestWebhook(userMsg(c));
  await assert.rejects(send(a), (e) => e.code === 'QUOTA_EXCEEDED' && e.details.providerCode === -223);
  assert.equal(transport.calls.length, 1);
});

test('webhook: bad signature, wrong secret, replayed timestamp, duplicate event', async () => {
  const { a, c } = mk([]);
  const good = userMsg(c);
  assert.equal(a.ingestWebhook(good).accepted, true);
  assert.equal(a.ingestWebhook(good).duplicate, true);
  assert.throws(() => a.ingestWebhook({ ...good, rawBody: good.rawBody.replace('hi', 'yo') }), (e) => e.code === 'WEBHOOK_SIGNATURE_INVALID');
  assert.throws(() => a.ingestWebhook(signed(c, { event_name: 'user_send_text', sender: { id: 'U9' }, message: { msg_id: 'x' } }, { key: 'wrong' })), (e) => e.code === 'WEBHOOK_SIGNATURE_INVALID');
  assert.throws(() => a.ingestWebhook(userMsg(c, 3600e3, 'old')), (e) => e.code === 'WEBHOOK_REPLAY');
  assert.throws(() => a.ingestWebhook({ headers: {}, rawBody: good.rawBody }), (e) => e.code === 'WEBHOOK_SIGNATURE_INVALID');
});

test('conversation_get and message_list map provider shapes', async () => {
  const c = clock(); const { a, transport } = mk(['zalo.profile.ok', 'zalo.conversation.ok'], { clock: c });
  a.ingestWebhook(userMsg(c));
  const conv = await a.tools['inbox.conversation_get'](ctx, { conversationId: 'U100' });
  assert.equal(conv.channel, 'zalo-oa'); assert.equal(conv.csWindowOpen, true); assert.equal(conv.messageCount, 1);
  const list = await a.tools['inbox.message_list'](ctx, { conversationId: 'U100' });
  assert.deepEqual(list.messages.map((m) => m.direction), ['inbound', 'outbound']);
  assert.ok(transport.calls.every((x) => x.method === 'GET'));
});

test('no secrets/tokens in transport call log or audit events', async () => {
  const c = clock(); const { a, transport } = mk(['zalo.token.refresh', 'zalo.cs.send.ok'], { clock: c, tokens: { accessToken: 'FIXTURE_ACCESS_1', refreshToken: 'FIXTURE_REFRESH_1', expiresAt: c.now() - 1 } });
  a.ingestWebhook(userMsg(c)); await send(a);
  assert.deepEqual(noSecrets({ calls: transport.calls, audit: a.audit.events }, SECRETS), []);
});

test('unrecorded request throws (recorded transport never silently succeeds)', async () => {
  const { a, c } = mk([]); a.ingestWebhook(userMsg(c));
  await assert.rejects(send(a), /NO_RECORDING/);
});
