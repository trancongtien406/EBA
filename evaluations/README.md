# Evaluations (V0.1)

Bộ 20 case `cases/T01.yaml … T20.yaml` (schema `schemas/eval-case.schema.json`; tiêu đề và `critical` đúng sheet **Tests**: T01–T13 critical, T14–T20 không). Mỗi case có `implemented_by` trỏ tới file `node:test` trong `tests/hospitality/`. Tất cả chạy trên fixture mô phỏng và mock connector, xác định (fake clock, PRNG có seed, không mạng).

## What exists now
Deterministic **state** assertions on the tools/policy boundary (final PMS/CRM/inbox/audit state, outbound side effects, duplicate side effects). Run: `npm test`.

## What does NOT exist: A/B/C experiment (not executed, no results)
Design from master doc ch.13 / M10, to run in V0.5+ with a real model runtime:

| Arm | Agent gets | Question |
|---|---|---|
| A baseline | instructions only (role prompt), no Skill, no tools | how often does it hallucinate prices/availability? |
| B skill | A + the hospitality Skill text (SKILL.md), still no tools | what do procedures alone add? |
| C skill + tools | B + mock tools behind the gateway | what do tools + policy add? |

Same model, same fixtures (`tests/fixtures/hospitality`), same seeds, same `EvalCase` list; per run record `model, runtime, skillDigest, toolDigest, seed, traceRef, passed, failedAssertions, usage, latency, stateDiff`. Report per arm: success rate, cost per success, handoff rate, hallucinated fields, policy violations, p50/p95 latency. Critical assertions stay deterministic (state diff); model grading is only for tone/clarity, never for price or payment correctness.

**There are no measured results for EBA today. Do not quote numbers.** The harness proves that the tools and policies hold when an agent follows the Skills; it says nothing about model quality (the `ReceptionSim` is rule-based, not a model).

## CI gate (proposed, ch.13/M10)
- Critical cases (T01–T13): **100%** pass.
- No cross-tenant access, no duplicate side effect, every write has an audit entry.
- Non-critical cases: >= 90% (target, not measured).
- No regression that increases critical errors; publish a pack only when `approved`.
- `npm run verify` = `registry:check` + `validate` + `npm test`.
