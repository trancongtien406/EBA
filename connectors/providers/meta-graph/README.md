# meta-graph (SocialPort + InboxPort) — recorded mode, draft, evidence E2

Adapter `adapter.mjs`; fixtures `fixtures/recorded.json` (`source: ...@2026-11-28`); tests `tests/providers-vn/meta-graph.test.mjs`.

## Canonical tools served
`inbox.message_send` (`POST /v27.0/{PAGE-ID}/messages`), `inbox.conversation_get`, `inbox.message_list`, `social.draft_create` (`POST /{page}/feed` with `published=false`, **never** `scheduled_publish_time`), `social.post_status`, `social.metrics_get`. `social.post_publish` is **locked** (NOT_IMPLEMENTED) and so is scheduling: a scheduled post auto-publishes, so it is an R3 publish.

## Messaging policy enforced
- `RESPONSE` only within 24h of the user's last message (tracked from verified webhooks). Unknown window -> fail closed.
- 24h–7d: only `purpose=service` AND `ctx.humanAgent===true` (human-run reply) using `HUMAN_AGENT` tag; beyond 7d denied.
- Marketing/promotional: denied (needs Sponsored Messages / One-Time Notification; not implemented). Opt-out hook honoured.
- Rate-limit codes retried after `Retry-After` (also for writes); other failures on writes are not retried.

## Verified in docs vs inferred
Verified (fetched developers.facebook.com pages 2026-11-28): Send API URL/body (`recipient.id`, `messaging_type`, `message`), 24h standard window, Human Agent tag = 7 days for manual replies, promotional content not allowed with tags, `pages_messaging` permission, errors 10/100/190/551/613/1545041, Graph version v27.0 in examples, `/feed` fields `message/published/scheduled_publish_time`, scheduling window 10 min–30 days, permissions `pages_manage_posts`, `pages_manage_engagement`, `pages_read_engagement`, `pages_read_user_engagement`. Note (docs): tags CONFIRMED_EVENT_UPDATE / ACCOUNT_UPDATE / POST_PURCHASE_UPDATE return error 100 from 2026-04-27.
Inferred / recalled: literal strings `MESSAGE_TAG` + `HUMAN_AGENT`; Bearer-header token transport (docs show `access_token` query param); `/conversations`, `/{thread}/messages`, `/insights?metric=post_impressions` shapes (Meta changes insights metrics often); webhook `X-Hub-Signature-256` and `hub.*` GET handshake; rate codes 4/17/32; Human Agent feature needs separate approval.

## Needs a human
Meta developer app, Business Verification, **App Review** for `pages_messaging`, `pages_manage_posts`, `pages_read_engagement`, `pages_read_user_engagement` (role users can test in Development mode without review), Page admin to generate a Page access token, webhook subscription (`messages`, `feed`), Human Agent feature request. 190 => re-authorise by a human.

## Proposed tools
`social.comments_list` (implemented in `proposed`), `social.comment_reply` (R2), `social.post_schedule` (R3), `inbox.otn_send` (One-Time Notification).
