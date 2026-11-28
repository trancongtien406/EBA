# Policy Gateway (V0.3, master doc ch.17 M03)

Package: `packages/policy-gateway/` (ESM, Node >= 20, only dependency `yaml`, no network, no DB server). Every tool call passes through one function, `gateway.invoke(request)`. The V0.1 test harness (`tests/harness/gateway.mjs`) is now a thin wrapper over this package.
Design inspired by (not copied from): ECC `enterprise-agent-ops` baseline controls, ToolHive permission profiles / RunConfig, and promptfoo assertion style for deterministic checks. EBA business rules are its own; an MCP sandbox does not replace booking/CRM permission checks.

## Quick start

```js
import { createGateway, ConnectorRegistry, FileStore, loadYamlDir, loadManifestsDir } from './packages/policy-gateway/index.mjs';
const connectors = new ConnectorRegistry().registerProvider('mock-pms', myAdapter).setDefault(mockHubAdapter);
const gw = createGateway({
  manifests: loadManifestsDir('connectors/manifests'), policies: loadYamlDir('policies'),
  connectors, store: new FileStore({ dir: '.eba/gateway' }), budgets: { 'tenant-a': 1000 }, costs: { 'social.draft_create': 30 },
});
const token = gw.issueToken({ tenantId: 'tenant-a', actorId: 'agent-reception', role: 'reception', scopes: ['availability.read'] });
const r = await gw.invoke({ token, toolId: 'pms.availability_search', input: { arrivalDate: '2026-12-10', departureDate: '2026-12-11' } });
```

## API

