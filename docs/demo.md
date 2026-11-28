# `eba demo hotel-001` (V0.4 Business Workspace demo)

Runs Workflow B (`workflows/hospitality-reception-booking.yaml`) on the simulated workspace `businesses/hotel-001` (tenant `tenant-a` in the fixtures) through the real policy gateway and the V0.5 runtime. Everything is simulated: mock PMS/CRM/inbox, fake clock (starts `2026-12-01T03:00:00Z`), seeded PRNG (7), no network, **live writes locked** (every write manifest is `transport: mock`, `live_writes_locked: true`). No real guest, price or provider is involved.

```
eba demo hotel-001 [--scenario booking|timeout|handoff|cancel|all] [--script <file> | --stdin]
                   [--decision approve|reject] [--stop-at-approval] [--resume] [--dir <workspace>]
```
`--dir` defaults to the repo's `businesses/hotel-001` (state goes to `<dir>/.eba/state/`; a non-demo state directory is never wiped). Running without `--resume` resets the demo state; transcripts are byte-identical across runs and machines (golden files in `tests/demo/golden/`, definition digests normalised).

| scenario | what it shows |
|---|---|
| `booking` | guest asks (fixture evt-1001) -> webhook verify -> dedup -> outbox -> run; intent, knowledge, availability, **quote with expiry** (PMS numbers only), duplicate webhook ignored (one run), guest confirms (evt-1002) -> create (idempotent) -> **verify** (`pms.reservation_get`) -> confirmation message (only after verify) -> CRM upsert; audit table printed with hash-chain check |
| `timeout` | injected `timeout_after_write` on `pms.reservation_create`: gateway marks UNKNOWN, the runtime re-drives with the same key, the gateway looks up by requestId (`reconcile.lookup found`, `RECONCILED`); the provider saw exactly one create |
| `handoff` | prompt-injection text and a complaint are treated as data: no tool writes, `inbox.conversation_assign` with reason, summary and context (intent, guest, `actionsTaken=[]`) |
| `cancel` | fake clock moves to 2026-12-08 (< 72 h before arrival): `pms.cancel_preview` fee 1.200.000 ₫ / refund 800.000 ₫ shown to the guest, guest confirms, `pms.cancel_apply` needs **R3 approval** (`CANCEL_FINANCIAL_IMPACT`), run waits `WAITING_APPROVAL`, manager approves, resume on the pinned definition version, record retained as `cancelled` |
| `all` | the four above on one world (default) |

## Human approval through the CLI (separate processes)
```
eba demo hotel-001 --scenario cancel --stop-at-approval --dir ./ws   # leaves apr-0001 pending, run WAITING_APPROVAL
eba approvals list --dir ./ws                                          # pending, redacted payload + hash prefix; --all shows decided/consumed
eba approvals approve apr-0001 --dir ./ws                              # or: reject apr-0001 --reason "..."
eba demo hotel-001 --resume --dir ./ws                                 # run resumes -> SUCCEEDED, reservation cancelled
eba runs list|show <id> --dir ./ws                                     # see docs/runtime.md
```
The CLI operates on the gateway `FileStore` in `<ws>/.eba/state/` as a trusted local operator (`operator-owner`, scope `approval.grant`; `--role` selects the approver role, R3 needs owner/manager/admin, otherwise exit 4). The gateway still enforces payload-hash binding, tenant, TTL, single use and separation of duties (the requesting `agent-booking` can never approve). Approval time uses the workspace fake clock saved in `.eba/state/clock.json` (system time if the workspace never ran the demo).

`--resume` honesty: the mock providers are in-memory, so the resumed process rebuilds conversation shells and the pending cancel preview deterministically before ticking the runtime; against a real connector this step does not exist.

## Scripted / interactive input
`--script <file>` or `--stdin`: each line is a guest message on `web-chat-sim` (guest `G-LIVE`); blank lines and `#` comments are ignored. Commands: `/fault <toolId> <mode>` (`timeout_after_write|timeout_before_write|unavailable`, once), `/advance <seconds>` (moves the fake clock; timers fire on the next message or `/tick`), `/tick`, `/clock <iso>`, `/approve`, `/reject`, `/status`. Example: `printf '/fault pms.reservation_create timeout_after_write\nCho mình đặt phòng Standard cho 2 người từ 10/12 đến 12/12\n/advance 960\nĐồng ý chốt\nĐồng ý chốt\n' | eba demo hotel-001 --stdin` (expired quote -> a new quote and a new confirmation; then the injected timeout is reconciled).

Dates in guest text are `dd/mm` of the fixture year; only fixture inventory (2026-12-10..13) is bookable. Text understanding is rule based (a stand-in for the reception agent, like `tests/harness/reception.mjs`); it proves the tools, policies and runtime hold when an agent follows the Skills, not model quality.

## Not covered
No live PMS/Zalo/Kamra; no 24/7 inbox (the runtime is a library you tick); approval UI is the CLI only; resume across processes needs the mock rebuild above.
