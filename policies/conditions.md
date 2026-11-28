# Policy `when` conditions: grammar and semantics (V0.3)

Used by `packages/policy-gateway` to evaluate the `when:` field of rules in `policies/*.yaml`. The YAML files are unchanged; this file only documents how they are read. The evaluator is a hand-written tokenizer plus recursive-descent parser. It never uses `eval`, `Function`, dynamic `import` or property access outside plain own data keys.

## Grammar

```
expr  := or
or    := and ( "or" and )*
and   := not ( "and" not )*
not   := "not" not | cmp
cmp   := atom [ ("==" | "!=" | "<" | "<=" | ">" | ">=") atom
              | ["not"] "in" "[" [ atom ("," atom)* ] "]" ]
atom  := NUMBER | STRING | true | false | null | always | never | path | "(" expr ")"
path  := IDENT ( "." IDENT )*
IDENT := [A-Za-z_][A-Za-z0-9_-]*        (hyphen allowed so `external-message` is one word)
```

* Precedence: `not` > `and` > `or`. Comparisons are not chained. Max length 500 chars, max nesting depth 24.
* `always` is true, `never` is false.
* **Symbols**: a single-segment bare word on the right of a comparison or inside a list is a string literal (`consent != granted`, `t in [marketing, follow_up]`). A dotted path there is a fact lookup. Anything on the left, or standalone, is a fact lookup.
* **Missing facts**: a path that does not resolve is `undefined`. `undefined == x` is false, `undefined != x` is true, and every ordering (`< <= > >=`) with a non-number is false. Nothing throws.
* **Arithmetic, function calls, indexing, templates, regex: not in the language.**

## Narrative conditions

If the text does not parse (for example `budget exceeded`, `tenant_id missing`, `conversation initiated by the guest`) the rule is **narrative**: documentation only, never evaluated. `PolicySet.coverage()` reports every rule as one of:

| status | meaning |
|---|---|
| `enforced` | parses, and DENY / REQUIRE_APPROVAL rules are evaluated for matching tools |
| `builtin` | prose, but its reasonCode is implemented by a fixed pipeline stage (tenant, scopes, budget, kill switch, ...) |
| `annotation` | ALLOW rule: names the allowed path, never widens access |
| `narrative` | prose and no built-in stage: **not enforced** (today: CO-006 `SPAM_R4`) |

## Facts available

Always: `tenant_id`, `actor_id`, `mode` (`live` or `dry_run`), `tool.id`, `tool.side_effect`, `tool.risk_level`, `tool.provider`.
Per tool (fact providers, derived from the validated payload and trusted lookups only, never from free text):

| tool | facts |
|---|---|
| `pms.cancel_apply` | `cancel_preview.fee`, `cancel_preview.refund_amount` (from `expectedFeeMinor`, `expectedRefundMinor`) |
| `pms.change_apply` | `change_preview.price_delta` (from `expectedPriceDeltaMinor`) |
| `inbox.message_send` | `message_type` (`followup` is normalised to `follow_up`), `recipient.opted_out`, `recipient.consent` (`granted`, `opted_out`, `none`, `unknown`) from the consent provider |

A rule whose fact namespace is not provided for the tool (for example `quote.*` in AR-009) is **skipped** and listed in `PolicySet.evaluate().skipped`; with `strictFacts: true` it fails closed instead (DENY/REQUIRE_APPROVAL rules then match).

## Precedence in the gateway

First matching DENY rule (file order) wins. A matching REQUIRE_APPROVAL rule sets `needsApproval` and, for tools with conditional approval rules, effective risk R3 (R3 manifests with no matching conditional rule are treated as R2). `DRY_RUN_ONLY` (AR-015) is implemented by the dry-run stage (`mode == dry_run` on a write tool).
