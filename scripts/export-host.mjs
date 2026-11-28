#!/usr/bin/env node
// EBA host export CLI (V0.1). Default is dry-run. Writes only inside the workspace dir (default out/<host>/).
// Exit codes: 0 ok, 1 validation, 2 missing dependency, 3 conflict, 4 policy denied.
import path from 'node:path';
import { ROOT } from './lib.mjs';
import { exportPlan, applyPlan, ExportError, HOSTS, EXIT } from './export-lib.mjs';

function parseArgs(argv) {
  const a = { dry: false, apply: false, yes: false };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === '--host') a.host = argv[++i];
    else if (x === '--workspace') a.workspace = argv[++i];
    else if (x === '--host-version') a.hostVersion = argv[++i];
    else if (x === '--dry-run') a.dry = true;
    else if (x === '--apply') a.apply = true;
    else if (x === '--yes') a.yes = true;
    else throw new ExportError(`unknown argument ${x}`, EXIT.VALIDATION);
  }
  return a;
}

function printPlan(plan) {
  console.log(`# export plan: host=${plan.host} hostVersion=${plan.hostVersion} workspace=${plan.workspaceRoot}`);
  for (const f of plan.generatedFiles) console.log(`  + ${f.path}  sha256:${f.sha256.slice(0, 12)}  <- ${f.source}`);
  for (const c of plan.conflicts) console.log(`  ! CONFLICT ${c.path}: ${c.reason}`);
  for (const s of plan.stale) console.log(`  - stale ${s}`);
  for (const w of plan.warnings) console.log(`  warning: ${w}`);
  if (plan.unsupportedFeatures.length) console.log(`  unsupported: ${plan.unsupportedFeatures.join(', ')}`);
  if (plan.requiredTools.length) console.log(`  requiredTools: ${plan.requiredTools.join(', ')}`);
}

try {
  const a = parseArgs(process.argv.slice(2));
  if (a.dry && a.apply) throw new ExportError('--dry-run and --apply are mutually exclusive', EXIT.VALIDATION);
  if (a.apply && !a.host) throw new ExportError('--apply requires --host', EXIT.VALIDATION);
  const hosts = a.host ? [a.host] : HOSTS;
  let code = 0;
  for (const host of hosts) {
    const workspaceRoot = path.resolve(a.workspace || path.join(ROOT, 'out', host));
    const plan = exportPlan({ canonicalRoot: ROOT, workspaceRoot, host, hostVersion: a.hostVersion || 'unverified' });
    printPlan(plan);
    if (plan.conflicts.length) code = EXIT.CONFLICT;
    if (a.apply) {
      const r = applyPlan(plan, { yes: a.yes });
      console.log(`applied: written=${r.written.length} unchanged=${r.unchanged.length} removed=${r.removed.length} lock=${r.lockDigest}`);
    } else console.log('(dry-run: nothing written)');
  }
  process.exit(code);
} catch (e) {
  if (e instanceof ExportError) { console.error(`error: ${e.message}`); process.exit(e.exitCode); }
  console.error(e); process.exit(1);
}
