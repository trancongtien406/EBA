# sapo (CommercePort) — recorded mode, draft, evidence E2

Adapter `adapter.mjs` (factory `_vn/commerce.mjs`); fixtures `fixtures/recorded.json`; tests `tests/providers-vn/commerce-accounting.test.mjs`.

`supportedTools` lists only `crm.contact_upsert` as a **placeholder** (it is locked/NOT_IMPLEMENTED) because the validator requires existing catalog tools and no `commerce.*` tool exists. Real functionality is exposed as **proposed tools**: `commerce.order_list`, `commerce.order_get`, `commerce.product_list`, `commerce.inventory_read` (variants' `inventory_quantity`), `commerce.customer_list`; `commerce.refund_create` exists only as a locked stub.

## Verified in docs vs inferred
Verified via the MIT community reference `.sources/nguyennguyenit__Sapo-MCP/docs/sapo-api-reference.md` (a summary of https://support.sapo.vn/gioi-thieu-api dated 2026-04-30; official page itself not re-fetched here): base `https://{store}.mysapo.net/admin/`, OAuth (authorize -> `POST /admin/oauth/access_token`, permanent token, header `X-Sapo-Access-Token`), private apps Basic auth (key/secret), scopes `read_orders/read_products/read_customers/...`, orders/products/customers list paths, `limit` max 250 + `page`/`since_id`, webhook topics (`orders/create`, `orders/paid`, `refunds/create`, ...), OAuth redirect HMAC (sorted params, HMAC-SHA256, Base64).
Inferred: webhook signature header `X-Sapo-Hmac-Sha256`; rate-limit values/headers; 429 behaviour; inventory outside variant fields; response error body shape.

## Needs a human
Sapo store admin creates a Private App (read-only permissions) or a Partner app (developers.sapo.vn) + OAuth install; no partner approval needed for private apps. Adapter sends private-app credentials in a Basic **header**, not in the URL.

## Community MCP audit (`nguyennguyenit/Sapo-MCP`, MIT)
Has a destructive-operation guard (opt-in categories via `SAPO_ALLOW_OPS`) — good design; supports order/product writes and deletes when enabled. Only the API reference was used.
