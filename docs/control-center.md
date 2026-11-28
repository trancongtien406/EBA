# Control Center (V0.7, master doc ch.14 and M11) — optional, local, private

Package `packages/control-center/`: a dependency-free `node:http` server plus a vanilla HTML/CSS/JS UI. No Next.js, no build step, no CDN or external request. It is a **read-mostly view over the workspace state files**; the only state changes it makes (approve, reject, kill switch, agent pause) go through the policy gateway, which audits them.

## Run

```
eba control-center [--workspace <dir>] [--port <n>]     # default: --dir or cwd, random free port
EBA_CC_TOKEN=<16+ chars> eba control-center             # choose your own token instead of a random one
node packages/control-center/seed-demo.mjs <dir>        # SIMULATED demo state (refuses a state dir that is not a previous demo)
```

It binds `127.0.0.1` only and prints the URL and a random per-start bearer token once. Open the URL and paste the token on the sign-in screen (kept in `sessionStorage`; never put in a URL; **Đăng xuất** removes it). Ctrl+C stops it.

UI: Vietnamese-first labels (technical ids kept), times as relative + absolute in Asia/Ho_Chi_Minh (GMT+7), money as integer VND (`1.500.000 ₫`). Pure UI logic is in `web/state.mjs` (ES module, also imported by node tests); `web/app.js` renders it with `textContent` only. Deep links: `/approvals?id=<id>`, `/runs/<id>`, `/runs?c=<correlationId>`. See `docs/release/UX-REVIEW.md`.

## Data sources (`<workspace>/.eba/state/`)

| file | writer | used for |
|---|---|---|
| `audit.jsonl`, `approvals.jsonl`, `invocations.jsonl`, `controls.jsonl`, `budget.jsonl`, `incidents.jsonl` | policy gateway `FileStore` | audit explorer + chain verification, approval inbox, tool results digest, kill switches, cost |
| `runs.jsonl` | runtime | runs list/detail; one JSON object per line, **latest line per `runId` wins** (`{runId, tenantId, workflowId, definitionVersion, state, currentStep, steps[], correlationId, updatedAt, cost, usage}`) |
| `events.jsonl` | runtime | step timeline; the reader needs only `{runId, ts, type, stepId?, correlationId?, data?}` (the exact event shape was not specified; unknown extra fields are shown only as a truncated JSON string) |
| `eval-results.json` | `eba eval ... --json` output saved by you | evaluation dashboard (`{results:[{id,critical,passed}]}`); absent => "not run" |
| `SIMULATION` | `seed-demo.mjs` | turns on the SIMULATION banner |
| `registry/*.json`, `connectors/providers/*/connector.yaml` (repo) | generated / authored | agents, skills, connectors |
| `<workspace>/.eba/control-center.json` | you | optional extra users (below) |

Corrupt lines in `runs.jsonl` are skipped, not fatal. Audit corruption is detected by `Verify hash chain`.

## Screens (`/overview /runs /runs/:id /approvals /agents /skills /connectors /audit /killswitch /evals`)

