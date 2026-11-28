# Vietnam connectors (V0.9) — status, human prerequisites, PDPL checklist

Date of research: 2026-11-28. All connectors are `mode: recorded`, `live_writes_locked: true`, `status: draft`. Evidence grade E2 means: contract tests against hand-written recorded fixtures (`tests/providers-vn/`), **never** run against a real host. Nothing here "works live". Official docs for Zalo OA, MISA and parts of Haravan were JS-rendered/unreadable by the fetcher; those facts come from secondary sources and are marked inferred in each provider README.

## Status table
| Provider | Port | Canonical tools served | Evidence | What is real vs inferred | Needs a human |
|---|---|---|---|---|---|
| `zalo-oa` | InboxPort | inbox.message_send / conversation_get / message_list | E2 | CS endpoint, 48h rule, error codes, OAuth refresh (via SDK doc + community MCP); webhook signature, getprofile, lifetimes inferred | Zalo app + OA approval, OAuth consent (first refresh token), webhook registration, ZNS/promotion approval |
| `meta-graph` | SocialPort + InboxPort | inbox.* (3), social.draft_create / post_status / metrics_get | E2 | Send API, 24h/Human Agent rules, permissions, error codes (fetched docs); insights/webhook/conversations recalled | Meta app, Business Verification, App Review, Page token, Human Agent approval |
| `kiotviet` | PosPort | pms.availability_search, pms.reservation_get (Hotel); pos.* proposed (Retail) | E2 | token, headers, paging, rate limit, webhook header (fetched docs); response fields inferred | Retailer admin: client id/secret; Hotel security code |
| `sapo` | CommercePort | proposed commerce.* reads | E2 | paths/scopes/limits via MIT reference of official page; webhook header inferred | Private App or Partner OAuth app |
| `haravan` | CommercePort | proposed commerce.* reads | E2 | orders endpoints/scopes/limit (fetched); rest inferred | Partner app or private app token; shop consent |
| `misa` | AccountingPort | proposed accounting.* reads | E1 | nothing verified; config-driven shell | MISA partner registration + product API enablement |
| `booking-com` | OtaPort | none (stub) | E0 | nothing | Connectivity Partner onboarding |

Not implemented anywhere: live transport, publishing/scheduling, refunds, ZNS/promotion messages, pos/commerce/accounting writes. Shopee/TikTok Shop, Instagram, Threads, Google Business were out of scope for this pass.

## Catalog gaps for the lead
- No `pos.*`, `commerce.*`, `accounting.*` manifests exist. Adapters expose them under `proposed` and READMEs list them. `sapo`, `haravan` and `misa` reference `crm.contact_upsert` in `supportedTools` only as a locked placeholder so `validate` passes (schema needs >= 1 existing tool); replace once real manifests exist.
- Schema allows one `port` per connector; `meta-graph` is SocialPort and also serves inbox tools; `kiotviet` is PosPort but serves `pms.*` (Hotel).

## What needs a human (cannot be done by the agent)
App approvals (Zalo OA, Meta App Review, MISA/Booking partner), obtaining tokens/secrets and storing them in a secret manager (never in repo/chat), webhook URL registration and HTTPS endpoint, sandbox/test tenant creation, reading the official docs that are JS-only (Zalo, MISA, Haravan webhooks/OAuth), confirming inferred items, accepting provider terms.

## PDPL review checklist (Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15) — items to confirm, not legal conclusions
Have counsel/DPO confirm each item; none is asserted as satisfied.
1. Legal basis and consent: which processing relies on consent; how consent is captured, versioned, withdrawn (Zalo/Messenger marketing, follow-ups); does an interaction window equal consent? (EBA assumes NO.)
2. Purposes: are messaging, CRM, analytics and accounting purposes each stated to the data subject?
3. Data inventory per connector: user ids (Zalo user_id, PSID), names, phone numbers, messages, invoices, order addresses; which are stored in EBA vs only passed through.
4. Sensitive data: do chats/invoices contain data that may be classed sensitive (health, finance)? Handling rules?
5. Cross-border transfer: Meta, Zalo/VNG, KiotViet/Sapo/Haravan/MISA hosting locations; any impact assessment or notification duty for transfer outside Vietnam (including to LLM providers).
6. Processor/controller roles and contracts with each provider and any model vendor; sub-processors.
7. Data subject rights handling: access, correction, deletion, objection, restriction; how deletion propagates to recorded fixtures, audit logs, memory.
8. Retention: retention periods for webhook events, message bodies, audit records (the audit log must not contain message text; confirm redaction), backups.
9. Security measures: token storage, rotation (Zalo refresh token rotation), least-privilege scopes, access logging, breach-notification process.
10. Impact assessment documents (data processing impact / cross-border) — whether required and who owns them.
11. Minors and children's data: any collection through social channels?
12. Automated decision-making / profiling by agents: transparency to users, human review for R3 actions.
13. Marketing-specific rules (opt-in, opt-out, unsubscribe, time-of-day) and platform policies (Zalo OA, Meta) that apply on top.
14. Recorded fixtures and tests contain only simulated data; confirm no real personal data was ever added.
15. Third-party community MCPs (ZaloDesk relay, KiotViet vault upload, AIECOS Chrome-extension scraping + remote wipe endpoint) must not be connected to real data without a separate review — they move customer data to third parties or bypass official API policy.
