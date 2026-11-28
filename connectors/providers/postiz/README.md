# postiz — SocialPort adapter (contract reference only, E2 routes)

**Licence: AGPL-3.0 — CONTRACT REFERENCE ONLY.** Nothing from Postiz was copied; the adapter is original EBA code written against the HTTP contract. Source read: `apps/backend/src/public-api/routes/v1/public.integrations.controller.ts` @ `6086870d668a1d471437261ebd2e6dc186108a30`.

| EBA tool | Endpoint (`/public/v1`) |
|---|---|
| social.draft_create | `POST /posts` with `type:"draft"` (adapter never sends `schedule`/`now`) |
| social.post_status | scan `GET /posts` over a ±30-day window (no public get-by-id; `/debug/posts/:id` is SuperAdmin-only) |
| social.metrics_get | `GET /analytics/post/:postId?date=<days>` |
| social.post_publish | **not implemented** (R3, stays locked) |

**Verified in source:** route paths/verbs above, `POST /posts` accepts `type` (`draft` skips validation), `GET /posts` returns `{posts}`, analytics `date` is a number, `GET /is-connected`, 413/400 behaviours via exceptions.
**From docs (docs.postiz.com, fetched 2026-11-28):** `Authorization: <key>` without Bearer; POST body (`type,date,shortLink,tags,posts[].integration.id/value[]/settings.__type`); response `[{postId,integration}]`; status codes; rate-limit statements (conflicting: 30/h vs 90–100/h create-only → conservative local limit).
**Inferred:** `GET /posts` query names (`startDate`,`endDate`) and item fields (`id,state,content,publishDate,integration.id`), state enum `DRAFT|QUEUE|PUBLISHED|ERROR`, analytics response (`[{label,data:[{total}]}]`), per-platform `settings` requirements, media upload flow (not implemented: `mediaRefs` refused).

Idempotency emulated (ledger). After `UNKNOWN_OUTCOME` the adapter looks for an identical draft; if it cannot prove one exists or not it **stays `UNKNOWN_OUTCOME`** instead of creating a duplicate. Channel names (`facebook-page-sim`…) map to Postiz integration ids via tenant config. No webhook scheme known → fail closed.
