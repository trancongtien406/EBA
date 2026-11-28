# Chatwoot live trial (E3 adapter, E4-sandbox gateway integration)

Date 2026-11-28. Private local use. Owner authorised running real provider sandboxes locally (TESTING-GUIDE tầng 10). Everything below ran against a **throwaway local Chatwoot**; no real customer data, no external account, no outbound mail.

## Target and versions
| item | value |
|---|---|
| Chatwoot | `chatwoot/chatwoot:latest` resolved to **4.20.2**, linux/arm64, `sha256:6edadb71e18d49653bb55c4774130572056adb2bb575b680991eec71cd48c33b` (image source revision `e4d85c9121d262295e8697fa438b6c19f41e8932`, 754 MB; pulled by this trial) |
| Postgres | `pgvector/pgvector:pg16` arm64 `sha256:0dd3149a06e4579a0d70d8fef9945636cd514005e7237deb27f9b67886f8dc4f` (already present before the trial) |
| Redis | `redis:7` arm64 `sha256:44960b3100c48159a66d28c18b0588c193492e25f7551d60e51dd464fc3eca5b` (already present) |
| Docker VM | 2.85 GiB RAM, 4 CPUs (not changed). Steady state: web 466 MiB, sidekiq 602 MiB, postgres 64 MiB, redis 12 MiB. First attempt worked; no OOM, no second try needed |
| Isolation | compose project `eba-chatwoot-sandbox`; port `127.0.0.1:3100` only; `backend` network is `internal: true`; no SMTP configured; `ENABLE_ACCOUNT_SIGNUP=false`, `DISABLE_TELEMETRY=true`, `ENABLE_PUSH_RELAY_SERVER=false`; secrets generated with `crypto.randomBytes` into `.sandbox/chatwoot/.env` and `tokens.env` (mode 600, gitignored, never printed) |
| Sandbox-only deviations | `SAFE_FETCH_ALLOW_PRIVATE_NETWORK=true` (Chatwoot blocks webhooks to private IPs via ssrf_filter; needed so it can reach the receiver on the host) and `RACK_ATTACK_LIMIT=200` (default 3000) so a 429 can be provoked |

## Commands
```bash
node scripts/chatwoot-sandbox.mjs up       # compose up postgres/redis, db:chatwoot_prepare once, web + sidekiq, waits for GET /api
node scripts/chatwoot-sandbox.mjs seed     # 2 accounts (A,B): admin + agent + API inbox + agent bot each; tokens -> .sandbox/chatwoot/tokens.env
node scripts/chatwoot-sandbox.mjs smoke    # runs tests/providers-live/chatwoot.live.test.mjs with EBA_ALLOW_NETWORK=1 and the token env
node scripts/chatwoot-sandbox.mjs status
node scripts/chatwoot-sandbox.mjs down     # containers + network + VOLUMES + token file. Images are kept.
```
Manual: `set -a; . .sandbox/chatwoot/tokens.env; set +a; EBA_ALLOW_NETWORK=1 node --test tests/providers-live/chatwoot.live.test.mjs`. Without `EBA_CHATWOOT_URL` the test skips, so `npm test` stays offline and deterministic.
Adapter wiring used by the test: `HttpTransport({mode:'sandbox', credentialRef:'EBA_CHATWOOT_A_ADMIN_TOKEN', authHeader: Bearer, allowedHosts:['127.0.0.1',...], allowInsecureLoopbackForTests:true})`.

## Transport change (loopback test option)
`HttpTransport` now accepts `allowInsecureLoopbackForTests: true`. It permits plain `http` **and writes** only if `mode === 'sandbox'` and the host is literally `127.0.0.1`, `[::1]` or `localhost`; it throws `EGRESS_REFUSED` at construction for any other host or for `mode: live|recorded`, and again per request (path cannot redirect the host). `EBA_ALLOW_NETWORK=1`, the credential and `liveWritesLocked: true` (constructor) are unchanged. Writes were previously impossible through `HttpTransport` at all; this exception is the only way and exists for throwaway local sandboxes. Tests: `tests/providers/transport-loopback.test.mjs` (8 tests: non-loopback, nip.io/`localhost.evil.com` lookalikes, userinfo/path steering, live mode, missing flag/credential, unchanged default behaviour).
Gateway note: manifests stay `transport: mock`, `live_writes_locked: true`; the gateway reaches the adapter through `ConnectorRegistry.setDefault(adapter)`. The gateway's LIVE_WRITES_LOCKED check looks only at the manifest, so it does not by itself stop a real adapter being registered. Do not do that outside a sandbox.

