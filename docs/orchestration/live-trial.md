# Paperclip live trial (E3, local sandbox)

Date 2026-11-28. Owner-authorized, one-off exception to the "never run third-party code" rule, limited to `.sandbox/paperclip/`. Evidence grade: **E3** (actually installed, started and called) for everything marked "observed"; claims about code paths I only read stay E2. Nothing was committed.

## 1. Setup (what was run)

| Item | Value |
|---|---|
| Source | `git clone --depth 1 https://github.com/paperclipai/paperclip.git` into `.sandbox/paperclip/src`; HEAD `9c1fd24642b7a3315070a123dd5f5a2696995d24` (same SHA as `.sources/PINS.txt`); license file `LICENSE` = MIT, "Copyright (c) 2025 Paperclip AI" (E3 read; comparison.md only had E1) |
| Runtime | Node v24.18.0, pnpm 9.15.4 (corepack, cache redirected into the sandbox), macOS arm64 |
| Install | `pnpm install --frozen-lockfile --ignore-scripts` (35 s). No registry other than npm; no credentials |
| Lifecycle scripts enabled | Only one, by hand: `@embedded-postgres/darwin-arm64` `scripts/hydrate-symlinks.js` (recreates dylib symlinks; without it `initdb` died with "init script exited with code null"). Not run: root `postinstall` (`link-plugin-dev-sdk.mjs`, local symlinks) and `server`/`paperclip-runner` `postinstall` (`install-copilot-assets.mjs`, local, no-op until built). Also run by hand: `node scripts/ensure-plugin-build-deps.mjs` (local `tsc` of `@paperclipai/shared` and `plugin-sdk`; server crashed with ERR_MODULE_NOT_FOUND without it) |
| Start | `node scripts/paperclip-sandbox.mjs start` = `tsx src/index.ts` in `server/` with a scrubbed env: `HOME`/`XDG_*`/`TMPDIR`/`PAPERCLIP_HOME` inside the sandbox, `PORT=3199 HOST=127.0.0.1 PAPERCLIP_BIND=loopback PAPERCLIP_DEPLOYMENT_MODE=local_trusted`, `PAPERCLIP_TELEMETRY_DISABLED=1 DO_NOT_TRACK=1 PAPERCLIP_TELEMETRY_ENDPOINT=http://127.0.0.1:9/dead`, no `DATABASE_URL`, no API keys (parent env not inherited) |
| Startup | First run: embedded PostgreSQL created, 509 migrations applied (~80 s). Later starts ~22 s. UI not built ("UI dist not found; running in API-only mode"): **the web UI was not tested** |
| Listeners (lsof) | `127.0.0.1:3199` (node) and `127.0.0.1:54329` + `[::1]:54329` (embedded postgres). Nothing on `*`. After `stop`: none |
| Outbound | `lsof -a -p <server pid> -i`: no established connections from the server process (the only external socket on the host belonged to an unrelated node process on :3000). Telemetry was disabled before first start, so default-on sending was **not** exercised |
| Real home | `~/.paperclip` was never created |

Suspicious / notable things found before running (README, package.json, scripts, code):
1. Telemetry **on by default**; hard-coded endpoints `https://telemetry.paperclip.ing/ingest` and an AWS execute-api URL in `packages/shared/src/telemetry/client.ts`; off via `PAPERCLIP_TELEMETRY_DISABLED=1`, `DO_NOT_TRACK=1`, `CI=true` or config (`packages/shared/src/telemetry/config.ts`). README quickstart is `npx paperclipai@latest onboard --yes` (remote code each run); I did not use it.
2. Opt-in Sentry/OTel via env (`SENTRY_DSN_*`, `OTEL_EXPORTER_OTLP_ENDPOINT`); not set.
3. No `curl | sh`, no remote-code download in the install path I used. `package.json` has a very large script surface (release, smoke, cloud runners); none executed.
4. Plugin loader scans `os.homedir()/.paperclip/plugins` (so the HOME override keeps it inside the sandbox) and `node_modules`; `/api/plugins` returned `[]`.
5. Server logs `local agent jwt secret missing or invalid; running without injected PAPERCLIP_API_KEY` (we never ran `onboard`), so spawned agents had no API key.

## 2. Auth mode and what is reachable without login (observed)

