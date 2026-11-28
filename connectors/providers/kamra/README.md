# kamra — PmsPort adapter (recorded fixtures, E2)

Source: Kamra-PMS/kamra-pms @ `91e468a18cedf44c10b1e3467720f28cffd7f798` (Apache-2.0), read-only. No Kamra code was run.

## Tool mapping
| EBA tool | Kamra endpoint (`/api/method/kamra.api.*`) |
|---|---|
| pms.availability_search | `availability_calendar` (+ `property_locale` for currency) |
| pms.quote_get | `get_quote` |
| pms.reservation_create | `create_booking` (native `idempotency_key`) |
| pms.reservation_get | `reservation_detail` |
| pms.change_preview / change_apply | `amend_stay_preview` / `amend_stay` (confirm_price=1 when total changes) |
| pms.cancel_preview / cancel_apply | `cancellation_preview` / `cancel_reservation` |
| pms.metrics_daily | `owner_briefing` (partial, `complete:false`) |

Reads: `GET` with query; writes: `POST` JSON; auth header `Authorization: token <key>:<secret>`; envelope `{"message": ...}`.

## Verified in source vs inferred
**Verified in source:** endpoint names and parameters; `get_quote` response keys (`amount_before_tax`, `tax_amount`, `amount_after_tax`, `currency`, `nights`, `cancellation{free_now,free_until,fee_basis,fee_label}`); `create_booking` idempotency (`idempotency_key`, `idempotent_replay`, key reuse for another stay refused; per-property inventory lock); response `{reservation,room,guest,amount_after_tax,status}`; `cancellation_preview` keys (`estimated_fee`, `fee_basis`, `inside_window`); `cancel_reservation` (only `Confirmed` can be cancelled; returns `cancellation_number`, `fee`); `amend_stay_preview/amend_stay` keys (`current_amount,new_amount,difference`); `reservation_detail` keys; `owner_briefing` keys; webhook HMAC scheme + headers (`webhooks.py`, `integrations.md`); `property_locale.currency` (localization/generic.py); HTTP 403 `Outside this service account's scope`.
**Inferred / unverified:** HTTP status codes for Frappe validation errors (417 assumed → VALIDATION), error body shapes; GET vs POST acceptance for reads; `reservation_detail.money` shape (`total/paid/due` from `_stay_balances` docstring); whether `availability_calendar.rate` is tax-inclusive; behaviour with hosted Kamra; sandbox availability; rate limits for authenticated calls.

## Emulated by the adapter (Kamra has no equivalent)
- `quoteId`, `expiresAt` (default 900 s), `availabilityToken`, `policyVersion`: local quote store; **not a provider hold**. At create time the adapter re-quotes and refuses with `PRICE_CHANGED` if the total moved. Inventory is only guaranteed by Kamra's own lock at `create_booking`.
- `previewId` for change/cancel (+ snapshot/fee re-check on apply → `STALE_PREVIEW`).
- Idempotency for cancel/change: ledger + reconcile by re-reading `reservation_detail`.
- `refundMinor` = advance_paid − fee (Kamra credit-note rule); no refund is executed.

## Vietnam warning
Kamra pricing/tax comes from per-property localization packs (rich India GST pack; generic flat-tax pack otherwise; **no Vietnam pack in source**). `quote_get` is refused (`POLICY_DENIED PRICING_NOT_VALID_FOR_VIETNAM`) for `country: VN` tenants or `VND` quotes. Never use this adapter for Vietnamese prices/taxes/e-invoices.

## Limits
`newRoomType` changes (Kamra `move_reservation`) not mapped; `amend_stay_preview` does not check availability (overlap guard runs on apply → warning `AVAILABILITY_NOT_CHECKED...`); metrics are room revenue of the previous day only; lookup by `requestId` works only for requests this adapter instance saw.
