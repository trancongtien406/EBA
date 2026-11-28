import test from 'node:test';
import assert from 'node:assert/strict';
import { createSapoAdapter } from '../../connectors/providers/sapo/adapter.mjs';
import { createHaravanAdapter } from '../../connectors/providers/haravan/adapter.mjs';
import { createMisaAdapter } from '../../connectors/providers/misa/adapter.mjs';
import { createBookingComAdapter } from '../../connectors/providers/booking-com/adapter.mjs';
import { recorded, clock, sleeper, ctx, noSecrets } from './_helpers.mjs';
import { hmacBase64 } from '../../connectors/providers/_vn/transport.mjs';

const sapoCfg = { store: 'demo', accessToken: 'FIXTURE_SAPO_TOKEN', webhookSecret: 'SAPO_WH_SECRET' };
const hrvCfg = { accessToken: 'FIXTURE_HRV_TOKEN', webhookSecret: 'HRV_WH_SECRET' };
const mkSapo = (ids, cfg = sapoCfg) => { const transport = recorded('sapo', ids); const sleep = sleeper(); return { transport, sleep, a: createSapoAdapter({ transport, clock: clock(), config: cfg, sleep }) }; };
const mkHrv = (ids) => { const transport = recorded('haravan', ids); const sleep = sleeper(); return { transport, sleep, a: createHaravanAdapter({ transport, clock: clock(), config: hrvCfg, sleep }) }; };

test('sapo: orders list request shape (store host, limit 250, token header) and refund locked', async () => {
  const { a, transport } = mkSapo(['sapo.orders.p1']);
  const r = await a.proposed['commerce.order_list'](ctx, { status: 'open' });
  assert.equal(r.orders[0].name, '#1001');
  assert.equal(transport.calls[0].url, 'https://demo.mysapo.net/admin/orders.json?limit=250&page=1&status=open');
  assert.equal(transport.calls[0].headers['X-Sapo-Access-Token'], '[REDACTED]');
  assert.throws(() => a.proposed['commerce.refund_create'](ctx, {}), (e) => e.code === 'NOT_IMPLEMENTED');
  assert.throws(() => a.tools['crm.contact_upsert'](ctx, {}), (e) => e.code === 'NOT_IMPLEMENTED');
});

test('sapo: private-app credentials go in a Basic header, never in the URL', async () => {
  const { a, transport } = mkSapo(['sapo.products.ok'], { store: 'demo', apiKey: 'KEY_FIXTURE', apiSecret: 'SECRET_FIXTURE' });
  await a.proposed['commerce.product_list'](ctx, {});
  assert.equal(transport.calls[0].url.includes('KEY_FIXTURE'), false); assert.equal(transport.calls[0].headers.authorization, '[REDACTED]');
});

test('sapo: 429 retry honours Retry-After; inventory read from variants', async () => {
  const { a, sleep } = mkSapo(['sapo.products.429', 'sapo.products.ok']);
  const inv = await a.proposed['commerce.inventory_read'](ctx, {});
  assert.deepEqual(sleep.waits, [1000]); assert.deepEqual(inv.levels, [{ productId: 7, variantId: 70, sku: 'AO-S', quantity: 12 }]);
});

test('haravan: orders under /com, limit clamped to 50, bearer header', async () => {
  const { a, transport } = mkHrv(['hrv.orders.p1']);
  const r = await a.proposed['commerce.order_list'](ctx, { financial_status: 'paid', limit: 500 });
  assert.equal(r.orders[0].id, 11);
  assert.equal(transport.calls[0].url, 'https://apis.haravan.com/com/orders.json?financial_status=paid&limit=50&page=1');
  assert.equal(transport.calls[0].headers.authorization, '[REDACTED]');
  assert.throws(() => a.proposed['commerce.refund_create'](ctx, {}), (e) => e.code === 'NOT_IMPLEMENTED');
});

test('haravan: 401 -> AUTH_EXPIRED, 403 -> FORBIDDEN_SCOPE', async () => {
  await assert.rejects(mkHrv(['hrv.orders.401']).a.proposed['commerce.order_list'](ctx, {}), (e) => e.code === 'AUTH_EXPIRED');
  await assert.rejects(mkHrv(['hrv.orders.403']).a.proposed['commerce.order_list'](ctx, {}), (e) => e.code === 'FORBIDDEN_SCOPE');
});

test('webhook HMAC (Base64 SHA-256) verifies and rejects tampering for sapo and haravan', () => {
  const raw = JSON.stringify({ id: 1, topic: 'orders/create' });
  for (const [a, header, secret] of [[mkSapo([]).a, 'X-Sapo-Hmac-Sha256', 'SAPO_WH_SECRET'], [mkHrv([]).a, 'X-Haravan-Hmac-Sha256', 'HRV_WH_SECRET']]) {
    assert.equal(a.verifyWebhook({ rawBody: raw, headers: { [header]: hmacBase64(secret, raw) } }).id, 1);
    assert.throws(() => a.verifyWebhook({ rawBody: raw + 'x', headers: { [header]: hmacBase64(secret, raw) } }), (e) => e.code === 'WEBHOOK_SIGNATURE_INVALID');
  }
});

test('commerce: live mode rejected', () => {
  assert.throws(() => createSapoAdapter({ transport: recorded('sapo'), clock: clock(), config: sapoCfg, mode: 'live' }), (e) => e.code === 'LIVE_WRITES_LOCKED');
  assert.throws(() => createHaravanAdapter({ transport: recorded('haravan'), clock: clock(), config: hrvCfg, mode: 'live' }), (e) => e.code === 'LIVE_WRITES_LOCKED');
});

test('commerce: no secrets in logs', async () => {
  const { a, transport } = mkSapo(['sapo.orders.p1']); await a.proposed['commerce.order_list'](ctx, { status: 'open' });
  assert.deepEqual(noSecrets({ calls: transport.calls, audit: a.audit.events }, ['FIXTURE_SAPO_TOKEN', 'SAPO_WH_SECRET']), []);
});

test('misa: refuses to run without configured (partner-supplied) endpoints; placeholder flow works with config; writes locked', async () => {
  const bare = createMisaAdapter({ transport: recorded('misa'), clock: clock(), config: {} });
  await assert.rejects(bare.proposed['accounting.invoice_list'](ctx, {}), (e) => e.code === 'NOT_IMPLEMENTED');
  const transport = recorded('misa', ['misa.token', 'misa.invoices']);
  const a = createMisaAdapter({ transport, clock: clock(), config: { baseUrl: 'https://misa.example.invalid', tokenPath: '/auth/token', invoicesPath: '/invoices', appId: 'APPID_FIXTURE', accessCode: 'ACCESS_CODE_FIXTURE', orgCompanyCode: 'ORG' } });
  assert.equal((await a.proposed['accounting.invoice_list'](ctx, { from: '2026-11-01' })).invoices[0].refNo, 'HD-001');
  assert.deepEqual(noSecrets(transport.calls, ['ACCESS_CODE_FIXTURE', 'FIXTURE_MISA_TOKEN']), []);
  assert.throws(() => a.proposed['accounting.voucher_post'](ctx, {}), (e) => e.code === 'NOT_IMPLEMENTED');
  assert.throws(() => createMisaAdapter({ transport, clock: clock(), mode: 'live' }), (e) => e.code === 'LIVE_WRITES_LOCKED');
});

test('booking-com stub implements nothing', () => {
  assert.throws(() => createBookingComAdapter().tools['pms.availability_search'](), (e) => e.code === 'NOT_IMPLEMENTED');
});