`GET /api/health` -> `{"status":"ok","version":"0.3.1","commit":"9c1fd24642b7...","deploymentMode":"local_trusted","deploymentExposure":"private","authReady":true,...}`. `GET /api/auth/get-session` -> implicit session `userId:"local-board"`, `email:"local@paperclip.local"` with no cookie or token.

Without any credential: `GET /api/companies`, `POST /api/companies` (201), `POST .../agents`, `POST .../issues`, `PATCH .../budgets`, `POST .../cost-events`, `DELETE /api/companies/{id}` (200; `features.companyDeletionEnabled:true`), `GET /api/openapi.json` (948 paths, 1.8 MB, **the machine-readable contract**). Request with `Host: evil.example` -> **403** (private-hostname guard works). Request with `Origin: http://evil.example` and a JSON POST -> **201** (no Origin check; a real browser would still need CORS preflight for JSON, which I did not test). `GET /api/agents` -> 404 (agents are company-scoped: `/api/companies/{id}/agents`, `/api/agents/{id}`).

Shape actually used (all observed): `POST /api/companies {name,description,budgetMonthlyCents}`; `POST /api/companies/{id}/agents {name,role(enum: ceo,cto,cmo,cfo,security,engineer,designer,pm,qa,devops,researcher,general),title,capabilities,reportsTo(agent uuid),adapterType,adapterConfig}`; new agents start `status:paused, lifecycleState:preparing` and become `idle/ready` within ~3 s; `POST /api/companies/{id}/issues {title,description,assigneeAgentId,priority}` -> `identifier` like `EBA-1`, status `todo` (assigned) or `backlog`; `GET /api/issues/{id}`; `GET /api/companies/{id}/heartbeat-runs`; `GET /api/companies/{id}/activity`; `GET /api/companies/{id}/budgets/overview`; `POST /api/companies/{id}/budgets/policies`; `POST /api/companies/{id}/cost-events`; `POST /api/agents/{id}/wakeup` (409 on a paused company).

## 3. Claim table (docs/orchestration/comparison.md)

| Claim | Result | Evidence |
|---|---|---|
| Default `local_trusted`: loopback, no login | **Confirmed** (with caveat: I set the mode explicitly; default itself is from code/doc `PAPERCLIP_DEPLOYMENT_MODE` = `local_trusted`, `server/src/config.ts`; a no-env start was attempted and blocked by the harness) | health + get-session above; every mutation works unauthenticated |
| Budgets in cents with hard stop that stops work | **Confirmed** (cents; USD only by convention) | Company cap 100: cost event 60 -> `active`; second 60 (spent 120) -> company `paused`, `pauseReason:"budget"`, agents `paused`; `wakeup` -> 409; new issue still accepted (201) but no run started |
| Unpriced-usage policy default "block" | **Confirmed, with a sharp edge** | Company cap 50 + a `process` agent: the successful echo run produced a cost event `reason:"unknown_billing"`; overview shows `status:"hard_stop"`, `amountObserved:0`, incident + pending approval; later runs `cancelled: "Company cannot start work because recorded usage has no reliable price."` So any adapter that cannot report a price (our `process`/EBA adapters) trips the hard stop even at $0 observed |
| Adapter list incl. `hermes_local`/`hermes_gateway`/`openclaw_gateway`/`process`/`http` | **Confirmed** | `GET /api/adapters`: acpx_local, claude_local, codex_local, cursor, cursor_cloud, gemini_local, grok_local, hermes_gateway, hermes_local, http, kimi_local, openclaw_gateway, opencode_local, paperclip_runner, pi_local, process (16; `opencode`, `pi` are `_local`) |
| `process` adapter runs shell, injects Paperclip env | **Confirmed** (fixed echo script only) | Assigning an issue woke the agent (`invocationSource:"assignment"`); run `status:succeeded exitCode:0` |
| Assignment wakes agent; heartbeat is first class | **Confirmed**; per-agent timer default **off** | agent `runtimeConfig.heartbeat.enabled:false` by default; instance heartbeat scheduler "enabled (30000ms)" in startup banner; wake came from assignment. Timer-triggered runs and the 9-step protocol were not exercised |
| Activity log of mutations | **Confirmed** (existence/shape) | `GET /api/companies/{id}/activity` returned `issue.updated` rows with actor, entity, details. Tamper evidence not tested (still none documented) |
| Telemetry on by default | **Confirmed from code (E2)**, not exercised | default endpoints in `client.ts`; with kill switches no outbound socket observed (E3) |
| Plugin discovery from `~/.paperclip/plugins` | **Confirmed from code**; none loaded | `DEFAULT_LOCAL_PLUGIN_DIR` uses `os.homedir()`; `/api/plugins` = `[]`; `/api/plugins/examples` lists repo-local examples |
| Port 3100, single process, embedded Postgres | **Partly confirmed** | single node process + embedded postgres child confirmed; default port 3100 only from `config.ts`/docs (I used 3199); Rust not needed in API-only mode |
| MIT license | **Confirmed** | `LICENSE` file read |
| Company-scoped tenant isolation | **Untestable here** | `local_trusted` board user can access every company; cross-company agent-token checks need `onboard`/API keys (not created) |
| Adapter contract `execute(ctx)->result-at-end` | **Untestable here** | needs reading/implementing an adapter; only the stock `process` adapter ran |
| Approval semantics (payload-bound etc.) | **Untestable here** | only a budget-incident approval was observed pending |
| Model adapters (claude_local etc.) | **Not run** | would need provider CLIs/credentials (forbidden) |

