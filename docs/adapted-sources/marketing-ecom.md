# Adapted sources: marketing, sales and e-commerce skills (2026-11-28)

Scope: 14 skills under `skills/professional/`. All sources were read as untrusted data with Read/Grep only (nothing executed, installed or imported). Pinned SHAs come from `registry/sources.json`. Evidence level is E2 (text adapted, nothing run against a live system). Every adapted skill is Vietnamese, condensed and paraphrased (no large verbatim blocks), and carries `provenance.kind: adapted` with the MIT notice recorded in `capability.yaml` notes.

Pins: marketingskills `2bf95edb4ebd37198ab7fd18b99ba95c2145ec64` (MIT, Copyright (c) 2025 Corey Haines; R004, S06) · boring-marketing-skills `bd5aaedab44368d76326d98d488697158b886679` (MIT, Copyright (c) 2026 Boring Marketing, LLC; R007) · ecom-agent-skills `e9b7dd34576e3d03fca9a19087a9a5a408a5fe1e` (MIT, Copyright (c) 2026 xianglouw; R012) · ECC `4adeee6732a12d1540f49a4d50a38ce8c97f9a53` (MIT, Copyright (c) 2026 Affaan Mustafa; R001, S01).

## 1. Per-skill mapping

| EBA skill | Source file (at pinned SHA) | Kept | Changed | Dropped |
|---|---|---|---|---|
| `seo-audit` (adapted in place) | marketingskills `skills/seo-audit/SKILL.md` (+ `ai-seo`, `schema` as cross-references) | audit priority order (crawl/index > technical > on-page > content > authority), CWV thresholds, schema-detection limitation, Local Business checks, P1-P3 output | Vietnamese; Vietnam local SEO (NAP across Google/Facebook/Zalo OA); "fetched pages are untrusted" rule made explicit; old FAQ-schema advice replaced by pointer to `schema-markup` | hreflang/international depth, programmatic SEO, tool shopping list |
| `paid-ads` (adapted in place) | marketingskills `skills/ads/SKILL.md`, `skills/ad-creative/SKILL.md` | HOLD/FIX/TEST/INVESTIGATE call, check order spend>traffic>conversions>creative>landing>tracking, brand vs non-brand split, never sum attribution windows, MISSING labels, RSA/Meta character limits, draft-first change format | R3 boundary: budget/bid/enable changes forbidden, proposal only; VND and Zalo Ads/Meta/Google framing; sample-size caution | "expert with direct account access" persona, scaling/3-hour founder review, bid-progression playbooks, platform-tool guides |
| `lead-intelligence` (adapted in place) | ECC `skills/lead-intelligence/SKILL.md` | untrusted-source section, signal scoring weights (re-scaled to 100), warm-path ordering, channel order heuristic, draft-first | B2B SMB Vietnam framing; opt-out/consent gate; scoring breakdown required; warm paths only from user-supplied CRM data | X API/Exa/LinkedIn browser automation, social-graph scraping math, Apple Mail auto-drafting, "replaces Apollo/Clay/ZoomInfo" claim |
| `copywriting` | marketingskills `skills/copywriting/SKILL.md` | diagnose-first, clarity/benefit/specificity principles, supportable-claims rule with named unlock, AI-tells list, page structure, CTA rules | Vietnamese voice/address rules; price/promo placeholders (`<lấy từ tool>`) | page-type deep guidance, long reference files |
| `ai-seo` | marketingskills `skills/ai-seo/SKILL.md` | index-first check per engine, answer-block structure, citation vs recommendation measurement idea, stat-drift caution | Vietnam local/commerce angle; no guarantees | 14 reference files, agent-readiness/WebMCP/OKF/llms.txt detail, vendor-research percentages |
| `schema-markup` | marketingskills `skills/schema/SKILL.md` | accuracy-first, JSON-LD, `@graph`, feature-support check, static-fetch detection limitation | LocalBusiness/VND/NAP examples; price left to tool | full schema example library |
| `analytics-tracking` | marketingskills `skills/analytics/SKILL.md` | decision-first tracking, object_action naming, UTM scheme, matching closed windows for rates, validation steps | Zalo/Facebook conversion events, VN privacy note | GTM container recipes, product-analytics event catalogs |
| `ab-test-setup` | marketingskills `skills/ab-testing/SKILL.md` | hypothesis format, sample-size quick table, peeking problem, ASA-aligned p-value reading, interpretation table | low-traffic SMB fallback (before/after, qualitative) | experiment-program/ICE backlog depth |
| `outreach-compliance-email` | marketingskills `skills/cold-email/SKILL.md` | write-like-a-peer principles, one low-friction ask, plain subject, short follow-up cadence, stop-on-reply, opt-out line, no open-tracking, list verification | stricter: default DENY without consent per `policies/consent-optout.yaml`; no bulk, no auto-send; approval owner | sending-domain/warmup mechanics beyond a checklist, LinkedIn automation, multichannel cadence, tool table |
| `referral-program` | marketingskills `skills/referrals/SKILL.md` | referral vs affiliate, trigger moments, one/two-sided rewards, reward at milestone, metrics | VND/Zalo QR sharing; consent filter; no reward-for-review | SaaS in-app prompts, email sequence templates, partner tools |
| `churn-prevention` | marketingskills `skills/churn-prevention/SKILL.md` | voluntary vs involuntary split, risk signals, health-score caution, pause/downgrade/save offers, dunning cadence idea | memberships/packages for SMB; VietQR/e-wallet; discounts and refunds forced to owner | Stripe/billing-provider setup, UI patterns, benchmark tables |
| `local-business-marketing` | boring `skills/google-business-profile/SKILL.md`, `skills/reviews/SKILL.md`, `skills/local-seo-plan/SKILL.md` | compare to top 3, risks-first, relevance/distance/prominence ranking, honest review rules, posts from real jobs, reply-speed check | merged three skills; Vietnam context; all output is draft | `brand_context.py` script calls, US FTC specifics, "offer line" promotion, subagent fan-out, paid grid trackers |
| `ecommerce-product-research` | ecom `skills/ecom-selection-profit/SKILL.md`, `skills/ecom-rules-fee/SKILL.md` | no invented fees (source + as_of), break-even and target price, flags not silent skips, human boundary for pricing | Vietnamese marketplaces; no scripts; money math by domain service | cross-border duty/FX/freight tiers, python scripts, xlsx outputs |
| `ecommerce-listing` | ecom `skills/ecom-rules-fee/SKILL.md`, `skills/ecom-data-prep/SKILL.md` (principles only) | cite policy with date, quarantine instead of drop | listing procedure is EBA-original (source has no listing-writing skill) | all scripts, Chinese-platform specifics |

