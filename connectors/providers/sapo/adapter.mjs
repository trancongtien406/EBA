// sapo adapter (CommercePort). Auth: Private App basic auth OR OAuth permanent token via X-Sapo-Access-Token. Reads only; refunds LOCKED.
import { createCommerceAdapter } from '../_vn/commerce.mjs';
function assertHostLabel(store) {
  if (typeof store !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(store)) throw new Error('sapo: invalid store slug (expected [a-z0-9-], max 63 chars)');
}
export const PROVIDER = 'sapo';
export const LIMIT_MAX = 250; // verified (support.sapo.vn via community reference doc)
export function createSapoAdapter({ transport, clock, config, mode, sleep, audit }) {
  const { store, accessToken, apiKey, apiSecret, webhookSecret } = config;
  // SSRF/credential-leak guard (security scan R-01): the store slug becomes a hostname label — accept DNS-label characters only.
  assertHostLabel(store);
  const authHeaders = () => (accessToken ? { 'X-Sapo-Access-Token': accessToken }
    : { authorization: 'Basic ' + Buffer.from(`${apiKey}:${apiSecret}`).toString('base64') }); // header form instead of user:pass@host URL (keeps secrets out of URLs/logs)
  return createCommerceAdapter({
    provider: PROVIDER, transport, clock, mode, sleep, audit, base: `https://${store}.mysapo.net/admin/`, authHeaders,
    ordersPath: 'orders.json', productsPath: 'products.json', customersPath: 'customers.json', limitMax: LIMIT_MAX,
    webhook: { header: 'X-Sapo-Hmac-Sha256' }, // header name INFERRED (docs describe HMAC-SHA256+Base64 for OAuth redirects only)
    webhookSecret, rateHeader: 'X-Sapo-Api-Call-Limit', // INFERRED
  });
}