## Results: verified live vs refuted vs still inferred
Legend: **V** verified live (4.20.2, Channel::Api inbox) / **R** refuted (adapter or fixture was wrong, fixed) / **I** still inferred.

| # | claim | result |
|---|---|---|
| 1 | Bearer auth works; legacy `api_access_token` header also works | V (both 200) |
| 2 | Route templates `/api/v1/accounts/{id}/conversations/{display_id}`, `/messages`, `/assignments` | V |
| 3 | `conversation show`: `meta.channel`, `meta.sender.id`, `meta.assignee`, `messages[]` | V, with corrections: `meta.channel` is the class name `Channel::Api`; **`meta.assignee` is absent (not null) when unassigned** (adapter already tolerated it; fixture said `null`: R); `meta.assignee_type` exists; `messages` has the newest messages only |
| 4 | `message_type` 0 incoming, 1 outgoing | V (enum 0..3 incoming/outgoing/activity/template read in the 4.20.2 model) |
| 5 | `created_at` unit | V: unix **seconds** (messages and conversation); `updated_at` of a message is ISO |
| 6 | messages list item carries `sender_type` | **R**: the list has `sender{type:'contact'\|'user'}` and no `sender_type`; conversation show has `sender_type`. Adapter now derives it (was always `null` for list). Fixture fixed |
| 7 | list default batch is 20, ascending, `before=<id>` pages back | V (ids 31..50, then 11..30); `after=<id>` returned 45 items (docs say <=100); `before=<garbage or 1>` -> 200 + empty payload. Adapter cursor walk equals server truth for limits 20/21/50/200 |
| 8 | message create body `{content, message_type:'outgoing', private, echo_id}` | V; response echoes `echo_id` but **echo_id is not stored/listed** (R of the idea that reconcile could use it) |
| 9 | reconcile by content match only | **R/improved**: `source_id` and `content_attributes` sent on create ARE persisted and listed, so the adapter now writes `source_id=echo` plus `content_attributes.eba_request_marker=echo` and reconciles exactly (a human sending identical text is not mistaken for ours; verified with a real lost response). Content match remains as a flagged fallback. `source_id` may be overwritten by other channels (WhatsApp ids): untested, hence the duplicate marker |
| 10 | POST message without `content` is rejected | **R**: Chatwoot accepts it (200, `content:null`); only EBA's `minLength:1` schema guards it. Invalid `message_type` -> 422 `{error}` |
| 11 | assignment returns the user object | V for agents; for `team_id` it returns the **team** object (adapter `assignedTo` is then the team id) |
| 12 | assigning an unknown agent fails | **R, dangerous**: unknown id or an agent of another account returns **200 with body `null` and CLEARS the existing assignee**. Adapter now reads the previous assignee first, treats null as `VALIDATION/ASSIGNEE_NOT_ACCEPTED`, best-effort restores the previous assignee, and posts no handoff note. Unknown team -> 404 |
| 13 | private note for handoff | V (`private:true`, message_type 1); list returns private notes too (adapter exposes `private:true`; consumers must filter) |
| 14 | webhook signature `sha256=HMAC(secret, "{X-Chatwoot-Timestamp}.{raw body}")`, `X-Chatwoot-Delivery` | V from source (`lib/webhooks/trigger.rb`) and a real delivery verified by the adapter and by independent recomputation; tamper, wrong secret, stale timestamp (+1 h), missing signature all rejected; delivery ids unique per delivery. Account webhook secret is returned by the create call. Webhook JSON uses the string `message_type: "incoming"` (differs from the REST integer) |
| 15 | 401 bad token | V: `{"error":"Invalid Access Token"}` -> `AUTH_REVOKED`. No token: `{"errors":["You need to sign in or sign up before continuing."]}` |
| 16 | 404 unknown conversation | V `{"error":"Resource could not be found"}` -> `PERMANENT/NOT_FOUND`; non-numeric id rejected earlier by the adapter |
| 17 | cross-account | V + **R**: a valid token of account B on account A's path returns **401** `You are not authorized to access this account` (not 403). Mapped to `AUTH_REVOKED` this would have suspended the connector in the gateway; adapter now maps it to `POLICY_DENIED/ACCOUNT_ACCESS_DENIED`. Write attempt with the wrong token created nothing. Display ids restart per account (conversation 1 exists in both), so tenant -> accountId mapping is what scopes |
| 18 | 429 | V: rack-attack burst (230 parallel requests in a probe) -> 42x 429 with `Retry-After: 25`, body `{"error":"Too many requests. Retry after 25 seconds.","retry_after":25}` -> `RATE_LIMIT/RATE_LIMITED`, `retryAfterMs` 25000 (probe; the live test asserts 0 < retryAfterMs <= 60000 after a 260-request burst). Sandbox limit was lowered to 200/min/IP; default is 3000. Sustained/limit-recovery behaviour not studied |
| 19 | idempotent replay | V: same `requestId` -> `replayed:true`, one message on the server; changed text -> `IDEMPOTENCY_CONFLICT`. The ledger is in-memory (lost on restart; then the reconcile path is the only protection) |
| 20 | agent role can send/assign | V (agent token sent a message); finer role matrix not mapped |
| 21 | healthCheck | `GET /api` unauthenticated returns `{version, queue_services, data_services}`; `.../conversations/meta` not exercised (I) |
| 22 | other channels (WhatsApp, Zalo, Facebook, email), Chatwoot Cloud, other versions, attachments, conversation list, agent-bot flow | **I / not tested**. Only `Channel::Api` |