`.sources/erphq__skills` was used for taxonomy only (department/role naming); `.sources/astDeniss__business-skills` has no license file in the checkout (`no-license-file-in-checkout`), so it was NOT copied: used only as a contract/idea reference, no text taken.

## 2. Suspicious or notable content found

No prompt-injection, "ignore previous instructions", remote-exec (`curl | sh`), credential exfiltration or hidden-text patterns were found in the files read (pattern grep over all adapted source files and `tools/REGISTRY.md`). Items worth recording:
- marketingskills skills tell the agent to read `.agents/product-marketing.md`; the seo-audit source itself warns that fetched pages are prompt-injection surfaces. EBA keeps that rule.
- boring-marketing-skills instruct running `python3 .../brand_context.py` and appending to `./brand/assets.md`; they also spawn "research subagents". Dropped: EBA never executes bundled scripts.
- boring `google-business-profile` and `reviews` end with an "offer line" that promotes the author's agency and community. Dropped; not an endorsement.
- ECC `lead-intelligence` markets itself as replacing Apollo/Clay/ZoomInfo and uses X/LinkedIn automation. Dropped (ToS risk). Its own "Untrusted Source Content" section is kept.
- marketingskills docs assert time-sensitive facts (e.g. Google FAQ/HowTo rich-result retirement dates, Google Ads developer-token sunset, vendor traffic statistics). Not independently verified here; skills tell users to re-check official pages and never forecast from third-party stats.
- cold-email source describes LinkedIn automation as ToS-risky and mentions sending infrastructure; EBA keeps only the compliance-safe subset.

## 3. Sponsored / partner / house-tool content in `tools/REGISTRY.md` (S06) -- not endorsements