| call | purpose |
|---|---|
| `createGateway(opts)` | `manifests` (Map is read live), `policies`, `connectors` (required), `clock`, `store`, `authenticator`, `consent`, `ownership`, `costs`, `budgets`, `factProviders`, `verifiers`, `reconcilers`, `approverRoles`, `approvalExpiry`, `rateLimit` (`'manifest'`/`'off'`), `strictFacts`, `strictAudit`, `enforceTimeout`, `validateOutput` (`off`/`audit`/`enforce`), `persistResults`, `tokenFactory`. Throws if `default-deny` is missing (fail closed) |
| `invoke({token, toolId, input, approvalId?, dryRun?, validUntil?, claimedTenant?, origin?, correlationId?})` | the pipeline (POST /v1/tool-invocations). `origin: 'untrusted_content'` is always denied |
| `listPending(tokenOrFilter)` | pending, unexpired approvals with redacted payloads (token: that approver's tenant only; `{tenantId}`: trusted admin view) |
| `approve(id, approverToken)` / `reject(id, approverToken, reason)` | decide an approval; RBAC and separation of duties below |
| `getApproval`, `expireStale`, `getInvocation(tenant, tool, key)`, `listInvocations` | inspection |
| `setKillSwitch(scope,id)` / `clearKillSwitch` / `pauseAgent` / `resumeAgent` | scope = `tenant`, `agent`, `tool`; persisted |
| `setDryRun(scope,id)` / `clearDryRun` | forced dry-run for writes |
| `pinVersion(tool, version)` / `setCanary(tool,{percent,tenants})` / `clearCanary` | manifest version pin; canary by tenant list or deterministic sha256 bucket |
| `resumeConnector(tenant, provider)`, `incidents()` | revoked-credential suspension handling |
| `enqueue(req)` / `drain()` | queued calls; all controls are re-evaluated at drain time. Memory only (tokens are never persisted) |
| `audit` | `entries()`, `forTenant()`, `verifyChain({expectedHead})`, `head()`, `length`, `serialize()` |
| `issueToken`, `revokeToken`, `consent.recordOptOut/recordConsent({by:'guest'})`, `coverage()`, `budgetSpent()` | helpers |

Exports: `ConnectorRegistry` (`registerTool`, `registerProvider`, `setDefault`, `fromHub`; adapters implement `invoke(toolId, ctx, input)` and throw `ConnectorError(code)`), `MemoryStore`, `FileStore`, `TokenAuthenticator`, `PolicySet`, expression parser, `redact`.

## Pipeline and decision table

Order of evaluation (first failing stage returns; every response, allow or deny, is audited):

| # | stage | outcome | reasonCode |
|---|---|---|---|
| 1 | authenticate token (hash lookup; tenant and actor come only from the token) | DENY | `CREDENTIAL_REVOKED` (detail `unknown_credential`, `token_revoked`, `token_expired`) |
| 2 | kill switch tenant / agent / tool | DENY | `KILL_SWITCH_ACTIVE` |
| 3 | manifest exists, actor allowlist, live-write lock, suspended connector, version pin, canary | DENY | `TOOL_NOT_ALLOWED`, `LIVE_WRITES_LOCKED`, `CREDENTIAL_REVOKED` (`connector_suspended`) |
| 4 | claimed tenant or any `tenant`/`tenant_id` key in payload differs from token; `origin: untrusted_content` | DENY | `TENANT_MISMATCH`, `UNTRUSTED_INSTRUCTION` |
| 5 | input schema (manifest `schema.input`, subset validator, `additionalProperties:false` is the norm) | DENY | `SCHEMA_INVALID` |
| 6 | scopes from the token only | DENY | `SCOPE_MISSING` |
| 7 | resource ownership (if `ownership` resolver configured) | DENY | `OWNERSHIP_UNVERIFIED` |
| 8 | rules from `policies/*.yaml` (see `policies/conditions.md`): DENY rules (opt-out, consent), REQUIRE_APPROVAL rules, risk level (R4 forbidden) | DENY / continue | rule reasonCode, `RISK_R4_FORBIDDEN` |
| 9 | idempotency lookup (unique tenant+tool+key): replay, conflict | ALLOW replay / DENY | `IDEMPOTENT_REPLAY`, `IDEMPOTENCY_CONFLICT` |
| 10 | dry-run (request flag or control) on write tools | DRY_RUN_ONLY | `DRY_RUN` |
| 11 | approval: none presented and needed -> create/reuse pending | REQUIRE_APPROVAL (+`expiresAt`) | rule code (`PUBLISH_EXTERNAL`, `CANCEL_FINANCIAL_IMPACT`, `PRICE_DELTA_NONZERO`) or `APPROVAL_REQUIRED` |
| 11b | approval presented but invalid | DENY | `APPROVAL_INVALID` + detail |
| 12 | budget cap and manifest rate limit | DENY | `BUDGET_EXCEEDED` (detail `rate_limit` for rate) |
| 13 | RESERVE synchronously: consume approval, budget, idempotency record (before the first await) | | |
| 14 | execute via `ConnectorRegistry` (manifest `timeout_ms` enforced) | ALLOW | `POLICY_ALLOW`, `APPROVED_EXECUTION` (R3), `RECONCILED`, connector error code, `CONNECTOR_TIMEOUT` (outcome unknown), `CREDENTIAL_REVOKED` (provider suspended) |
| 15 | verify hook (+ optional output-schema check) | ALLOW with `ok:false` | `VERIFICATION_FAILED` |

Every response carries `decision` (`ALLOW`, `DENY`, `REQUIRE_APPROVAL`, `DRY_RUN_ONLY`), `reasonCode`, `policyVersion` (approval-rules version), `correlationId`; approval responses carry `expiresAt`.

APPROVAL_INVALID details: `not_found`, `tenant_mismatch`, `actor_mismatch`, `tool_mismatch`, `replay`, `rejected`, `not_approved`, `expired`, `policy_version_changed`, `payload_mismatch`.

## Approvals

* Hash: sha256 of canonical JSON of `{canonical_payload, tool_id, tenant_id, actor, policy_version, scope}`. Canonical JSON sorts keys, so key order does not matter; any value change does.
* Single use (state `consumed` at reserve time, persisted before execution), TTL from `approval.ttl_seconds_default` (900 s), optionally shortened by `validUntil` or an `approvalExpiry[tool](input)` resolver (stale quote). A changed quote changes the payload and therefore needs a new approval. A policy version change voids pending/approved approvals.
* Retrying a timed-out approved action with the identical payload is allowed (same approval, same invocation record); a different payload is `replay`.
* RBAC: approver needs scope `approval.grant` and a role listed in `approverRoles[riskLevel]` (default R2: owner, manager, admin, supervisor; R3: owner, manager, admin; `null` disables role checks). Same tenant only. The requesting actor can never approve (`self_approval`), even with a second token.

## Persistence

`MemoryStore` or `FileStore({dir, fsync:true})`: one JSONL file per collection (`audit`, `approvals`, `invocations`, `controls`, `budget`, `incidents`, `consent`), mode 0600. Each record is one O_APPEND write plus `fsync`; files are replayed on open. An unterminated last line (crash mid-write) is truncated and audited (`store.recovered_torn_write`); a corrupt complete line throws `StoreCorruptionError`. Invocations that were `in_progress` at crash become `unknown` and are reconciled by lookup before any retry (`recovery.marked_unknown`). The audit chain is verified on open and the gateway refuses to start on tamper (`AuditTamperError`, unless `strictAudit:false`).

## Threat model (what the tests cover)

| threat | control | test |
|---|---|---|
| cross-tenant access | tenant from token; payload/claimed tenant mismatch denied; approvals, idempotency, consent, budget are per tenant | `pipeline`, `properties` |
| replayed or forged approval | single use, hash binding, actor/tenant/tool binding, TTL, policy version | `approvals` |
| edited payload after approval | hash mismatch | `approvals`, `properties` |
| prompt injection | untrusted origin denied; scopes only from token; extra fields rejected by schema; injected text never changes risk | `pipeline` |
| revoked/expired credential, provider revocation | token states; provider suspended, no retry storm | `pipeline` |
| runaway spend/rate | budget cap, manifest rate limit | `pipeline`, `properties` |
| spam / opt-out | AR-006/AR-007 rules, `ConsentRegistry` (only the guest can opt in) | `pipeline` |
| unsafe automation | kill switch (incl. queued), dry-run, canary, pin | `pipeline` |
| lost response / crash | idempotency, UNKNOWN + reconcile, torn-write recovery | `idempotency`, `store` |
| log tampering / leakage | hash chain, fail-closed open, redaction of secrets and PII | `store`, `audit` |

## Not covered (be honest)

* Not a network service: no HTTP server, no authentication of the human approver beyond a token, no mTLS. The token vault, real IdP and credential injection are outside; adapters receive only `ctx` (no raw credentials).
* Single writer per store directory (no file lock); two processes on one directory can interleave records. No multi-node.
* Audit tail truncation is detectable only against an externally anchored `head()`; the hash chain is tamper-evident, not tamper-proof. It is not a legal-compliance archive.
* Reservations across files (approval, budget, invocation) are not one transaction: a crash between them fails closed (approval consumed, no invocation) and needs a new approval.
* Queued tasks are not persisted. Rate limiting is in-memory per process.
* PII redaction is pattern based (e-mail, long digit runs, known token shapes, secret-looking keys); free-text names and addresses are not detected. Idempotency results are stored raw in `invocations.jsonl` unless `persistResults:false`.
* Rule coverage: `PolicySet.coverage()` lists prose rules that are not enforced (e.g. CO-006 spam heuristics); AR-009 (`quote.*`) is skipped because no quote fact provider exists (the mock connector enforces quote expiry). Legal review (Law 91/2025/QH15) is still required.
* No provider has been exercised live; mock and recorded-fixture adapters only (evidence E2 at most).
