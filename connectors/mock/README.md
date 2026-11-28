# Mock connectors (V0.1) — SIMULATED

Mô phỏng hoàn toàn trong bộ nhớ: không mạng, không API thật, không dữ liệu thật. Không có ý nghĩa là hành vi thật của Kamra, Apaleo, Zalo, Meta hay bất kỳ nhà cung cấp nào. Mọi manifest ở `../manifests/*.yaml` có `transport: mock`, `status: mock`, `live_writes_locked: true`.

| File | Port | What it simulates |
|---|---|---|
| `mock-pms.mjs` | PmsPort | 3 room types, 10 inventory slots/tenant, quote with expiry + `availabilityToken` + `policyVersion`, atomic create (mutex), idempotent by `tenant+requestId`, change/cancel preview + apply with fee, retained records (folio-less) |
| `mock-inbox.mjs` | InboxPort | channels `zalo-sim`, `web-chat-sim`; webhook inbox with dedup by tenant+provider+eventId; `message_send` records an outbound (never delivered) and calls the opt-out hook; handoff assignment |
| `mock-crm.mjs` | CrmPort | idempotent contact upsert, leads, consent state (`true`/`false`/`null`=unknown) |
| `mock-social.mjs` | SocialPort | draft / publish / status / metrics; `revokeCredential(tenant)` test hook |
| `mock-knowledge.mjs` | KnowledgePort | tenant-scoped keyword search |
| `index.mjs` | — | `createMockHub({fixtures, clock, seed, atomic})` and `hub.invoke(toolId, ctx, input)` routing |
| `common.mjs` | — | `FakeClock`, seeded `mulberry32`, `Scheduler` (deterministic interleaving), canonical JSON + sha256, `ConnectorError`, `Mutex` |

## Determinism
No `Date.now()`, no `Math.random()`. Time = `FakeClock`; interleaving = seeded PRNG; ids are counters.

## Fault-injection switches (tests only)
- `pms.injectFault(tool, 'timeout_after_write' | 'timeout_before_write' | 'unavailable', times)`
- `pms.setRate(tenant, roomType, minor)` / `pms.setPolicyVersion(v)` — price / policy change between quote and create
- `social.revokeCredential(tenant)` — revoked OAuth
- `createMockHub({ atomic: false })` — NEGATIVE CONTROL, deliberately racy PMS (proves the race fixture can detect overbooking)

## Money
Integer minor units + ISO currency. VND has exponent 0 (minor unit = dong). Tax is computed by the PMS (`taxRateBp`), never by an LLM or a Skill.

## Not simulated (known gaps)
Real provider auth/webhook signatures, pagination, rate limits, real timezones (a fixed 14:00 +07 check-in is used), folio/payment, group bookings, waitlist, multi-property. Do not read mock behaviour as provider behaviour.