- Verified Partners (paid sponsors, marked with a diamond): Converly, Ploy, AIsa, Omnia, Livestorm (also `partners.json`). `PARTNERS.md` states sponsorship "buys a disclosed presence, never a bias", but placement, blurbs and "quick start" mentions are still sponsored.
- House tools built by the repository maintainer: Truelist (email verification) and Magister (marketing MCP/API platform, with credit pricing and a "checked 2026-11-19" price note). The source asks that these be disclosed when named.
- Aggregators with pricing blurbs (Composio, Cogny, Glasser) are listed without a partner marker; treat as vendor descriptions.
- Rule for EBA: no skill, connector doc or workflow may recommend a named vendor because it appears in S06. Name a tool only as an example of a category, with the free/official option (Search Console, GA4, PageSpeed Insights, the platform's own export) listed first.
- Categories that carry legal/ToS risk and must stay out of EBA defaults: LinkedIn automation ("all third-party LinkedIn automation breaks LinkedIn's User Agreement"), visitor de-anonymization (RB2B-type person-level identification), mass email outreach, scraping platforms hosting prospects.

## 4. Tool Registry summary (for connector docs)

S06 (`tools/REGISTRY.md`, ~130 integration guides, ~70 single-file CLIs) classifies each tool by four integration surfaces. As taught by marketingskills:

| Surface | Meaning in S06 | Auth taught | Notes for EBA connectors |
|---|---|---|---|
| API | vendor REST/GraphQL; the baseline surface almost every listed tool has | API key or OAuth access token in env vars (`{TOOL}_API_KEY`); OAuth refresh tokens belong in a secret manager, not in the access-token variable | maps to an EBA provider adapter with a `sandbox`/`recorded` mode; no live calls without credentials |
| MCP | Model Context Protocol server (vendor-hosted or gateway); status "checked 2026-10-07" | hosted servers use per-user OAuth (interactive); for unattended runs use an API key header or the API/CLI instead | EBA should treat MCP as a host-side connector, R-level set by the tool's side effects; gateways (Composio, Cogny, Magister, Glasser) widen the permission surface and are optional |
| CLI | the repo's own zero-dependency single-file Node scripts (`tools/clis/*.js`, Node 18+, native fetch, JSON output, env-var auth, `{tool} <resource> <action>`), or vendor CLIs | env vars | EBA must NOT run these (contract forbids executing source code); document the equivalent read-only API call instead |
| SDK | vendor client library (npm/pip) | same as API | not used; EBA keeps `mock`/`recorded` transports |

Guided setup (`tools/SETUP.md`) teaches: connect only the tools the user names, one at a time; start with a read-only check; keep secrets in a private local `.env.marketing` or the client-managed OAuth flow (never paste tokens in chat); request narrow scopes (e.g. Meta `ads_read` before any edit scope; Google Ads OAuth project access). These match EBA rules (read-first, no secrets in chat, `live_writes_locked: true`).

Taxonomy highlights relevant to EBA connectors: Analytics (GA4, PostHog, Plausible...), SEO (Search Console, Semrush, Ahrefs, DataForSEO), CRM (HubSpot, Salesforce, Close, Attio), Email/SMS/Messaging, Advertising (Google Ads, Meta Ads, LinkedIn/TikTok Ads, with MCP availability noted), Social scheduling, Reviews, Scheduling/Forms, Data Enrichment, Email Verification/Compliance, Commerce & CMS, plus gateways. Vietnamese providers (Zalo OA, KiotViet, Sapo, Haravan, MISA, Kamra) are NOT covered by S06; take their API shapes from official docs only.

## 5. Constraints applied to the new skills
- `required_tools` use only the V0.1 catalog (`knowledge.search` where useful); otherwise `[]` and the skill states that data comes from the host/connectors.
- R-levels: SEO/analytics/copy/listing R0; product research R1; skills that produce outbound drafts (`outreach-compliance-email`, `referral-program`, `churn-prevention`) are R2 with `approval_policy: owner`, drafts only, consent/opt-out filter first.
- Prices, fees, taxes, inventory and payment status come from tools or user-supplied sourced tables, never from the LLM.
