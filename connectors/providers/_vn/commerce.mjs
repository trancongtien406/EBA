// Shared factory for Shopify-style commerce REST APIs (Sapo, Haravan): orders/products/customers reads, refunds LOCKED.
import { ConnectorError, requestWithRetry, buildUrl, hmacBase64, safeEqual, assertNotLive, makeAudit, notImplemented } from './transport.mjs';

export function createCommerceAdapter({ provider, transport, clock, mode = 'recorded', sleep, audit = makeAudit(), base, authHeaders, ordersPath, productsPath, customersPath, limitMax, webhook, webhookSecret, rateHeader }) {
  assertNotLive(mode, provider);
  const retryLog = [];
  const mapper = { body: null };
  async function get(path, query = {}) {
    const res = await requestWithRetry(transport, 'GET', buildUrl(base, path, { ...query, limit: Math.min(query.limit ?? limitMax, limitMax) }), { headers: { ...authHeaders(), accept: 'application/json' } },
      { provider, mapper, sleep, mode: 'read', onRetry: (r) => retryLog.push(r) });
    return res;
  }
  async function listAll(path, key, query = {}, maxPages = 20) {
    const out = [];
    for (let page = 1; page <= maxPages; page++) {
      const r = await get(path, { ...query, page }); const rows = r.body?.[key] ?? []; out.push(...rows);
      if (rows.length < limitMax) break;
    }
    return out;
  }
  function verifyWebhook({ headers = {}, rawBody }) {
    const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    if (!safeEqual(h[webhook.header.toLowerCase()], hmacBase64(webhookSecret, rawBody))) throw new ConnectorError('WEBHOOK_SIGNATURE_INVALID', `${provider} webhook signature mismatch`);
    return JSON.parse(rawBody);
  }
  const tools = { 'crm.contact_upsert': notImplemented(provider, 'crm.contact_upsert (customers write)', 'is locked: placeholder so connector.yaml references an existing catalog tool') };
  const proposed = {
    async 'commerce.order_list'(ctx, q = {}) { return { orders: await listAll(ordersPath, 'orders', q) }; },
    async 'commerce.order_get'(ctx, { orderId }) { const r = await get(`${ordersPath.replace(/\.json$/, '')}/${encodeURIComponent(orderId)}.json`); return { order: r.body?.order }; },
    async 'commerce.product_list'(ctx, q = {}) { return { products: await listAll(productsPath, 'products', q) }; },
    async 'commerce.inventory_read'(ctx, q = {}) { const products = await listAll(productsPath, 'products', q); return { levels: products.flatMap((p) => (p.variants ?? []).map((v) => ({ productId: p.id, variantId: v.id, sku: v.sku, quantity: v.inventory_quantity }))) }; },
    async 'commerce.customer_list'(ctx, q = {}) { return { customers: await listAll(customersPath, 'customers', q) }; },
    'commerce.refund_create': notImplemented(provider, 'commerce.refund_create', 'is LOCKED (financial, R3)'),
  };
  return { providerId: provider, tools, proposed, verifyWebhook, audit, retryLog, rateHeader };
}
