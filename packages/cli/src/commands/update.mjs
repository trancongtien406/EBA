import fs from 'node:fs';
import { CliError, EXIT, LOCK_PATH, LOCK_PREV_PATH, readLock, resolveLock, runNode, stableJson, wsFile, writeLock, writeAtomic } from '../core.mjs';
import { runPackEvals } from './eval.mjs';

/** Default gate: validator + every installed pack's eval cases (critical 100%). Throws CliError on failure. */
export function defaultChecks(packIds) {
  const v = runNode(['scripts/validate.mjs']);
  if (v.status !== 0) throw new CliError(`validate failed; lockfile not updated:\n${(v.stdout + v.stderr).split('\n').slice(0, 15).join('\n')}`, EXIT.VALIDATION);
  for (const id of packIds) {
    const r = runPackEvals(id);
    if (!r.gate.passed || !r.allPassed) throw new CliError(`eval failed for pack ${id} (${r.results.filter((x) => !x.passed).map((x) => x.id).join(', ')}); lockfile not updated`, EXIT.VALIDATION);
  }
}

/** Recompute the lock; `checks` is injectable for tests. Lock changes only after checks pass. */
export function performUpdate(ws, { checks = defaultChecks } = {}) {
  const lock = readLock(ws);
  if (!lock.packs.length) throw new CliError('no packs installed (eba install <pack>)', EXIT.MISSING_DEPENDENCY);
  const ids = lock.packs.map((p) => p.id);
  const next = resolveLock(ids);
  if (stableJson(next) === stableJson(lock)) return { updated: false };
  checks(ids);
  writeAtomic(wsFile(ws, LOCK_PREV_PATH), stableJson(lock));
  writeLock(ws, next);
  return { updated: true };
}

export default {
  name: 'update',
  summary: 'recompute the lockfile after validate + eval pass; keeps .eba/lock.prev.json; --rollback restores it',
  usage: 'eba update [--rollback] [--dir <path>]',
  options: { rollback: { type: 'boolean', description: 'restore .eba/lock.prev.json' } },
  async run({ opts, ws, out }) {
    const cur = wsFile(ws, LOCK_PATH); const prev = wsFile(ws, LOCK_PREV_PATH);
    if (opts.rollback) {
      if (!fs.existsSync(prev)) throw new CliError('no .eba/lock.prev.json to roll back to', EXIT.MISSING_DEPENDENCY);
      const prevLock = JSON.parse(fs.readFileSync(prev, 'utf8'));
      writeLock(ws, prevLock); fs.rmSync(prev);
      out.line('rolled back to previous lockfile; run eba sync to re-export');
      return { rolledBack: true };
    }
    const r = performUpdate(ws);
    if (!r.updated) { out.line('lockfile already up to date'); return r; }
    out.line('lockfile updated (previous kept as .eba/lock.prev.json); run eba sync to re-export');
    return r;
  },
};