## 4. EBA wiring (observed working)

- `packages/orchestration/adapters/paperclip-live.mjs`: loopback-only HTTP client (refuses non-loopback host, https, credentials in URL; `redirect:'manual'`; timeout). `createCompanyFromOrg(org)` creates the company plus one Paperclip agent per EBA OrgChart node, parents first, with `reportsTo` mapped to Paperclip agent ids; `createTask` + `taskStatus` map Paperclip statuses back to EBA task states (lossy).
- `tests/orchestration-live/paperclip.live.test.mjs`: skips unless `EBA_PAPERCLIP_URL` is set. Result against the sandbox: **3 pass, 0 fail** (loopback guard; org -> 8 agents + task, `reception.reportsTo == supervisor`, run `succeeded` exit 0 via the fixed echo script, status read back; cents hard-stop). Without the env var: 1 pass, 2 skipped. `npm test`: 614 tests, 609 pass, 0 fail, 5 skipped.
- `scripts/paperclip-sandbox.mjs start|stop|status|smoke`: starts in its own process group with the scrubbed env, stops only the recorded pid (group) and the sandbox's own postgres pidfile. Verified: start -> smoke -> stop leaves no listeners and no `sandbox/paperclip` processes.
- Not done: wrapping the EBA `RuntimeAdapter` as a Paperclip external adapter or `http` webhook target (no model, no EBA gateway call from inside a Paperclip run). Today only coordination metadata crosses the boundary.

## 5. Recommendation (local single owner)

1. Paperclip works as a **local coordination/budget dashboard** in `local_trusted` on loopback with telemetry off: install is clean with `--ignore-scripts` plus two benign local steps, one process plus embedded postgres, no outbound traffic observed.
2. Keep EBA-native orchestration as the system of record. Use Paperclip only as an optional mirror/UI. Do not let Paperclip adapters (`process`, `claude_local`, ...) be the path for business side effects; they bypass the policy gateway.
3. If budgets in Paperclip are wanted, EBA adapters must report priced usage (`costCents`, `costStatus:"reported"`) or set `unpricedUsagePolicy:"allow"` explicitly, otherwise the first run hard-stops the company.
4. Run it only through `scripts/paperclip-sandbox.mjs` (or equivalent scrubbed env). Never use `npx paperclipai@latest onboard` on the owner's real home.

## 6. Residual risks

- No auth on loopback: any local process or user can read/mutate everything (confirmed). Host header is guarded (403) but Origin is not.
- Telemetry default-on; a second endpoint is an AWS execute-api URL. Disable before first start every time (env in the script).
- Large, fast-moving codebase (509 migrations, 948 API paths, 5.6 GB sandbox after install and build). Pin the SHA; re-review on upgrade.
- Unpriced-usage hard stop (section 3) can pause a company unexpectedly; recovery needs a board approval or policy change.
- Not tested: web UI, authenticated mode, plugin loading, real agent adapters, tenant isolation, long-running timer heartbeats, upgrade/migration path.
- The `.sandbox/` tree (clone, node_modules, pnpm store, embedded DB, logs) is gitignored but untrusted; delete with `rm -rf .sandbox/paperclip` when done. The throwaway companies were deleted via the API.
