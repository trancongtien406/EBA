# Orchestration integration design (V0.6 / B06)

Status: design + thin spike. Evidence E2 at most; nothing third-party was run. Companion: `comparison.md`, `security-notes.md`. Code: `packages/orchestration/`, tests `tests/orchestration/`.

## 1. Principles

1. **Single side-effect path.** Agent -> runtime -> `ToolBroker` -> `policy-gateway.invoke()` -> connector. No orchestrator (EBA-native, Paperclip, AgentTeams) ever receives connector credentials or calls a connector. Identity (tenant, actor, role, scopes) comes from a gateway token minted by EBA for the *task owner*, never from prompt text or orchestrator-supplied fields.
2. **Orchestrators coordinate, the gateway decides.** An orchestrator may refuse work (budget, pause, kill); it can never grant what the gateway denies, and its "approval" objects never substitute for gateway approvals (payload-hash, single use, 900 s TTL; `docs/policy-gateway.md`).
3. **Fail closed.** No broker configured, broker throws, unknown tool, non-running task, killed or paused agent: DENY (implemented in `requestToolCall`).
4. **Only the M06 interface is assumed from `packages/runtime`** (being built concurrently): `execute(RunRequest, ToolBroker, AbortSignal) -> AsyncIterable<RunEvent>`, `cancel(runId)`, `health()`, `capabilities()`; RunRequest carries tenant/agent/workflow ids, modelPolicy, pinned SkillBundle, messages, toolAllowlist, maxIterations, maxCost, deadline, correlationId; RunEvent: started, textDelta, toolRequested, toolResult, usage, checkpoint, completed, failed.

## 2. EBA-native layer (what exists now)

```
owner (human)  <-- escalation inbox ---------------------------+
   |                                                           |
supervisor  <-- escalation (level 1) -- agent task failed/blocked/budget
   ^
research marketing sales reception booking loyalty manager   (agents/business/*.md)

Orchestrator (packages/orchestration)
  heartbeat() ──assign queued->running──> caller starts RuntimeAdapter.execute(RunRequest, ToolBroker, signal)
  ToolBroker.request(tool) ──> orchestrator.requestToolCall() ──> [allowlists, pause/kill, state] ──> invokeTool() ──> policy-gateway.invoke()
  RunEvent.usage ──> recordCost() ──> ledger ──> budget check (task / goal / agent-month) ──> fail + escalate on overrun
  RunEvent.completed/failed ──> complete()/fail()      onCancel(task) ──> AbortController.abort() / adapter.cancel(runId)
```

Mapping of EBA artifacts:

| EBA artifact | Orchestration concept |
|---|---|
| `agents/business/<id>.md` frontmatter (`role`, `tool_allowlist`, `risk`, `escalation`, `skill_refs`) | OrgChart node. `tool_allowlist` is the hard ceiling of any task owned by the agent; task allowlist may only narrow it (`TOOL_NOT_IN_AGENT_ALLOWLIST`). `risk` is the highest autonomous R-level and is **not** re-implemented: the gateway enforces R-levels. |
| `escalation[]` prose rules in the agent file | Human-readable reasons passed to `escalate(taskId, reason)`; routing is the OrgChart chain (agent -> `supervisor` -> `human:owner`). |
| Capability bindings (`skill_refs` -> `capability.yaml` `required_tools`) | Resolved by M02 into the RunRequest `toolAllowlist`/SkillBundle; orchestrator stores only the allowlist subset on the task. |
| Workflow (A/B/C in `workflows/`) | A Goal; each workflow step owned by one role becomes a Task. Durable step state, retries and event envelopes stay in M05 (queue + checkpoint); the orchestration layer is the **organizational** layer (who, budget, escalation), per M05 "do not equate management heartbeat with durable transaction workflow". |
| Gateway budgets (`budgets`, `costs` options of `createGateway`) | Independent second cap. Orchestrator budgets stop *work*; gateway budgets stop *tool spend*. Keep both. Cost units: integer minor units in both. |
| Approval inbox (gateway `listPending/approve`) | Task enters `waiting_approval` when the gateway returns `REQUIRE_APPROVAL` (+`approvalId`); `resolveApproval` requires a `human:` approver. The actual approve call is made by a human through the gateway, not by the orchestrator. |
| Kill switch (gateway `setKillSwitch`) | `kill()` cancels tasks and fires `onCancel`; the operator should also set the gateway kill switch for the same scope (belt and braces; integration code should call both). |

Task state machine (`src/states.mjs`): `queued -> running`; `running -> waiting_approval | waiting_external | succeeded | failed | cancelled`; `waiting_* -> running | failed | cancelled`; `queued -> cancelled`; terminals are final. `NEEDS_RECONCILIATION` from M05 is a workflow-run state (unknown outcome after a write timeout) and deliberately not duplicated here; map a gateway `CONNECTOR_TIMEOUT` to `waiting_external` until reconciled.

Persistence: `FileStore` = `state.json` (atomic tmp+rename) + `audit.jsonl` (hash chain, verified on open, refuses to start when broken). Single writer, no lock; not an HA store. Running tasks found after a crash stay `running` (no lease/fencing yet): recovery must inspect before retry (M05).

## 3. Plugging in Paperclip (design, shape only)

