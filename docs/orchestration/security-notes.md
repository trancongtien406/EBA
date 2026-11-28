# Security notes on the orchestration sources (read-only review, V0.6 / B06)

Scope: files read under `.sources/` as untrusted data; nothing executed or installed. Evidence E2 at most; "not found" means "not found in the files I read", not "absent". Instruction-like text inside the sources aimed at agents was ignored (none acted on).

SHAs: Paperclip `9c1fd24` (sparse: docs + `server/src/app.ts`), AgentTeams `92d2adc`, OpenClaw `89ed0f7`, Hermes `29bbd2d`.

## Paperclip (`P` = paperclipai/paperclip@9c1fd24)

| # | Observation | Severity for local single owner | Evidence |
|---|---|---|---|
| P1 | **Default mode `local_trusted`: no login, loopback only**; every local process/user reaches the board API (full control: pause, budgets, approvals). Switching to `authenticated` needs a board-claim URL flow. | Medium (any local malware / other local user / browser CSRF-ish; mitigated by loopback + private-hostname guard) | R `P:docs/deploy/deployment-modes.md`; guard mounted in `P:server/src/app.ts` ~L593-606 |
| P2 | **Telemetry on by default** (anonymous usage; opt-out `PAPERCLIP_TELEMETRY_DISABLED=1`, `DO_NOT_TRACK=1`, config). | Low-medium: violates "no data leaves" posture unless disabled | W github.com/paperclipai/paperclip README (E1); not in local files |
| P3 | `app.ts` mounts a PostHog proxy and request-context middleware only when env enables it ("Paperclip Cloud only"; "self-hosted servers never mount this"). | Info | R `P:server/src/app.ts` L560-592 |
| P4 | `process` adapter executes **arbitrary shell commands** configured per agent; `claude_local`/`codex_local` spawn CLIs with the host user's credentials; adapters inject `PAPERCLIP_API_KEY`. Agents therefore have their own side-effect path outside any EBA gateway. | High if used for business agents | R `P:docs/adapters/process.md`, `P:docs/adapters/overview.md` |
| P5 | Plugin system with `enableNpmDiscovery` / local-filesystem plugin loading (disabled only for "managed auto-install" mode): third-party code loaded into the server process. External adapters are npm packages. | High supply-chain surface | R `P:server/src/app.ts` ~L1060-1066; `P:docs/adapters/creating-an-adapter.md` |
| P6 | Docker docs run with `HOST=0.0.0.0`; AWS ECS guide opens 80/443 to 0.0.0.0/0; compose example uses a **dev Postgres credential `paperclip:paperclip`** (documented example, not a shipped secret) on localhost:5432. | Low (docs examples) but easy to copy into an exposed host | R `P:docs/deploy/docker.md` L35-36, `P:docs/deploy/database.md`, `P:docs/deploy/aws-ecs.md` L86-102 |
| P7 | Large API surface in one process: chat channels (email, voice webhooks), public MCP ingress, OAuth, cloud control assertions, OpenRouter trial inference proxy, connection/tool gateway tokens. Many unauthenticated-by-design provider webhooks "outside the board mutation guard" (signature-verified). | Medium: more code to audit than a single owner needs | R `P:server/src/app.ts` L660-720, 760, 1137-1161 |
| P8 | Budgets count only billed dollars; subscription usage is $0, so budgets do not bound subscription use or token volume; unpriced usage default `block`. | Design caveat (cost control) | R `P:docs/guides/board-operator/costs-and-budgets.md` |
| P9 | Agent API keys are hashed at rest; run JWTs short-lived and run-scoped; tool-gateway tokens revealed once to a person only. Good practice. | Positive | R `P:docs/api/authentication.md`, `P:docs/api/tool-gateway-tokens.md` |
| P10 | `TRUST_PROXY` default unset -> trust nothing. Positive. | Positive | R `P:server/src/app.ts` L556-559 |

Not reviewed (not in checkout): auth middleware, route handlers, DB schema, native Paperclip Runner (Rust), dependency tree.

## AgentTeams (`A` = agentscope-ai/AgentTeams@92d2adc)

