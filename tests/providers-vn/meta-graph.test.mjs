import test from 'node:test';
import assert from 'node:assert/strict';
import { createMetaGraphAdapter, STANDARD_WINDOW_MS, HUMAN_AGENT_WINDOW_MS } from '../../connectors/providers/meta-graph/adapter.mjs';
import { recorded, clock, sleeper, ctx, noSecrets, hmacHex } from './_helpers.mjs';

const config = { pageId: 'PAGE1', pageToken: 'PAGE_TOKEN_FIXTURE', appSecret: 'APP_SECRET_FIXTURE', verifyToken: 'VERIFY_FIXTURE' };
const SECRETS = ['PAGE_TOKEN_FIXTURE', 'APP_SECRET_FIXTURE', 'VERIFY_FIXTURE'];
const mk = (ids, extra = {}) => { const c = clock(); const transport = recorded('meta-graph', ids); const sleep = sleeper(); return { c, transport, sleep, a: createMetaGraphAdapter({ transport, clock: c, config, sleep, ...extra }) }; };
const hook = (c, mid = 'mid.1', sender = 'PSID1', config2 = config) => {
  const rawBody = JSON.stringify({ object: 'page', entry: [{ id: 'PAGE1', messaging: [{ sender: { id: sender }, timestamp: c.now(), message: { mid, text: 'hi' } }] }] });
  return { rawBody, headers: { 'X-Hub-Signature-256': 'sha256=' + hmacHex(config2.appSecret, rawBody) } };
};
const send = (a, o = {}, cx = ctx) => a.tools['inbox.message_send'](cx, { requestId: 'req-0001', conversationId: 'PSID1', text: 'Chao ban', purpose: 'service', ...o });

test('live mode rejected', () => assert.throws(() => createMetaGraphAdapter({ transport: recorded('meta-graph'), clock: clock(), config, mode: 'live' }), (e) => e.code === 'LIVE_WRITES_LOCKED'));

test('Messenger send inside 24h: RESPONSE body, versioned path, bearer redacted', async () => {
  const { a, c, transport } = mk(['meta.send.ok']); a.ingestWebhook(hook(c)); c.advance(STANDARD_WINDOW_MS - 1);
  const out = await send(a);
  assert.equal(out.outboundId, 'm_fixture_1');
  const call = transport.calls[0];
  assert.equal(call.url, 'https://graph.facebook.com/v27.0/PAGE1/messages');
  assert.deepEqual(call.body, { recipient: { id: 'PSID1' }, messaging_type: 'RESPONSE', message: { text: 'Chao ban' } });
  assert.equal(call.headers.authorization, '[REDACTED]');
});

test('outside 24h: denied (no network); unknown window fails closed', async () => {
  const { a, c, transport } = mk([]); await assert.rejects(send(a), (e) => e.code === 'POLICY_WINDOW_UNKNOWN');
  a.ingestWebhook(hook(c)); c.advance(STANDARD_WINDOW_MS + 1);
  await assert.rejects(send(a, { requestId: 'req-0002' }), (e) => e.code === 'POLICY_WINDOW_CLOSED');
  assert.equal(transport.calls.length, 0);
});

test('HUMAN_AGENT tag only for human-run service replies between 24h and 7d', async () => {
  const { a, c, transport } = mk(['meta.send.humanagent']); a.ingestWebhook(hook(c)); c.advance(3 * 86400e3);
  await assert.rejects(send(a), (e) => e.code === 'POLICY_WINDOW_CLOSED');                       // no human flag
  await assert.rejects(send(a, { requestId: 'req-0004', purpose: 'followup' }, { ...ctx, humanAgent: true }), (e) => e.code === 'POLICY_WINDOW_CLOSED'); // not service
  assert.equal(transport.calls.length, 0);
  const out = await send(a, { requestId: 'req-0005' }, { ...ctx, humanAgent: true });
  assert.equal(out.status, 'sent'); assert.equal(transport.calls[0].body.tag, 'HUMAN_AGENT'); assert.equal(transport.calls[0].body.messaging_type, 'MESSAGE_TAG');
  c.advance(5 * 86400e3);
  await assert.rejects(send(a, { requestId: 'req-0006' }, { ...ctx, humanAgent: true }), (e) => e.code === 'POLICY_WINDOW_CLOSED');
  assert.ok(HUMAN_AGENT_WINDOW_MS === 7 * 86400e3);
});

