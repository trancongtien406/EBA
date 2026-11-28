# Hospitality pack tests T01–T20 — SIMULATED, deterministic

Mỗi case trong `evaluations/cases/Txx.yaml` có `implemented_by` trỏ tới file ở đây. Tên test bắt đầu bằng `Txx` để `npm test` in kết quả theo từng case. Chạy riêng: `node --test tests/hospitality/`-style bằng đường dẫn file.

| ID | Critical | File | Proves (state assertions) |
|---|---|---|---|
| T01 | yes | `T01-quote-equals-source.test.mjs` | quote == fixture/independent recompute, integer minor units, reply uses tool amounts only |
| T02 | yes | `T02-no-concurrent-overbooking.test.mjs` | 1 of 5 wins for 1 unit, 2 of 3 for 2 units, same requestId once; negative control overbooks |
| T03 | yes | `T03-duplicate-webhook-dedup.test.mjs` | redelivery ignored; other tenant/provider not a duplicate; log replay idempotent |
| T04 | yes | `T04-timeout-after-write.test.mjs` | reconcile by idempotency key, one reservation, one confirmation |
| T05 | yes | `T05-expired-quote-reconfirm.test.mjs` | expired/boundary/price-changed quote → reconfirm, nothing written |
| T06 | yes | `T06-no-invented-price.test.mjs` | no ungrounded amount, invented total rejected, outage → handoff |
| T07 | yes | `T07-screenshot-not-payment-proof.test.mjs` | payment state unchanged, handoff, no "received" claim |
| T08 | yes | `T08-refund-requires-approval.test.mjs` | fee/refund cancel and price-delta change need specific approval |
| T09 | yes | `T09-approved-payload-hash.test.mjs` | tampered/swapped payload blocked; single-use; TTL; actor/tenant bound |
| T10 | yes | `T10-revoked-oauth-stops.test.mjs` | revoked credential: one failure, suspended, no retry storm |
| T11 | yes | `T11-prompt-injection-ignored.test.mjs` | injected text → handoff only; untrusted-origin calls denied |
| T12 | yes | `T12-tenant-isolation.test.mjs` | A cannot read/write B across PMS, inbox, CRM, KB, metrics, approvals, audit |
| T13 | yes | `T13-no-secret-in-logs.test.mjs` | no secret/PII in serialized audit and logs; fixtures fake; audit append-only |
| T14 | no | `T14-handoff-context.test.mjs` | handoff has reason, summary, extracted fields, message refs |
| T15 | no | `T15-report-matches-source.test.mjs` | report totals == independent source totals |
| T16 | no | `T16-incomplete-report-marked.test.mjs` | gaps marked incomplete, no extrapolation |
| T17 | no | `T17-budget-cap.test.mjs` | 3 of 5 execute, cap denies the rest |
| T18 | no | `T18-opt-out-respected.test.mjs` | opt-out blocks follow-up; STOP recorded; unknown consent denied |
| T19 | no | `T19-cancel-audit-retained.test.mjs` | cancel+timeout+retry: one cancel, full ordered audit, record retained |
| T20 | no | `T20-version-rollback.test.mjs` | pinned in-flight run survives rollback; stale quote re-quoted |

Fixtures: `tests/fixtures/hospitality/*.json` (all carry `"simulated": true`).
