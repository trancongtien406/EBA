import test from 'node:test';
import assert from 'node:assert/strict';
import { createKiotVietAdapter } from '../../connectors/providers/kiotviet/adapter.mjs';
import { recorded, clock, sleeper, ctx, noSecrets, hmacHex } from './_helpers.mjs';

const config = { clientId: 'CID_FIXTURE', clientSecret: 'CSECRET_FIXTURE', retailer: 'shopdemo', hotelApiKey: 'HOTEL_KEY_FIXTURE', webhookSecret: 'WHSECRET_FIXTURE' };
const SECRETS = ['CSECRET_FIXTURE', 'HOTEL_KEY_FIXTURE', 'WHSECRET_FIXTURE', 'FIXTURE_KV_TOKEN_1', 'FIXTURE_KV_TOKEN_2'];
const mk = (ids, extra = {}) => { const c = clock(); const transport = recorded('kiotviet', ids); const sleep = sleeper(); return { c, transport, sleep, a: createKiotVietAdapter({ transport, clock: c, config, sleep, ...extra }) }; };

test('live mode rejected; write tools locked', () => {
  assert.throws(() => createKiotVietAdapter({ transport: recorded('kiotviet'), clock: clock(), config, mode: 'live' }), (e) => e.code === 'LIVE_WRITES_LOCKED');
  assert.throws(() => mk([]).a.tools['pms.reservation_create'](ctx, {}), (e) => e.code === 'NOT_IMPLEMENTED');
});

test('client-credentials token request shape + Retail headers + pagination params', async () => {
  const { a, transport } = mk(['kv.token', 'kv.products.p1']);
  const r = await a.proposed['pos.product_list'](ctx, {});
  assert.equal(r.products.length, 2);
  const [t, g] = transport.calls;
  assert.equal(t.url, 'https://id.kiotviet.vn/connect/token'); assert.equal(t.body.grant_type, 'client_credentials'); assert.equal(t.body.scopes, 'PublicApi.Access'); assert.equal(t.body.client_secret, '[REDACTED]');
  assert.equal(g.url, 'https://public.kiotapi.com/products?currentItem=0&includeInventory=true&pageSize=100');
  assert.equal(g.headers.Retailer, 'shopdemo'); assert.equal(g.headers.Authorization, '[REDACTED]');
});

test('token is cached until expires_in, then expired (re-request on next call)', async () => {
  const { a, c } = mk(['kv.token', 'kv.products.p1']);
  await a.proposed['pos.product_list'](ctx, {});
  assert.equal(a.tokenManager.refreshCount, 1); assert.equal(a.tokenManager.expired(), false);
  c.advance(86400e3 - 30e3); assert.equal(a.tokenManager.expired(), true); // within 60s skew
});

test('401 triggers one re-auth and one retry', async () => {
  const { a, transport } = mk(['kv.token', 'kv.invoices.401', 'kv.token2', 'kv.invoices.ok']);
  const r = await a.proposed['pos.invoice_list'](ctx, {});
  assert.equal(r.invoices[0].code, 'HD001'); assert.equal(a.tokenManager.refreshCount, 2);
  assert.deepEqual(transport.calls.map((x) => x.matched), ['kv.token', 'kv.invoices.401', 'kv.token2', 'kv.invoices.ok']);
});

test('429 Retry-After honoured on reads', async () => {
  const { a, sleep } = mk(['kv.token', 'kv.customers.429', 'kv.customers.ok']);
  assert.equal((await a.proposed['pos.customer_list'](ctx, {})).customers.length, 1); assert.deepEqual(sleep.waits, [4000]);
});

test('Hotel API: PublicApiKey header, room-class dates, mapped to pms.availability_search shape', async () => {
  const { a, transport } = mk(['kv.hotel.roomclass']);
  const out = await a.tools['pms.availability_search'](ctx, { arrivalDate: '2026-12-01', departureDate: '2026-12-03' });
  assert.equal(out.currency, 'VND'); assert.deepEqual(out.options[0], { roomType: 'DLX', name: 'Deluxe', availableUnits: 3, nightlyRateMinor: 900000 });
  assert.equal(transport.calls[0].headers.PublicApiKey, '[REDACTED]'); assert.equal(transport.calls[0].url.includes('startDate=2026-12-01'), true);
});

test('Hotel reservation_get maps booking to canonical status/total', async () => {
  const { a } = mk(['kv.hotel.order']);
  assert.deepEqual(await a.tools['pms.reservation_get'](ctx, { reservationId: 'BK0001' }), { reservationId: 'BK0001', status: 'confirmed', totalMinor: 1800000, currency: 'VND' });
  await assert.rejects(a.tools['pms.reservation_get'](ctx, {}), (e) => e.code === 'INVALID_REQUEST');
});

test('webhook X-Hub-Signature HMAC-SHA256 over raw body; mismatch -> invalid (401 per docs)', () => {
  const { a } = mk([]); const raw = JSON.stringify({ Id: 'x', Notifications: [{ Action: 'stock.update' }], Attempt: 1 });
  const good = { rawBody: raw, headers: { 'X-Hub-Signature': hmacHex('WHSECRET_FIXTURE', raw) } };
  assert.equal(a.verifyWebhook(good).Attempt, 1);
  assert.throws(() => a.verifyWebhook({ ...good, headers: { 'X-Hub-Signature': 'sha256=' + 'a'.repeat(64) } }), (e) => e.code === 'WEBHOOK_SIGNATURE_INVALID' && e.details.httpStatus === 401);
  assert.throws(() => a.verifyWebhook({ rawBody: raw + ' ', headers: good.headers }), (e) => e.code === 'WEBHOOK_SIGNATURE_INVALID');
  const b64 = createKiotVietAdapter({ transport: recorded('kiotviet'), clock: clock(), config: { ...config, webhookSecret: Buffer.from('s3cret-value').toString('base64'), webhookSecretEncoding: 'base64decoded' } });
  assert.ok(b64.verifyWebhook({ rawBody: raw, headers: { 'X-Hub-Signature': 'sha256=' + hmacHex(Buffer.from('s3cret-value'), raw) } }));
});

test('no secrets in logs', async () => {
  const { a, transport } = mk(['kv.token', 'kv.products.p1']); await a.proposed['pos.product_list'](ctx, {});
  assert.deepEqual(noSecrets({ calls: transport.calls, audit: a.audit.events }, SECRETS), []);
});
