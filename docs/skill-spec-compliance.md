# EBA vs Agent Skills specification: compliance review

Spec: `.sources/agentskills__agentskills/docs/specification.mdx` @ 83021e2be457a9b6679148719c1f6074f0ad975e (Apache-2.0). EBA side: `docs/CONTRACTS.md`, `schemas/capability.schema.json`, `scripts/validate.mjs`. The `skills-ref` validator was NOT run (third-party code is never executed); comparison is by reading.

| # | Spec rule | EBA convention / enforcement | Result |
|---|-----------|------------------------------|--------|
| 1 | `SKILL.md` required, YAML frontmatter + Markdown | Every skill dir has `SKILL.md`; `validate.mjs` errors on missing file | OK |
| 2 | `name`: 1-64 chars, `[a-z0-9-]`, no leading/trailing/consecutive hyphen | `capability.schema.json` pattern `^[a-z0-9]+(-[a-z0-9]+)*$`, maxLength 64 (equivalent) | OK for capability name |
| 3 | `name` equals parent dir | `validate.mjs` checks capability `name` == dir and frontmatter `name` == capability `name` | OK |
| 4 | `description`: 1-1024, says what + when, keywords | validator: required, <=1024; EBA adds "Dùng khi ..." + English keywords by convention (not machine-checked); longest current description is well under 1024 | OK |
| 5 | Optional `license`, `compatibility` (<=500), `metadata` (string->string), `allowed-tools` (space-separated string) | Validator whitelists these 6 keys, but does not validate their types/lengths. EBA skills use none: provenance/risk/tools live in `capability.yaml` | Gap (see D2) |
| 6 | Directories `scripts/`, `references/`, `assets/` optional | Contract allows `references/`, `assets/`, discourages `scripts/`; validator warns on bundled scripts and errors on files >512KB | OK (stricter, intentional) |
| 7 | Body has no format restrictions; recommended steps, examples, edge cases | EBA mandates H2 sections (`When to use`, `Inputs`, `Procedure`, `Guardrails`, `Tools`, `Failure handling`, `Sample` with Input/Output, `Acceptance test`) | OK (stricter superset) |
| 8 | Progressive disclosure: metadata ~100 tokens, body <5000 tokens, SKILL.md <500 lines, detail in referenced files one level deep | Contract: 60-150 lines; validator only warns above 500 lines; skills in this repo are 60-90 lines; no skill uses `references/` yet | OK |
| 9 | File references relative from skill root, one level deep | No skill currently references extra files | OK / untested |

## Discrepancies

- D1 (repo-wide, report only): `CONTRACTS.md` requires 8 H2 sections and 60-150 lines, but `validate.mjs` enforces only `When to use`, `Procedure`, `Failure handling`, `Sample` and has no minimum line count or `Inputs/Guardrails/Tools/Acceptance test` check. Contract and validator disagree; a skill can pass validation while violating the contract.
- D2 (repo-wide, report only): contract says frontmatter is ONLY `name` and `description`, while the validator allows `license`, `compatibility`, `metadata`, `allowed-tools`. Also no type check (`metadata` must be string->string, `compatibility` <=500, `allowed-tools` string). Recommend aligning the contract with the spec (optional fields allowed) or the validator with the contract, and adding the type checks.
- D3 (repo-wide, report only): spec says `name` should match the directory; EBA enforces this on the capability name, and layer from the parent dir. The capability `id` (`foundation.market-research`) differs from `name` by design; consumers that export to the spec format must use `name`, not `id`.
- D4 (informational): EBA descriptions are Vietnamese plus English keywords; the spec does not restrict language, so this is compatible.
- D5 (informational): the spec "Experimental" `allowed-tools` is not used by EBA; tool permissions are enforced by `required_tools`/`permission_scopes` and the policy gateway, which is stronger than a pre-approval list. Do not map `required_tools` to `allowed-tools` automatically.
- D6 (informational): the spec does not define `provenance`, risk or approval; these live only in `capability.yaml` (EBA extension), so a skill copied out of EBA loses them unless exported with a `metadata` map.

## Changes applied inside owned skills

None required: the 5 skills (`market-research`, `task-planning`, `verification-before-completion`, `agent-ops`, `library-guide`) have `name` equal to dir, frontmatter limited to `name` and `description`, descriptions with what + when + keywords (all <1024), 68-82 lines, all 8 required H2 sections. Progressive disclosure holds without `references/` at this size.
