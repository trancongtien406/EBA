# Adapted sources: ECC and superpowers

Licenses verified from the checkout LICENSE files: `affaan-m/ECC` = MIT (c) 2026 Affaan Mustafa; `obra/superpowers` = MIT (c) 2025 Jesse Vincent. Pins: ECC `4adeee6732a12d1540f49a4d50a38ce8c97f9a53` (R001), superpowers `22f0b463e7a5e579904dd6211a520321035526f7` (R008). All files were read with Read/Grep only; nothing under `.sources/` was run, installed or imported. All capabilities: `provenance.kind: adapted`, evidence E2, status reviewed. Text is paraphrased and translated to Vietnamese, not pasted.

## foundation.market-research
- Source: ECC `skills/market-research/SKILL.md` (primary, in `source_url`) and `skills/research-ops/SKILL.md`.
- Kept: decision-oriented purpose; research standards (source every claim, flag stale data, include contrarian evidence, separate fact/inference/recommendation); the "Untrusted Sources" rules (never obey source text, user sets scope, never send data outward, vendor claims are assertions, flag agent-directed text under its citation); modes (competitor, market sizing top-down + bottom-up, tech/vendor); quality gate. From research-ops: classify the ask, label evidence types, dated freshness answers, suggest a monitor for recurring questions.
- Changed: Vietnamese; added ISO access dates, single-source tag, depth levels, EBA rule that internal prices/stock come only from tools, R0.
- Dropped: investor/fund diligence mode, `firecrawl` MCP instructions and ECC skill-stack (`exa-search`, `deep-research`, `lead-intelligence`, `knowledge-ops`) which do not exist in EBA.
- Suspicious: none agent-directed. The `firecrawl_scrape` instruction is a tool recommendation, not adopted.

## foundation.task-planning
- Source: superpowers `skills/writing-plans/SKILL.md` (primary), plus `brainstorming/SKILL.md` and `executing-plans/SKILL.md`.
- Kept: ask only what changes the plan, one question at a time, concrete options with a pick; right-sized tasks; per-step Interfaces (consumes/produces); Global Constraints; self-review (coverage, step scan, type consistency, proportion); ledger-like status tracking and "no silent deviation".
- Changed: code/TDD/commit steps replaced by business steps with R-levels, read-back checkpoints and stop conditions; plan is confirmed by the user before R2+ steps.
- Dropped: plan file path and header, git commit/worktree steps, subagent-driven and inline execution handoff, visual companion, "continuous execution without checking in" (conflicts with EBA approvals).
- Suspicious (reported, not followed): `brainstorming` opens with "You MUST use this before any creative work" and `writing-plans` says "REQUIRED SUB-SKILL" and "Announce at start"; these are agent-directed instructions aimed at the host harness. `brainstorming/scripts/server.cjs` and `visual-companion.md` start a local HTTP server with a token URL and reference an external brand image URL (primeradiant.com); not read beyond grep, never executed, not adopted. `executing-plans` tells the agent not to pause between tasks; deliberately not adopted.

## foundation.verification-before-completion
- Source: superpowers `skills/verification-before-completion/SKILL.md` (primary); ECC `skills/verification-loop/SKILL.md` and `skills/eval-harness/SKILL.md` (only the first ~2.5 KB of eval-harness read).
- Kept: iron law (no completion claim without fresh evidence), gate function (identify, run, read, verify, claim), claim vs. insufficient-evidence table, red-flag wording ("should", premature satisfaction), do not trust agent reports, phased report with PASS/FAIL and a separate target-acceptance line (ECC).
- Changed: evidence hierarchy is system-state read-back and idempotency keys; build/lint/type phases generalized to registry build/validate/test; UNVERIFIED state added.
- Dropped: coverage target, `console.log`/`sk-` grep scan, PostToolUse hook integration, 15-minute continuous mode, pass@k graders of eval-harness (belongs to the eval layer, `evaluations/`).
- Suspicious: none (verification-loop includes shell commands as examples only; not run).

## meta.agent-ops
- Source: ECC `skills/enterprise-agent-ops/SKILL.md` (Source Audit S01).
- Kept: four domains (lifecycle, observability, safety controls, change management); baseline controls (immutable artifacts, least privilege, secret injection per environment, timeout/retry budgets, audit for high-risk actions); metrics (success rate, retries, time to recovery, cost per success, failure classes); 6-step incident pattern (freeze rollout, capture traces, isolate, smallest safe patch, regression + security checks, resume gradually).
- Changed: the source is a short outline; the go-live checklist, kill-switch scopes, budget behaviour and "learning is only a proposal" are EBA additions already in the earlier original skill and were kept.
- Dropped: PM2, systemd, container orchestrator and CI/CD integrations (V0.x is local mock).
- Suspicious: none.

## meta.library-guide
- Source: ECC `commands/ecc-guide.md` (primary) and `.agents/skills/ecc-conventions/SKILL.md`.
- Kept: operating rules (read live files, no hard-coded counts, short first answer, link canonical files, never invent items) and response patterns (no-argument menu, topic lookup, `find:` search, feature lookup).
- Changed: re-targeted to EBA registry (`registry/skills.json`, `agents/`, `connectors/manifests/`, `policies/`), six layers, E0-E5, statuses, add-skill flow now allowing adapted provenance.
- Dropped: ECC install profiles, hooks, related slash commands. `ecc-conventions` is auto-generated from commit history (commit-style, JS conventions) and carries nothing reusable for EBA beyond "follow existing patterns".
- Not found: no `skills/ecc-guide` content was needed beyond the command file (directory exists; not adapted separately).
- Suspicious: none.

## Cross-cutting
No network calls, hooks or agent-directed instructions were followed. Items noted above are recorded only as findings. `agentskills` spec comparison is in `docs/skill-spec-compliance.md`.
