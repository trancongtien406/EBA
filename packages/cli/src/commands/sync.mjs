import fs from 'node:fs';
import { exportPlan, applyPlan, HOSTS, sha256, safeTarget } from '../../../../scripts/export-lib.mjs';
import { CliError, EXIT, ROOT, lockDrift, readLock } from '../core.mjs';

export default {
  name: 'sync',
  summary: 'export locked capabilities to a host layout (diff, conflicts, atomic write, generated manifest)',
  usage: 'eba sync --target <claude-code|codex|cursor> [--dry-run | --apply --yes] [--dir <path>] [--global]',
  options: { target: { type: 'string', description: 'host: claude-code | codex | cursor' }, 'dry-run': { type: 'boolean', description: 'show diff only (default)' }, apply: { type: 'boolean', description: 'write files (needs --yes)' }, yes: { type: 'boolean', description: 'confirm --apply' }, 'host-version': { type: 'string', description: 'recorded host version (default unverified)' } },
  async run({ opts, ws, out }) {
    if (!opts.target || !HOSTS.includes(opts.target)) throw new CliError(`--target must be one of ${HOSTS.join(', ')}`, EXIT.VALIDATION);
    if (opts['dry-run'] && opts.apply) throw new CliError('--dry-run and --apply are mutually exclusive', EXIT.VALIDATION);
    const lock = readLock(ws);
    const drift = lockDrift(lock);
    if (drift.length) throw new CliError(`lockfile drift (run eba update):\n  ${drift.join('\n  ')}`, EXIT.VALIDATION, drift);
    if (opts.global) out.warn(`--global: target workspace is ${ws} (user-level config)`);
    const plan = exportPlan({ canonicalRoot: ROOT, workspaceRoot: ws, host: opts.target, hostVersion: opts['host-version'] || 'unverified', packLock: { capabilities: lock.capabilities.map((c) => c.id) } });
    const files = plan.generatedFiles.map((f) => {
      const full = safeTarget(ws, f.path);
      const status = plan.conflicts.some((c) => c.path === f.path) ? 'conflict' : !fs.existsSync(full) ? 'new' : sha256(fs.readFileSync(full)) === f.sha256 ? 'unchanged' : 'modified';
      return { path: f.path, status, sha256: f.sha256 };
    });
    for (const f of files) out.line(`  ${{ new: '+', modified: '~', unchanged: '=', conflict: '!' }[f.status]} ${f.path}`);
    for (const s of plan.stale) out.line(`  - stale ${s}`);
    for (const c of plan.conflicts) out.line(`  CONFLICT ${c.path}: ${c.reason}`);
    for (const w of plan.warnings) out.warn(w);
    if (plan.conflicts.length) { out.line('conflicts: nothing written'); return { exitCode: EXIT.CONFLICT, host: opts.target, files, conflicts: plan.conflicts, stale: plan.stale, warnings: plan.warnings }; }
    if (!opts.apply) {
      out.line('(dry-run: nothing written)');
      return { host: opts.target, applied: false, files, stale: plan.stale, warnings: plan.warnings, unsupportedFeatures: plan.unsupportedFeatures, requiredTools: plan.requiredTools };
    }
    const r = applyPlan(plan, { yes: opts.yes === true }); // throws exit 4 without --yes, exit 3 on conflicts
    out.line(`applied: written=${r.written.length} unchanged=${r.unchanged.length} removed=${r.removed.length} lock=${r.lockDigest}`);
    return { host: opts.target, applied: true, ...r, files, warnings: plan.warnings, unsupportedFeatures: plan.unsupportedFeatures };
  },
};
