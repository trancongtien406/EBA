# misa (AccountingPort, read-only) — DRAFT SHELL, evidence E1

**Honest status: the MISA developer portal (https://developer.misa.vn/) is JS-rendered and returned no API content; web search found only AMIS help pages.** No MISA endpoint path in this adapter is from documentation. `adapter.mjs` therefore takes `baseUrl`, `tokenPath`, `invoicesPath`, `vouchersPath` from config and refuses to run (`NOT_IMPLEMENTED`) without them. `fixtures/recorded.json` is a placeholder-shape fixture on `misa.example.invalid`, NOT a recording of MISA.

## Verified in docs vs inferred
Verified: nothing about endpoints. Seen in search (AMIS help, not the developer portal): AMIS Kế toán has "Kết nối ứng dụng" -> API connection setting (must be enabled in the product by an admin); other AMIS modules use a client-id + HMAC-SHA256 `x-token` scheme (HR/timesheet docs).
Inferred/recalled only: `app_id` + `access_code` + `org_company_code` token request; token expiry; read endpoints for invoices/vouchers.

## Partner requirement
Treat as partner-gated: register at developer.misa.vn, obtain app credentials/approval for the specific product (AMIS Kế toán / MISA eShop / MeInvoice are different APIs), customer must enable API connection. E-invoice (MeInvoice) legal duties are out of EBA's scope.

## Proposed tools
`accounting.invoice_list`, `accounting.voucher_list` (implemented as `proposed`, read-only), `accounting.voucher_post` (locked stub).
