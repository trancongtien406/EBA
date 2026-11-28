# EBA CLI (V0.2)

Node ESM, no dependencies beyond `yaml` and `ajv`. Entry: `node bin/eba.mjs <command>` (code in `packages/cli/src/`). The CLI is a thin wrapper over `scripts/export-lib.mjs` (exportPlan/applyPlan), `scripts/validate.mjs` and `scripts/build-registry.mjs`; the canonical library is always the repo that contains the CLI. The workspace is `--dir <path>` (default: cwd). Project scope only; user-level config is touched only with `--global`.

## Exit codes
`0` ok, `1` validation error, `2` missing dependency (unknown pack, missing tool/skill, no lockfile), `3` conflict (user-owned or user-modified file, non-empty output dir), `4` policy denied (status not reviewed/approved/published, license unknown, `--apply` without `--yes`).
`--json` prints one JSON object (`{ok, exitCode, ...}`; errors: `{ok:false, exitCode, error}`). `--help` works for every command.

## Commands
| Command | What it does |
|---|---|
| `eba init [--industry hospitality] [--id <id>] [--locale vi\|en] [--force]` | writes `business.yaml` (validated against `schemas/business.schema.json`), `.eba/lock.json` (empty), `knowledge/ policies/ integrations/` |
| `eba industries list` | Industries sheet (`docs/source-xlsx/registry-sheets.json`) + `industry-packs/`, marks which have a pack |
| `eba install <pack>` | resolves pack deps + capability `dependency_skills` (transitive) + tools, checks version ranges, status, license, registry freshness (digest recomputed), pins version+digest into `.eba/lock.json` |
| `eba sync --target claude-code\|codex\|cursor [--dry-run] [--apply --yes] [--global]` | diff vs disk, conflicts exit 3, atomic write + rollback, `.eba/generated-files.json`. Default is dry-run. Refuses on lock drift. `--global` uses `$EBA_HOME` or `$HOME` as workspace |
| `eba doctor` | host CLI presence (`which` + `--version` only), tool manifests, `credentialRef: env:NAME` reported as set/unset (values never read into output), registry freshness, lock drift. Missing hosts are warnings |
| `eba validate` | runs `scripts/validate.mjs` |
| `eba eval <pack> [--fixture v1]` | runs each pack eval case's `implemented_by` file with `node --test`; per-case PASS/FAIL table; critical gate must be 100% (else exit 1) |
| `eba update [--rollback]` | re-resolves the lock; only after validate + eval pass it writes the new lock and keeps the old as `.eba/lock.prev.json`; `--rollback` restores it |
| `eba uninstall <pack> [--yes]` | preview unless `--yes`; removes only files recorded in `.eba/generated-files.json` (unmodified); a user-modified generated file exits 3 |
| `eba registry scan` / `eba registry validate` | `build-registry` / `build-registry --check` + validator |
| `eba skill validate <dir>` | schema + SKILL.md frontmatter/sections check for one skill |
| `eba pack export <pack> --out <dir>` | portable bundle: pack manifest, skills, tool manifests, lock slice |

## Example
```
eba init --dir ./hotel-001 --id hotel-001
eba install hospitality --dir ./hotel-001
eba sync --target claude-code --dir ./hotel-001            # dry-run diff
eba sync --target claude-code --apply --yes --dir ./hotel-001
eba doctor --dir ./hotel-001 --json
eba uninstall hospitality --yes --dir ./hotel-001
```

## Not implemented / limits
- Host layouts are unverified candidates (E0); `doctor` reports host version but does not check feature support. `validateHost` is not implemented.
- No hosted registry, no network, no signature verification; "pin commit" is the content digest of local files (no git SHA recorded).
- `install` is lock-only: it does not edit host files (use `sync`). `update` does not diff content; it re-resolves and compares.
- `uninstall` re-exports remaining packs to the single host recorded in the manifest; one host per workspace.
- `--fixture` only knows `v1` (simulated fixtures, no model). Eval results say nothing about model quality.
- `registry scan` rewrites generated `registry/*.json`; no TypeScript/pnpm/Vitest (plain Node + `node:test`).
- Root `package.json` `"bin": {"eba": "bin/eba.mjs"}` and scripts are not added by this change.
