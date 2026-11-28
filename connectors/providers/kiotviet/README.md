# kiotviet (PosPort / PMS-lite) — recorded mode, draft, evidence E2

Adapter `adapter.mjs`; fixtures `fixtures/recorded.json` (`source: ...@2026-11-28`); tests `tests/providers-vn/kiotviet.test.mjs`.

## Served
Hotel API -> existing tools `pms.availability_search` (`GET /public/room-class?startDate&endDate`) and `pms.reservation_get` (`GET /public/order?code`). Writes (`POST /public/order`, product/customer writes) are locked. Retail API reads are **proposed tools**: `pos.product_list`, `pos.inventory_get` (`/productOnHands`), `pos.invoice_list`, `pos.customer_list`; extra proposals: `pos.order_list`, `pms.booking_list` (`/public/order/list`), `pos.webhook_register`.

## Verified in docs vs inferred
Verified (kiotviet.vn public-api page, 2026-11-28): token `POST https://id.kiotviet.vn/connect/token` form `scopes=PublicApi.Access, grant_type=client_credentials, client_id, client_secret` -> `access_token, expires_in (86400), token_type`; base `https://public.kiotapi.com`; headers `Retailer` + `Authorization: Bearer`; GET limit 5000/hour; `pageSize` (<=100), `currentItem`, `lastModifiedFrom`, `orderBy/orderDirection`; endpoints products, productOnHands, orders, customers, invoices (+filters), webhooks list/create/delete, webhook types (stock.update, invoice.update, ...), `X-Hub-Signature` HMAC-SHA256 over body with the registered `Secret`, 5s response deadline, 400/401/403/404/405 stops delivery, `Attempt` counter. Hotel (hotel doc page): base `https://api-integration-hotel.kiotviet.vn/public/`, header `PublicApiKey` (+ `Accept`), endpoints room-class, order (+list, qr-payment), customer, invoice, branches, pricebook; `pageIndex/pageSize`; webhook `ORDER_QR_PAID`.
Inferred (no response samples read): all response body field names (`data`, `total`, room-class availability/price fields, booking `status`/`total`); mapping of hotel fields to the canonical PMS shape; roomType code derivation; webhook signature encoding (hex vs base64, prefix) and whether the HMAC key is the base64-decoded secret (config `webhookSecretEncoding`); Hotel rate limit/versioning (not stated). The doc pages were truncated (~35–80% unread: invoice details, webhook sections for Hotel).

## Needs a human
KiotViet admin account of the retailer: Thiết lập cửa hàng -> Thiết lập kết nối API to get `client_id`/`client_secret` (Retail) and Quản lý -> Thiết lập -> Khách sạn -> Kết nối API for the Hotel security code. Partner scopes beyond `PublicApi.Access`/Hotel connect: none documented; confirm with KiotViet if marketplace-style access is needed.

## Community MCP audit (`thtna/kiotviet-mcp-server`, no license: hint only)
Risky behaviours: stores retailer credentials in a plain local JSON file; `kv_upload_invoice_to_vault` uploads invoice images to a GitHub repo (data egress, likely personal data); can create products/purchase orders (writes) via generic tool without approval gates. None reused.
