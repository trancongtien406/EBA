# zalo-oa (InboxPort) — recorded mode, draft, evidence E2

Adapter: `adapter.mjs` (`createZaloOaAdapter`). Fixtures: `fixtures/recorded.json` (hand-written, `source: ...@2026-11-28`). Tests: `tests/providers-vn/zalo-oa.test.mjs`. Never run against live Zalo.

## Canonical tools served
`inbox.message_send` (Customer-Service message `POST https://openapi.zalo.me/v3.0/oa/message/cs`, header `access_token`, body `{recipient:{user_id}, message:{text}}`), `inbox.conversation_get` (profile + local window state), `inbox.message_list` (`GET /v2.0/oa/conversation?data={user_id,offset,count}`). Inbound history for window logic comes from verified webhook events (`ingestWebhook`).

## Policy enforced by the adapter (fail closed)
- CS window: sends only within 48h of the user's last interaction (`user_send_*`, `user_click_*` webhook events). No recorded interaction -> `POLICY_WINDOW_UNKNOWN`. Past 48h -> `POLICY_WINDOW_CLOSED`.
- `marketing`: needs recorded consent (`ctx.consent === true`) -> `CONSENT_REQUIRED`; even with consent it is `PURPOSE_NOT_SUPPORTED` (promotion/ZNS template messages are not implemented; they need OA approval + approved templates).
- `transactional` outside the window: `PURPOSE_NOT_SUPPORTED` (needs ZNS template).
- Opt-out hook (`isOptedOut`), unfollowed users, text 1..2000 chars, in-process idempotency by tenant+requestId.
- 5xx on a send is never auto-retried (unknown outcome); 429 is retried after `Retry-After`.

## Verified in docs vs inferred
Verified (official docs page for CS send was NOT fetchable: developers.zalo.me is a SPA; items below come from the fetched third-party SDK doc and the community MCP source, treated as secondary):
- CS endpoint path `/v3.0/oa/message/cs`; 48h-after-last-interaction rule; text <= 2000; response `data.message_id` + `quota{quota_type: reply|sub_quota|purchase_quota|reward_quota}`; errors -216 (invalid token), -201 (invalid params), -223 (quota).
- OAuth: `POST https://oauth.zaloapp.com/v4/oa/access_token`, header `secret_key`, form `refresh_token, app_id, grant_type=refresh_token` (from zalo_mcp source). Authorization page `https://oauth.zaloapp.com/v4/oa/permission` (PKCE `code_challenge`).
- `GET /v2.0/oa/conversation`, `/v2.0/oa/listrecentchat`, `data` query param as JSON (zalo_mcp source).
Inferred / unconfirmed — do NOT treat as facts:
- Webhook signature `X-ZEvent-Signature = sha256(app_id + raw_body + timestamp + OA secret)` hex (recalled; tested only against self-computed vectors). The 5-minute skew check is EBA hardening, not a Zalo rule.
- `GET /v2.0/oa/getprofile` path/response; token lifetimes (access ~1h, refresh ~3 months, single-use rotation) ; window length (one source says 48h, another says 7 days: adapter enforces the stricter 48h); "8 replies per 48h" quota text conflicts with "unlimited CS messages" in the same doc; webhook event names/fields; scope names; rate limits.

## Needs a human (not obtainable here)
Create a Zalo app at developers.zalo.me, link an OA, have the OA approved/verified for the OpenAPI permissions (message, user info), obtain `app_id`, app `secret_key`, OA secret key, register the webhook URL (verification handshake), complete first OAuth consent (PKCE) to get the first refresh token. ZNS (templates) and promotion messages need separate approval/fees. Persist rotated refresh tokens (adapter exposes `tokenManager.state`).

## Community MCP audit (secondary hints only)
- `Duonghn257/zalo_mcp` (no license file): official OAuth + OpenAPI client; exposes group messaging, image/file upload and group admin tools (wider than EBA needs: do not expose); token store on local disk; global dry-run flag exists.
- `zalodesk/zalodesk-mcp` (MIT): remote relay (app.zalodesk.com) that also drives PERSONAL Zalo accounts through a desktop app — outside the official OA API and likely against Zalo ToS; sends third-party-processed customer chats to a vendor. Not used.

## Proposed tools (not in manifests; for the lead)
`inbox.recent_chats` (implemented as `proposed['inbox.recent_chats']`), `inbox.user_profile_get`, `inbox.template_send` (ZNS, R3), `inbox.webhook_ingest` (event -> inbox store).
