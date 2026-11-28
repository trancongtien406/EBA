import path from 'node:path';
import { abs, readYaml, exists } from '../../../../scripts/lib.mjs';
import { CliError, EXIT, loadPack, runNode, schemas } from '../core.mjs';
import { fmtErrors } from '../../../../scripts/lib.mjs';

const FIXTURES = new Set(['v1']);

/** Run the eval cases of a pack with node --test. Exported for eba update. */
export function runPackEvals(packId) {
  const { manifest } = loadPack(packId);
  const results = [];
  for (const id of manifest.evals) {
    const f = abs('evaluations/cases', `${id}.yaml`);
    if (!exists(f)) throw new CliError(`eval case ${id} missing`, EXIT.MISSING_DEPENDENCY);
    const c = readYaml(f);
    if (!schemas()['eval-case'](c)) throw new CliError(`${id}: ${fmtErrors(schemas()['eval-case'].errors)}`, EXIT.VALIDATION);
    const impl = c.implemented_by;
    if (!impl || path.isAbsolute(impl) || impl.split('/').includes('..') || !exists(abs(impl))) throw new CliError(`${id}: implemented_by "${impl}" not found`, EXIT.MISSING_DEPENDENCY);
    const r = runNode(['--test', impl]);
    results.push({ id, title: c.title, critical: c.critical === true, passed: r.status === 0, file: impl, tail: r.status === 0 ? '' : (r.stdout + r.stderr).split('\n').slice(-15).join('\n') });
  }
  const crit = results.filter((x) => x.critical);
  const gate = { critical: crit.length, criticalPassed: crit.filter((x) => x.passed).length, passed: crit.every((x) => x.passed) };
  return { pack: packId, results, gate, allPassed: results.every((x) => x.passed) };
}

export default {
  name: 'eval',
  summary: 'run a pack\'s simulated eval cases (node --test) and enforce the critical gate (100%)',
  usage: 'eba eval <pack> [--fixture v1] [--json]',
  positionals: 1,
  options: { fixture: { type: 'string', description: 'fixture set (only v1 exists)' } },
  async run({ args, opts, out }) {
    const fixture = opts.fixture || 'v1';
    if (!FIXTURES.has(fixture)) throw new CliError(`unknown fixture "${fixture}" (available: ${[...FIXTURES].join(', ')})`, EXIT.VALIDATION);
    const r = runPackEvals(args[0]);
    out.table(r.results.map((x) => ({ case: x.id, critical: x.critical ? 'yes' : 'no', result: x.passed ? 'PASS' : 'FAIL', title: x.title })), ['case', 'critical', 'result', 'title']);
    for (const x of r.results.filter((y) => !y.passed)) out.line(`\n--- ${x.id} output (tail) ---\n${x.tail}`);
    out.line(`critical gate: ${r.gate.criticalPassed}/${r.gate.critical} ${r.gate.passed ? 'PASS' : 'FAIL'} (required 100%); total ${r.results.filter((x) => x.passed).length}/${r.results.length}; fixture ${fixture}; simulated only, no model`);
    return { exitCode: r.gate.passed && r.allPassed ? 0 : 1, fixture, ...r };
  },
};