test('marketing and opted-out recipients are denied with no network call', async () => {
  const { a, c, transport } = mk([], { isOptedOut: (t, u, p) => p === 'followup' }); a.ingestWebhook(hook(c));
  await assert.rejects(send(a, { purpose: 'marketing' }), (e) => e.code === 'PURPOSE_NOT_SUPPORTED');
  await assert.rejects(send(a, { requestId: 'req-0002', purpose: 'followup' }), (e) => e.code === 'CONSENT_DENIED');
  assert.equal(transport.calls.length, 0);
});

test('error mapping: 190 AUTH_EXPIRED, 551 RECIPIENT_UNAVAILABLE', async () => {
  for (const [id, code] of [['meta.send.err190', 'AUTH_EXPIRED'], ['meta.send.err551', 'RECIPIENT_UNAVAILABLE']]) {
    const { a, c } = mk([id]); a.ingestWebhook(hook(c));
    await assert.rejects(send(a), (e) => e.code === code, id);
  }
});

test('rate limit code 613 is retried honouring Retry-After (writes retry on rate-limit only)', async () => {
  const { a, c, sleep } = mk(['meta.send.err613', 'meta.send.ok']); a.ingestWebhook(hook(c));
  assert.equal((await send(a)).status, 'sent'); assert.deepEqual(sleep.waits, [3000]);
});

test('social.draft_create posts published=false, never schedules, never publishes', async () => {
  const { a, transport } = mk(['meta.draft.ok']);
  const out = await a.tools['social.draft_create'](ctx, { requestId: 'req-0009', channel: 'facebook-page-sim', caption: 'Khuyen mai cuoi tuan' });
  assert.deepEqual(out, { draftId: 'PAGE1_5001', status: 'draft' });
  assert.equal(transport.calls[0].body.published, false); assert.equal('scheduled_publish_time' in transport.calls[0].body, false);
  assert.throws(() => a.tools['social.post_publish'](ctx, { postId: 'PAGE1_5001' }), (e) => e.code === 'NOT_IMPLEMENTED');
  await assert.rejects(a.tools['social.draft_create'](ctx, { requestId: 'req-0010', channel: 'zalo-oa-sim', caption: 'x' }), (e) => e.code === 'INVALID_REQUEST');
});

test('post_status, metrics, conversation_get, message_list map shapes', async () => {
  const { a, c } = mk(['meta.post.status', 'meta.insights', 'meta.conversations', 'meta.conversations', 'meta.messages']);
  assert.equal((await a.tools['social.post_status'](ctx, { postId: 'PAGE1_5001' })).status, 'draft');
  assert.equal((await a.tools['social.metrics_get'](ctx, { postId: 'PAGE1_5001' })).impressions, 1234);
  assert.equal((await a.tools['inbox.conversation_get'](ctx, { conversationId: 'PSID1' })).messageCount, 2);
  const l = await a.tools['inbox.message_list'](ctx, { conversationId: 'PSID1' });
  assert.deepEqual(l.messages.map((m) => m.direction), ['inbound', 'outbound']); void c;
});

test('webhook: signature (sha256= HMAC), tamper, wrong secret, dedup by mid, subscription handshake', () => {
  const { a, c } = mk([]); const h = hook(c);
  assert.deepEqual(a.ingestWebhook(h), { accepted: 1, duplicates: 0 });
  assert.deepEqual(a.ingestWebhook(h), { accepted: 0, duplicates: 1 });
  assert.throws(() => a.ingestWebhook({ ...h, rawBody: h.rawBody + ' ' }), (e) => e.code === 'WEBHOOK_SIGNATURE_INVALID');
  assert.throws(() => a.ingestWebhook(hook(c, 'mid.2', 'PSID1', { appSecret: 'other' })), (e) => e.code === 'WEBHOOK_SIGNATURE_INVALID');
  assert.equal(a.verifySubscription({ 'hub.mode': 'subscribe', 'hub.verify_token': 'VERIFY_FIXTURE', 'hub.challenge': '1158' }), '1158');
  assert.throws(() => a.verifySubscription({ 'hub.mode': 'subscribe', 'hub.verify_token': 'nope', 'hub.challenge': '1' }), (e) => e.code === 'WEBHOOK_SIGNATURE_INVALID');
});

test('no secrets in call log or audit', async () => {
  const { a, c, transport } = mk(['meta.send.ok']); a.ingestWebhook(hook(c)); await send(a);
  assert.deepEqual(noSecrets({ calls: transport.calls, audit: a.audit.events }, SECRETS), []);
});
