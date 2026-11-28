# booking-com — STUB (status draft, evidence E0)

Requirements note only; `adapter.mjs` throws NOT_IMPLEMENTED. Booking.com connectivity is **partner-gated** (Connectivity Partner program: onboarding, certification, API credentials per property); there is no self-serve public API for an arbitrary PMS user. Master doc 9.1: do not claim support for bookings/refunds before verification, and do not use scraping/browser automation to bypass API policy.

Human steps: apply as connectivity partner (or use an already-certified channel manager), accept the partner agreement, obtain sandbox/test property, then research the actual API (availability/rates, reservations, messaging). Nothing was researched or fetched here. `supportedTools: [pms.availability_search]` is a placeholder to satisfy schema/catalog validation.

## Verified in docs vs inferred
Verified: nothing. Everything above about the partner program is general knowledge, inferred and unconfirmed against official pages.