| # | Observation | Severity | Evidence |
|---|---|---|---|
| A1 | **Official install = `bash <(curl -fsSL https://agentteams.cloud/install.sh)`** (and PowerShell `iwr ... | iex`): remote script executed on the host. The install script is not in the clone's tree beyond `install/*.sh` helpers. Contradicts EBA rule "never run third-party install scripts". | High (RCE by design if domain/CDN compromised) | R `A:README.md` (Install section) |
| A2 | Manager container may be given the **host container-runtime socket** (`/var/run/docker.sock`) to create worker containers; a `docker-proxy` container exists as an optional guard. Socket access = root-equivalent on host. | High | R `A:docs/usage/development.md` L360-390; README uninstall text (docker-proxy) |
| A3 | Many default-published ports: 18080 gateway, 18001 Higress console, 18088 Element, 13000 dashboard, 18888 manager console, controller API 8090. `AGENTTEAMS_LOCAL_ONLY=1` binds locally; `0` binds `0.0.0.0`. The docs table does not state which is the default for non-interactive quickstart; the quickstart text says "Bind for local access only". | Medium | R `A:docs/usage/deployment/local.md` L64-72, 111, 236-246; `A:docs/design/architecture.md` |
| A4 | README warns to keep controller API, Tuwunel, MinIO and Higress Console private unless separate auth/network policy is applied: these have admin surfaces. | Medium | R `A:README.md` (Kubernetes access section) |
| A5 | Admin password: generated if empty; min 8 chars if supplied; same admin credential may be shared across Matrix/Higress Console/Dashboard. No hard-coded production credentials found; passwords found by grep are in install test fixtures (`secret#with=equals`, `manager-secret`). | Low | R `A:docs/usage/deployment/local.md` L232-235; git grep over `install/` |
| A6 | Skills pulled on demand from a community registry (skills.sh "80,000+ skills"; default Nacos marketplace) into workers: supply-chain/prompt-injection surface (claimed safe because workers lack real credentials). | Medium-high | R `A:README.md` "Why AgentTeams"; `A:docs/usage/deployment/local.md` L271 |
| A7 | Telemetry: only opt-in OTel/Langfuse/CMS (Alibaba Cloud) tracing configured by env; no default phone-home found in the docs read. Default image registry is in China region (pull from `aliyuncs.com`). | Info | R `A:docs/design/worker-otel-langfuse.md`, `A:docs/usage/integrations/cms.md`, `A:README.md` |
| A8 | Matrix E2EE disabled by default (`AGENTTEAMS_MATRIX_E2EE=0`); messages (including approval cards with tool parameters) stored in the local homeserver unencrypted. | Low locally | R `A:docs/usage/deployment/local.md` L299 |
| A9 | Credential model is a plus: workers get consumer keys only; real LLM/GitHub keys live in the gateway; per-identity key-auth. Human tokens re-resolved against Human CR each request (5-min Matrix token cache). | Positive | R `A:README.md`, `A:docs/design/human-controller-auth.md` |

Not reviewed: controller Go code, Higress WASM plugins, helm templates in detail, images.

## OpenClaw / Hermes (runtimes)

- OpenClaw: example gateway config binds `loopback` with token/password auth available, but `auth.mode` can be `none` or `trusted-proxy` (`O:docs/gateway/config-gateway.md` L18-30, example). Heartbeats consume model tokens (also `A:docs/openclaw-worker-heartbeat.md`). `O:SECURITY.md` exists, not read. Fly/Docker files present (`fly.toml`, `docker-compose.yml`): public deployment is a supported path; keep local.
- Hermes: `AIAgent.max_iterations` defaults to `sys.maxsize` (`H:run_agent.py` L242): **no iteration cap unless set**; `terminal` tool + approval cards exist (`A:docs/design/runtime-approvals.md` shows `tool_name: terminal`). EBA must always pass `maxIterations`/`maxCost` and give no shell tool.

## Not found (in what was read)

Hard-coded production credentials; obfuscated code; explicit remote-code-fetch inside the server code paths I opened (other than the install `curl | bash`, Paperclip npm plugin discovery, AgentTeams skill marketplace pulls). Absence of evidence only.

## Controls to apply if any of these is ever trialled

Isolated user/VM, no secrets in env, loopback only, telemetry off, no Docker socket, no `process` adapter, no community skills/plugins, egress allowlist, EBA ToolBroker as sole tool source, pinned SHA, and an E3 test log before any claim.
