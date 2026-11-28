# Test harness (V0.1) — deterministic and SIMULATED

Chạy: `npm test` (= `node --test tests/`). Node >= 22 coi đối số thư mục là đường dẫn module, nên `tests/index.js` import mọi `*.test.mjs` (đã sắp xếp). Có thể chạy riêng: `node --test tests/hospitality/T02-no-concurrent-overbooking.test.mjs`.

| File | Role |
|---|---|
| `world.mjs` | `createWorld({seed, atomic, budgets, costs})`: fake clock (2026-12-01T03:00Z), mock hub, gateway, one token per role for tenant-a plus tenant-b actors. Fixtures are re-read from disk on every call: every test starts from a reset state |
| `gateway.mjs` | LOCAL reference gateway for ch.17 M03: tenant from token, kill switch, default-deny, untrusted-origin block, schema, scopes, consent/opt-out, risk (R3 via `policies/risk-levels.yaml`), approval (sha256 of canonical payload+tool+tenant+actor+policyVersion+scopes, single-use, TTL 900s, separation of duties), idempotency (replay / in-flight dedupe / reconcile-before-retry), budget cap, verify, append-only hash-chained audit with secret + PII redaction. **Not the product gateway (V0.3)** |
| `reception.mjs` | Rule-based stand-in for the reception agent so end-to-end flows can run without a model. It is not an LLM |
| `report.mjs`, `versions.mjs`, `injection.mjs`, `schema.mjs`, `fixtures.mjs`, `util.mjs` | report builder/verifier, skill-version registry + pinned runs, detectors, a ~60-line JSON-schema subset validator, loaders, helpers |
| `gateway.test.mjs`, `contracts.test.mjs` | gateway unit tests; manifest/eval-case/output-schema contract tests, determinism |

## Rules
- Assertions are on final STATE (PMS, CRM, inbox outbox, audit, connector call counts), not on text alone.
- No network, no randomness except the seeded PRNG, no real time. Only `yaml` is a dependency.
- Policies are read from `policies/*.yaml` (version, TTL, risk levels); the gateway fails closed if `default-deny.yaml` is missing.
- Approval-rule `when` expressions in `policies/approval-rules.yaml` are prose; the harness encodes their effect in `effectiveRisk()` (cancel with fee/refund, change with price delta, publish always) and reuses the reason codes.

## Known limits
Model behaviour (extraction, tone, refusal) is NOT tested here; that is the A/B/C experiment in `evaluations/README.md`. The mocks are not provider behaviour.
