# Control Center V0.7: UX review

Method: seeded demo workspace (`seed-demo.mjs`), server on 127.0.0.1:47840, driven in the built-in browser at 1280 px and 375 px (dark theme, the system default here). Screenshots: `docs/release/ux-screenshots/` (desktop-*.png, mobile-*.png; every screen plus the approve, reject, 401 and kill-switch flows). Not verified: other browsers, real screen readers, light theme visually (contrast computed only). Desktop screenshots were taken before the last small CSS fixes (table word-wrap, card overflow); mobile ones after the main layout work.

## Findings (before) and status

| # | Sev | Finding | Status |
|---|---|---|---|
| 1 | High | After Approve/Reject the card kept showing `pending` until Reload (REAL-TESTS known bug); nav/Overview counts stale | Fixed: card refetched and redrawn in place, result message, nav badge decremented then refetched, Overview re-renders via `onCounts` |
| 2 | High | Errors were a raw string; 401 on an action dropped the whole screen; no recovery | Fixed: `errorInfo()` maps 401/403/404/409 (HASH_MISMATCH, expired, not pending, self_approval)/400/429/5xx/network to a Vietnamese message plus a button (Đăng nhập lại / Tải lại thẻ / Thử lại); 401 on an action keeps the card and the typed reason, re-login returns to the same deep link |
| 3 | High | Approve fired on one click with no summary of what is approved; Reject had an optional reason | Fixed: Approve opens a confirm panel (tool, tenant, requester, fee/total/refund in VND, hash warning); Reject needs 3+ chars client-side and server-side (`REASON_REQUIRED`) |
| 4 | High | Dark theme: white text on light-blue primary/red buttons and on the yellow banner (about 2:1) | Fixed: `--on-accent/--on-bad/--on-warn` tokens; all pairs computed 4.7 to 9.2:1 (below) |
| 5 | Med | Loading was only "Loading..."; empty/error states missing on most screens; filters had no labels | Fixed: skeleton + `aria-busy`, `pager()` gives loading/empty/error+retry/load-more on every list; labelled filters |
| 6 | Med | Tables overflowed at 375 px | Fixed: at <=640 px rows become stacked cards with `data-label`; nav is a horizontally scrolling strip with a fade; measured no horizontal overflow |
| 7 | Med | Nothing marked the current screen except colour; no badges; `/approvals?id=` unsupported; focus not managed | Fixed: `aria-current="page"`, badges (pending approvals; failed + needs-reconciliation runs), `/approvals?id=`, `document.title`, h1 focus on navigation, focus to result/error message after actions |
| 8 | Med | English-only, raw ISO timestamps, `9000 minor VND` | Fixed: Vietnamese first with technical ids kept as small text/title; relative + `dd/mm/yyyy hh:mm:ss` GMT+7; `9.000 ₫` |
| 9 | Med | Overview mixed `no data` with raw strings; duplicate SIMULATION notices | Fixed: explicit "không có dữ liệu" per card, not-tracked KPIs as labelled cards, one banner |
| 10 | Med | Race: slow screen A could overwrite screen B after navigation | Fixed: render token; views build off-DOM and attach only if still current |
| 11 | Med | `Node.append(null)` rendered the text "null" | Fixed (`put()` helper); found while testing |
| 12 | Low | Kill switch used `confirm()`/`prompt()` | Fixed: inline panel stating the consequence and the exact `scope:id` to type, with field error and focus |
| 13 | Low | No skip link, landmarks, aria-live, focus ring, reduced motion; touch targets under 44 px | Fixed: skip link, banner/nav/main, `#live` polite region, `:focus-visible` 3 px ring, `prefers-reduced-motion`, 44 px targets at <=640 px or coarse pointer |
| 14 | Low | Status shown by colour only | Fixed: marks (check, cross, dot) plus text |
| 15 | Low | No sign-out notice, no idle notice | Fixed: Đăng xuất clears the token; 15 min idle notice (does not auto-logout) |
| 16 | Low | A UI exception was reported as a network error | Fixed: `UI_ERROR` code, logged to console |

Contrast (computed, WCAG): dark: text 14.8, muted 7.0, accent 6.6, primary button 7.8, danger button 8.0, banner 9.2; light: text 15.5, muted 6.1, accent 5.7, primary 6.1, danger 6.5, ok 5.1, banner 5.9.

## Structure change
`web/state.mjs` (pure: labels, money, time, routing, badges, approval summary, reason/kill validation, error mapping, reducer) is served at `/static/state.mjs`; `index.html` loads `app.js` as `type="module"`. CSP unchanged (`script-src 'self'`). `textContent`-only rendering preserved (a test greps both files). Tests: `tests/control-center/state.test.mjs` (new, 10), a reject-reason test in `flows.test.mjs`, and the existing XSS/CSRF/Origin/RBAC tests still pass (control-center suite 33/33).

## Remaining
- No automated browser tests; manual passes in one engine only. Hash-mismatch, expired and 403 states are covered by unit tests of `errorInfo` and HTTP tests, not by clicking through (live-exercised: 401, reason validation, approve, reject, kill-switch confirm).
- Relative times of seeded data read "sau 3 ngày" because the demo dates are in the future of the clock; correct, not a bug.
- English toggle for the approve summary not done (Vietnamese, English screen names in tooltips/headings).
- Light theme not screenshotted; no charts; connectors/skills tables are wide (stacked on mobile, scroll on desktop).
- Idle notice only: still no server-side session expiry or login rate limit (documented).
- Whole `npm test` currently fails 2 tests outside this package (`scripts/paperclip-sandbox.mjs` egress allowlist, and a `.sandbox` symlink in the release bundle), unrelated to the Control Center.