* **Overview**: pending approvals, runs by state, invocations, blocked actions (audit DENY by reason), run cost ledger (sum of `cost.minor` per currency) and gateway budget spent. A value is `null` and rendered **"no data"** when its source file does not exist; zero means a real zero. Revenue, leads, bookings, conversion and response time have no source in V0.7 and are listed as *not tracked*, never invented. Seeded data shows a SIMULATION banner.
* **Workflow runs**: filter by state/correlationId; detail shows step timeline (status, attempt, error, times), retries, tool result **digest** per step (matched on `idempotencyKey` to gateway invocations, never the raw result), events, `correlationId`/`traceId` (`trace-<correlationId>`) and a merged **trace** (runs + events + audit entries sharing the correlation id, i.e. lead/campaign to booking tool action). `usage.estimated` is shown as ESTIMATED.
* **Approval inbox**: payload (redacted), the approved action hash, payload digest, evidence from the audit log, and a field diff against the previous approval of the same tool. Approve shows a plain-language summary (amounts in VND) and needs a second confirm click; Reject requires a reason (3+ chars, also enforced server-side as 400 `REASON_REQUIRED`). The card updates in place (status chip, result message, nav/Overview counts) and failures (401, 403, 409 HASH_MISMATCH/expired, network) show an inline message with a recovery button. Approve/Reject send `expectedActionHash` (what you saw); the server returns 409 `HASH_MISMATCH` if the approval changed since. The decision itself is `gateway.approve/reject`, so the gateway enforces `approval.grant`, role per risk level, tenant, single decision, expiry and **no self-approval**, and writes the audit entry.
* **Agents**: state (active / paused by kill switch), skill bindings with registry status and risk, tool allowlist, audited action count; budget is shown per tenant because that is what the gateway enforces. Pause/resume = agent kill switch.
* **Skills registry**: version, status, risk, provenance kind/evidence/license/commit, eval suite ids (paginated).
* **Connectors**: mode, evidence grade, `live_writes_locked`, scopes, auth type, checklist with done/partial/unknown tally, suspended-connector incidents. **No live health probe** (no network); `healthCheck` text is documentation only.
* **Audit explorer**: filter by actor, resource/tool, decision, tenant, event, correlationId; cursor pagination; chain verification.
* **Kill switch**: per tenant / agent / tool, requires typing `scope:id`; switching ON needs `operator`, OFF needs `approver`; every change is a gateway audit entry.
* **Evaluations**: last `eval-results.json`; critical gate must be 100%; marked simulated when it comes from simulated fixtures.

SSE: `GET /api/stream` (auth header; the UI uses `fetch` streaming) polls `runs.jsonl` and emits `event: run` for new/changed runs, filtered by the user's tenant.

## Security model

* **Network**: refuses to bind anything but `127.0.0.1`/`::1`/`localhost`; also rejects non-loopback peers, and any `Host` header other than `127.0.0.1|localhost|[::1]:<port>` (DNS rebinding).
* **Auth**: `Authorization: Bearer`. Only sha256 of tokens is held; comparison is constant time. Static shell pages carry no data and need no token.
* **CSRF**: no cookies are used, so ambient credentials cannot be replayed; in addition POST needs the token header, `Content-Type: application/json` exactly, and `Origin`/`Sec-Fetch-Site` (when sent) must be same-origin. Body limit 64 KiB.
* **RBAC (server-side)**: `viewer` read; `operator` + kill switch ON / pause; `approver` + approve/reject, kill switch OFF / resume. Users: the bootstrap token (`local-admin`, approver, all tenants) and optional `.eba/control-center.json`: `{"bootstrap":true,"users":[{"actorId","role","tenantId":"*|<tenant>","tokenSha256":"<64 hex>","gatewayRole":"manager"}]}`. Plain tokens in that file are refused. Tenant-scoped users see only their tenant and may only switch their own tenant (agent/tool switches are global).
* **Approver identity**: the server mints gateway principals (`approval.grant`, `gatewayRole`) per (actor, tenant) in memory; they never reach the client.
* **Output**: every response is redacted on read (secret-looking keys, token/e-mail/long-digit patterns), JSON escapes `< > & U+2028/9`, headers `CSP default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'`, `nosniff`, `no-store`, `X-Frame-Options: DENY`. The UI builds DOM with `textContent` only (a test forbids HTML-insertion APIs).

## Not covered (be honest)

* Local single-user tool, **not** a hosted multi-user service: no TLS, no login rate limiting, no session expiry, no IdP/SSO; token holders are trusted per their role.
* The kill switch and approvals are stored by the gateway; a **running runtime process keeps its own in-memory gateway** and will not see a switch set here until it reloads the store. The Control Center re-opens its own gateway when the files change, but two processes writing one `FileStore` directory is the gateway's documented single-writer limitation (no file lock).
* Redaction is pattern based (same limits as the gateway): free-text names/addresses are not detected.
* No revenue/lead/booking KPIs, no organization, knowledge/policy, or reconnect screens, no charts, no OTEL metrics, no per-agent budgets (budgets are per tenant). Connector health is not probed. Payload diff is against the previous approval of the same tool, not a re-computation of the gateway hash (the hash includes policy version and actor, which only the gateway can recompute).
* The `events.jsonl` shape and the Windows/Linux behaviour are unverified; Browser behaviour was checked by hand in one Chromium-based pane (desktop 1280, mobile 375); there is no automated browser test, only node tests for `state.mjs`, HTTP and static checks.
