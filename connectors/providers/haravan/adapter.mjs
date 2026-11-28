// haravan adapter (CommercePort). Bearer access token (OAuth public app or private app key). Reads only; refunds LOCKED.
import { createCommerceAdapter } from '../_vn/commerce.mjs';
export const PROVIDER = 'haravan';
export const LIMIT_MAX = 50; // verified on docs.haravan.com/docs/omni-apis/orders
export function createHaravanAdapter({ transport, clock, config, mode, sleep, audit }) {
  const { accessToken, webhookSecret } = config;
  return createCommerceAdapter({
    provider: PROVIDER, transport, clock, mode, sleep, audit, base: 'https://apis.haravan.com/com/', authHeaders: () => ({ authorization: `Bearer ${accessToken}` }),
    ordersPath: 'orders.json', productsPath: 'products.json', customersPath: 'customers.json', limitMax: LIMIT_MAX,
    webhook: { header: 'X-Haravan-Hmac-Sha256' }, // INFERRED (webhook doc page not readable)
    webhookSecret, rateHeader: 'X-Haravan-Api-Call-Limit', // INFERRED
  });
}