| Paperclip concept (docs read, `P`=paperclipai/paperclip@9c1fd24) | EBA mapping |
|---|---|
| Company + goal | One EBA tenant/business + top Goal. One company per tenant (Paperclip scopes by company). |
| Agent (`role`, `reportsTo`, `adapterType`, `adapterConfig`, `budgetMonthlyCents`) | `orgChartToPaperclipAgents(org)` -> spec list; `adapterType` = custom `eba_runtime` (external adapter package) or `http`. `reportsTo` from the OrgChart; owner = board. |
| Issue (status, assignee, parent, checkout) | EBA Task; status mapping `EBA_TO_PAPERCLIP_STATUS` (lossy: waiting_* -> `blocked`). Issue id stored as task `external` ref. |
| Heartbeat -> `adapter.execute(ctx)` | `ebaRuntimeAsPaperclipAdapter({runtime, toolBroker, buildRunRequest})`: builds an M06 `RunRequest` from ctx (agent name -> EBA agent id, `ctx.context.taskId`), iterates `RunEvent`s, returns `{exitCode, usage, costUsd}`. Streaming events are reduced to the final result (Paperclip contract is result-based). |
| Agent talks to Paperclip REST with `PAPERCLIP_API_KEY` (run JWT) | Allowed **only** for coordination calls (checkout, comment, status). The ToolBroker is injected by the EBA adapter; the agent has no other tool source. Do not use Paperclip's `process` adapter or any adapter that spawns an agent with its own shell/tools for business agents. |
| Budget policy (cents, hard stop, `cancelWorkForScope`) | Set Paperclip budgets >= EBA budgets as a coarse backstop; EBA ledger is authoritative (records estimated vs actual; Paperclip records subscription usage as $0). |
| Approvals (hire, CEO strategy; execution-policy review/approval) | Organizational only (hiring agents is disabled in EBA: agent set is library-defined). Tool/R3 approvals remain in the gateway. |
| Activity log | Mirror, not source of truth; EBA audit chains remain. |

Gate before trial: owner decision (comparison.md section 6), sandbox profile, `PAPERCLIP_TELEMETRY_DISABLED=1`, loopback bind, read routes/auth code missing from the sparse checkout, then E3 run with the fake runtime. Shape: `packages/orchestration/adapters/paperclip-shape.mjs` (fake, labelled shape only).

## 4. Plugging in AgentTeams (design, shape only)

| AgentTeams concept (`A`=agentscope-ai/AgentTeams@92d2adc) | EBA mapping |
|---|---|
| Human (L1 admin) | `human:owner`. L2/L3 humans = future manager/staff roles, read-only first. |
| Team with exactly one `team_leader` | One Team `eba-business`; `supervisor` = leader; other roles = Workers (`orgChartToAgentTeamsResources`). |
| Worker (`runtime`, skills, MCP) | EBA role; runtime image from {openclaw, qwenpaw, hermes, ...}. Worker MCP tools must point **only** at an EBA MCP/ToolBroker endpoint that wraps policy-gateway; Higress route + consumer allowlist is a coarse second fence, not the policy. |
| Task `main` / `execution`, state table | Goal -> main task; role work -> execution task. `EBA_TO_AT_STATUS` is lossy (approval/external waits have no state; they are chat approval cards). |
| Runtime approval cards | A relay of the runtime's own tool approval; EBA must not accept it as an R3 approval. Configure runtimes so every business tool call is an MCP call to the EBA broker (gateway approves), leaving the runtime's native approvals for shell/file tools that business agents should not have at all. |
| Matrix rooms | Human-in-the-room visibility; room content is untrusted input (origin `untrusted_content` in gateway terms). |
| No money budget (not found) | EBA ledger + gateway budgets are the only cost control. |

Not recommended for V0.6 (see comparison.md). Shape: `adapters/agentteams-shape.mjs`.

## 5. Interface the spike expects from the runtime package (nothing else)

```
const events = runtime.execute(runRequest, toolBroker, abortSignal);   // AsyncIterable<RunEvent>
toolBroker.request({ toolId, input })  -> orchestrator.requestToolCall(taskId, toolId, input)  -> { decision, reasonCode, ... }
orchestrator.recordCost(taskId, amountMinor, { kind: 'actual' | 'estimated' })   // from RunEvent usage (estimated if the runtime did not report)
orchestrator.authorizeSpend(taskId, estimateMinor)                                // before an expensive model/tool step (maxCost)
onCancel(task) -> abortController.abort(); runtime.cancel(runId)
```

The orchestrator's `invokeTool({taskId, agentId, goalId, toolId, input, correlationId})` is where integration code mints/looks up the owner's gateway token and calls `gateway.invoke({token, toolId, input, correlationId})`; the orchestration package does not import the gateway so the dependency direction stays runtime -> orchestration -> (injected) gateway.

## 6. Known limitations

- Scheduling is pull (`heartbeat()` called by a caller/cron); no daemon.
- No lease/fencing for crashed `running` tasks; no multi-process safety.
- Budget windows: agent cap is per UTC calendar month by ledger timestamp; goal/task caps are lifetime.
- OrgChart reporting tree is not in `schemas/agent.schema.json`; passed as config (default documented in comparison.md).
- Shape adapters are self-written fakes from docs; they say nothing about real behaviour.
