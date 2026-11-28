# chatwoot — InboxPort adapter (recorded fixtures E2; live local sandbox E3/E4-sandbox)

**Live trial 2026-11-28 against official `chatwoot/chatwoot` 4.20.2 (local Docker, `Channel::Api` only): see `docs/providers/chatwoot-live-trial.md` for the verified/refuted table.** Run it: `node scripts/chatwoot-sandbox.mjs up && node scripts/chatwoot-sandbox.mjs seed && node scripts/chatwoot-sandbox.mjs smoke`; `down` removes everything. Not proven: other channels, Chatwoot Cloud, other versions, load, production.

Source clone is **sparse** (`bbc5c8a169fb9d5195e4f1f0e217ef08029d0e43`): only `conversations_controller.rb` and `swagger/paths/index.yml`. No LICENSE file in the clone → licence unverified; treat as contract reference.

| EBA tool | Endpoint |
|---|---|
| inbox.conversation_get | `GET /api/v1/accounts/{account_id}/conversations/{id}` |
| inbox.message_list | `GET .../conversations/{id}/messages` (`before`, ≤20 per batch; adapter walks cursors internally up to `limit`) |
| inbox.message_send | `POST .../messages` `{content, message_type:"outgoing", private:false, echo_id}` |
| inbox.conversation_assign | `POST .../assignments` `{assignee_id}` or `{team_id}` (+ private note with handoff summary) |

**Verified live (4.20.2, API channel):** all four routes and body shapes; Bearer and legacy `api_access_token`; `message_type` 0/1; `created_at` is unix seconds; list = newest 20 ascending with `before` paging (adapter cursor walk matches the server for limits 20/21/50/200); `conversation show` has no `meta.assignee` when unassigned; webhook headers and `sha256=HMAC(secret,"{ts}.{body}")` (also confirmed in `lib/webhooks/trigger.rb`); 401/404/422/429 shapes; account scoping (foreign account = 401 "not authorized to access this account", mapped to `POLICY_DENIED/ACCOUNT_ACCESS_DENIED`).
**Corrected by the trial:** the list endpoint has `sender{type}` and no `sender_type`; `echo_id` is echoed but never stored; **assigning an unknown/foreign agent answers 200 + `null` and clears the current assignee** (adapter reads the previous assignee, fails with `ASSIGNEE_NOT_ACCEPTED`, restores it, posts no note); POST message without content is accepted by Chatwoot (EBA schema is the guard); `source_id` + `content_attributes` ARE stored and listed, so reconcile is exact via `content_attributes.eba_request_marker` (content match stays as a flagged fallback); team assignment returns the team object.
**Still inferred / untested:** other channel classes (WhatsApp, Zalo, Facebook, email) and whether they keep `source_id`; conversation listing; attachments; agent-bot webhooks; versions other than 4.20.2; sustained rate-limit behaviour; older servers without signature headers.

Idempotency is **emulated** (no native key): ledger + after `UNKNOWN_OUTCOME` the adapter lists recent messages and matches the request marker (exact) or, as a fallback, content (possible false positive on identical text) before re-sending. The assignment endpoint returns the agent (or team) object; `null` means rejected-and-cleared (see above). The `handoff.context` object is deliberately **not** copied into the note (PII). Consent/opt-out and template windows are the gateway's job, not the adapter's.
