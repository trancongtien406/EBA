# haravan (CommercePort) — recorded mode, draft, evidence E2

Adapter `adapter.mjs` (factory `_vn/commerce.mjs`); fixtures `fixtures/recorded.json`; tests `tests/providers-vn/commerce-accounting.test.mjs`. `supportedTools: [crm.contact_upsert]` is a locked placeholder (see sapo README); real reads are proposed `commerce.*` tools, refunds locked.

## Verified in docs vs inferred
Verified (docs.haravan.com/docs/omni-apis/orders, 2026-11-28): `GET https://apis.haravan.com/com/orders.json`, `/orders/count.json`, `/orders/{id}.json`, `POST /orders/{id}/cancel.json`; scopes `com.read_orders` / `com.write_orders`; `limit` <= 50 (default 50), `page`, `since_id`, date filters, `financial_status`, `fulfillment_status`, `status`; response keys `orders`/`order`/`count`; private apps use `Authorization: Bearer {API key}`; "all APIs are rate limited" (numbers not read); resources list shows inventory-adjustment and collects pages.
Inferred: products/customers paths under `/com/`, inventory fields, other scope names, OAuth endpoints/token lifetime (authentication pages did not expose them), webhook header `X-Haravan-Hmac-Sha256` and verify-token handshake, `X-Haravan-Api-Call-Limit`, refunds API (not listed in fetched content).

## Needs a human
Haravan Partner dashboard app (public) or private app credentials per shop; shop owner consent for scopes; webhook registration (connect/private webhook pages unread).