## Gateway end-to-end (E4-sandbox)
Same live adapter registered in `ConnectorRegistry` behind `packages/policy-gateway` (`requireScopes:false` because the gateway enforces scopes from the token and passes no scopes in `ctx`):
- guest opted out -> `inbox.message_send purpose=marketing` = `DENY OPTED_OUT` (rule AR-006); the message never reached Chatwoot.
- `purpose=service` to the same guest = `ALLOW`; real message id returned and found on the server.
- `inbox.conversation_assign` to the real agent = `ALLOW`; conversation_get shows the assignee; assign to unknown agent = connector error `ASSIGNEE_NOT_ACCEPTED` surfaced in the response; payload tenant mismatch refused by the gateway.
- audit chain verified, contains `OPTED_OUT`, `POLICY_ALLOW`, `ASSIGNEE_NOT_ACCEPTED`, `TENANT_MISMATCH`; no token in the audit.
This is integration evidence on a sandbox, not a pilot (E5) and not production.

## Raw excerpts (secrets redacted; values simulated)
```text
GET /api                         -> {"version":"4.20.2","queue_services":"ok","data_services":"ok",...}
GET .../conversations/1          -> {"meta":{"sender":{"id":1,"name":"Khach Thu Nghiem",...},"channel":"Channel::Api","hmac_verified":false},
                                    "id":1,"messages":[{"id":1,"message_type":0,"created_at":1795862677,"sender_type":"Contact",...}],"status":"open",...}
GET .../conversations/1/messages -> {"meta":{...},"payload":[{"id":50,"content":"bulk 44","message_type":1,"status":"sent","private":false,
                                    "source_id":null,"content_attributes":{},"sender":{"id":1,"type":"user",...}}]}
POST .../messages {source_id:"eba-xyz",content_attributes:{eba_echo:"eba-xyz"},echo_id:"eba-xyz"}
                                 -> {"id":53,...,"echo_id":"eba-xyz","content_attributes":{"eba_echo":"eba-xyz"},"source_id":"eba-xyz"}   (and the same fields appear in the list)
POST .../assignments {assignee_id:99999} -> 200 null            (previous assignee is now cleared)
GET  .../conversations/1 (token of account B on account A) -> 401 {"error":"You are not authorized to access this account"}
webhook headers: x-chatwoot-delivery: <uuid>  x-chatwoot-timestamp: 1795862744  x-chatwoot-signature: sha256=<64 hex>  user-agent: Ruby
rack-attack: 429 retry-after: 25  {"error":"Too many requests. Retry after 25 seconds.","retry_after":25}
```

## Tests added
- `tests/providers-live/chatwoot.live.test.mjs` (14 tests, live, gated on env) - all pass, also on an immediate re-run.
- `tests/providers-live/chatwoot.offline.test.mjs` (6 tests, deterministic replay of the new adapter behaviours).
- `tests/providers/transport-loopback.test.mjs` (8 tests).

## Honest limits
Only `Channel::Api` and version 4.20.2. Throwaway data, one Docker VM, a single burst for 429. Reconcile exactness assumes the marker survives the channel; verified for the API channel only. The adapter still does not detect server version, does not map conversation listing, and the idempotency ledger is not persistent. `docker compose` network `edge` allows outbound access from web/sidekiq (needed for port publishing); no SMTP or integrations were configured, so no mail or third-party traffic was generated by design, but this was not packet-captured.

## Teardown
`node scripts/chatwoot-sandbox.mjs down`, then `docker rmi chatwoot/chatwoot:latest` (the only image this trial pulled; `pgvector/pgvector:pg16` and `redis:7` pre-existed and are kept). Results of the teardown are in the hand-off report.
