# Provider adapters (V0.3) — recorded-fixture only

Each `connectors/providers/<id>/` maps canonical EBA tools (`connectors/manifests/*.yaml`, ports in master doc M04) to a **real provider contract**.
`connector.yaml` follows `schemas/connector.schema.json` (ch. 9.1 checklist, honest `done/partial/n/a/unknown`), `adapter.mjs` is the translator,
`fixtures/*.json` are **hand-written** replay data labelled `source: <url>@<sha>` (never recorded from a live system).

| Provider | Port | Tools | Evidence | Notes |
|---|---|---|---|---|
| `kamra` | PmsPort | 9 pms.* | E2 (source read + recorded-style fixtures) | Quote/preview ids are **emulated** (Kamra has none); India-tax pack, refused for VN |
| `chatwoot` | InboxPort | 4 inbox.* | E2 (partial: sparse source + docs) | idempotency emulated; webhook HMAC per help-center docs |
| `twenty` | CrmPort | 3 crm.* | **E0 / draft** | CLAUDE.md has no API surface: everything inferred |
| `postiz` | SocialPort | draft_create, post_status, metrics_get | E2 (routes only) | AGPL: contract-only, publish stays locked/unimplemented |
| `calcom` | — | none | n/a | skipped, see `calcom/README.md` |

Nothing here is live-verified. Evidence tops out at **E2**; `mode: recorded`, `live_writes_locked: true`, no secrets.

## Shared layer (`_shared/`)
- `adapter-base.mjs` — `ProviderAdapter.invoke(toolId, ctx, input)`: ajv input/output validation against the tool manifest, tenant mapping, scope check (fails closed if `ctx.scopes` is absent), local per-minute limiter, bounded read retries, idempotency ledger for writes, safe logging.
- `transport.mjs` — `RecordedTransport` (fixtures, **fails closed** on unrecorded requests, has `inject()` for fault tests) and `HttpTransport` (real `fetch`; refuses unless `mode: sandbox|live` AND `process.env[credentialRef]` AND `EBA_ALLOW_NETWORK=1`; **every write is refused** while `live_writes_locked`).
- `errors.mjs` — taxonomy `TRANSIENT | RATE_LIMIT | AUTH_REVOKED | VALIDATION | POLICY_DENIED | UNKNOWN_OUTCOME | PERMANENT` and HTTP mapping (a 5xx/timeout on a *write* is `UNKNOWN_OUTCOME`, never a blind retry).
- `idempotency.mjs` — ledger keyed `tenant|tool|requestId`, same key + different payload = `IDEMPOTENCY_CONFLICT`, after `UNKNOWN_OUTCOME` the next call enters the handler with `reconcile: true` (inspect provider state before writing again).
- `money.mjs` (minor units + ISO currency), `pagination.mjs`, `signature.mjs` (timing-safe timestamped HMAC), `redact.mjs`.

## Conventions
- Adapter result = canonical output of the tool manifest **plus** `providerRef {provider, kind, id}`, optional `warnings[]`, `replayed: true` on ledger replays.
- Credentials are never passed to adapters: `HttpTransport` reads `process.env[credentialRef]` at request time and registers it for redaction.
- Webhooks: `adapter.verifyWebhook({secret, headers, rawBody, nowMs})`; providers with no known scheme fail closed (`no_signature_scheme_defined_by_provider`).
- Gateway integration (V0.3 gateway): pass `ctx = {tenantId, actorId, correlationId, scopes[]}` and per-tenant config via `tenants`.

## Known gaps / asks for other owners
- Canonical `inbox.message_list` has no `cursor` input; adapters paginate internally up to `limit` (documented). Consider adding optional `cursor` to the manifest.
- Canonical `pms.reservation_create` needs `guestContactRef` resolved to name/phone for Kamra: the caller supplies a `guestResolver`.
- `pms.metrics_daily` cannot be satisfied closed-day by Kamra `owner_briefing` (returns `complete: false`).

Tests: `tests/providers/*.test.mjs` (shared suite `_suite.mjs` runs for every provider).
