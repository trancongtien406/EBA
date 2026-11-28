#!/usr/bin/env node
// EBA verify-all (V1.0 prep, B10): runs the full gate sequence and prints a final table. READ-ONLY: it writes no file in
// the repo (the release/SBOM steps build into the OS temp dir; a before/after digest of canonical content proves it).
//   node scripts/verify-all.mjs [--json] [--skip-tests]
// Exit 0 only if every measured gate passes. "NOT MEASURED" rows are gates from master doc ch.13 that need a runtime,
// a model or a real pilot; they are listed so nobody mistakes a green table for a pilot-ready system.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scanRepo } from './security-scan.mjs';
import { buildSbom, validateSbomShape } from './sbom.mjs';
import { checkReproducible, collectFiles } from './release.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const JSON_OUT = args.includes('--json'); const SKIP_TESTS = args.includes('--skip-tests');
const env = { ...process.env, EBA_RELEASE_RUNNING: '1' }; delete env.NODE_TEST_CONTEXT;
const rows = [];
const add = (gate, status, detail, extra = {}) => { rows.push({ gate, status, detail, ...extra }); if (!JSON_OUT) console.error(`  ${status.padEnd(12)} ${gate}`); };
const run = (a) => spawnSync(process.execPath, a, { cwd: ROOT, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 900000 });
const lastLine = (r) => `${r.stdout || ''}${r.stderr || ''}`.trim().split('\n').filter(Boolean).pop() || '';
const counts = (txt) => { const g = (k) => Number((new RegExp(`^ℹ ${k} (\\d+)`, 'm').exec(txt) || [])[1] || 0); return { tests: g('tests'), pass: g('pass'), fail: g('fail'), skipped: g('skipped'), todo: g('todo') }; };
const snapshot = () => new Map(collectFiles(ROOT).map((f) => [f.path, crypto.createHash('sha256').update(fs.readFileSync(f.abs)).digest('hex')]));
const changedPaths = (a, b) => [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k)).sort();

const before = snapshot();
let r = run(['scripts/build-registry.mjs', '--check']);
add('registry:check', r.status === 0 ? 'PASS' : 'FAIL', lastLine(r));
r = run(['scripts/validate.mjs']);
add('validate', r.status === 0 ? 'PASS' : 'FAIL', lastLine(r));

if (SKIP_TESTS) { add('tests (full suite)', 'SKIPPED', '--skip-tests'); add('critical T01-T13 (100% required)', 'SKIPPED', '--skip-tests'); }
else {
  r = run(['--test', '--test-timeout=180000', 'tests/**/*.test.mjs']); const c = counts(`${r.stdout}${r.stderr}`);
  add('tests (full suite)', r.status === 0 && c.fail === 0 && c.tests > 0 ? 'PASS' : 'FAIL', `${c.pass}/${c.tests} pass, ${c.fail} fail, ${c.skipped} skipped, ${c.todo} todo`, { counts: c });
  const crit = fs.readdirSync(path.join(ROOT, 'tests/hospitality')).filter((f) => /^T(0[1-9]|1[0-3])-.*\.test\.mjs$/.test(f)).sort().map((f) => `tests/hospitality/${f}`);
  r = run(['--test', ...crit]); const k = counts(`${r.stdout}${r.stderr}`);
  add('critical T01-T13 (100% required)', crit.length === 13 && r.status === 0 && k.fail === 0 && k.pass === k.tests && k.tests > 0 ? 'PASS' : 'FAIL', `${crit.length} files; ${k.pass}/${k.tests} tests pass`, { counts: k });
}

const scan = scanRepo({ now: new Date().toISOString().slice(0, 10) });
const bs = scan.summary.by_severity;
add('security-scan', scan.passed ? 'PASS' : 'FAIL', `${scan.files_scanned} files; critical ${bs.critical} high ${bs.high} medium ${bs.medium} low ${bs.low} info ${bs.info}; suppressed ${scan.summary.suppressed}; blocking ${scan.summary.blocking}`, { blocking: scan.findings.filter((f) => f.severity === 'high' || f.severity === 'critical').map((f) => `${f.rule} ${f.file}:${f.line}`) });
const sbom = buildSbom({ root: ROOT }); const sp = validateSbomShape(sbom);
add('sbom (CycloneDX 1.5 shape)', sp.length ? 'FAIL' : 'PASS', sp.length ? sp.slice(0, 2).join('; ') : `${sbom.components.length} components`);
const rep = checkReproducible({ root: ROOT, skipGates: true });
add('release reproducible (2 builds)', rep.ok && rep.reproducible ? 'PASS' : 'FAIL', rep.ok ? `${rep.entries} files, ${rep.bytes} bytes, sha256 ${rep.tarSha256.slice(0, 16)}…${rep.reproducible ? ' identical' : ' DIFFERENT ' + rep.tarSha256Second.slice(0, 16)}` : rep.failures.join('; '));
const need = ['SECURITY-REVIEW.md', 'PILOT-CHECKLIST.md', 'UAT-PLAN.md', 'ROLLBACK.md', 'RELEASE-NOTES-v0.x.md', 'GATES.md'];
const missing = need.filter((f) => !fs.existsSync(path.join(ROOT, 'docs/release', f)) || fs.statSync(path.join(ROOT, 'docs/release', f)).size < 500);
add('docs/release complete', missing.length ? 'FAIL' : 'PASS', missing.length ? `missing/short: ${missing.join(', ')}` : `${need.length} documents present`);
const changed = changedPaths(before, snapshot());
add('read-only run (no content changed)', changed.length === 0 ? 'PASS' : 'FAIL', changed.length === 0 ? `${before.size} files unchanged (sha256 before/after)` : `changed while verifying (concurrent edit or a gate wrote a file): ${changed.slice(0, 5).join(', ')}${changed.length > 5 ? ` +${changed.length - 5}` : ''}`);

for (const [g, why] of [
  ['host smoke tests (Claude Code/Codex/Cursor)', 'needs a real host install; adapters are candidate mappings (E2)'],
  ['sandbox/live provider tests', 'needs partner credentials; adapters run recorded fixtures only (E2)'],
  ['baseline A/B/C (no Skill / Skill / Skill+Tools)', 'needs an LLM run on a dataset; none executed'],
  ['>=90% normal cases, latency p50/p95, cost/success', 'needs a runtime with real models; not measured'],
  ['UAT sign-off and pilot risk assessment (ch.13)', 'needs the business owner; see docs/release/UAT-PLAN.md'],
]) add(g, 'NOT MEASURED', why);

const failed = rows.filter((x) => x.status === 'FAIL' || x.status === 'SKIPPED');
if (JSON_OUT) console.log(JSON.stringify({ passed: failed.length === 0, rows }, null, 2));
else {
  const w = Math.max(...rows.map((x) => x.gate.length));
  console.log('\nEBA verify-all');
  console.log(`${'GATE'.padEnd(w)}  ${'STATUS'.padEnd(12)}  DETAIL`);
  console.log(`${'-'.repeat(w)}  ${'-'.repeat(12)}  ${'-'.repeat(40)}`);
  for (const x of rows) console.log(`${x.gate.padEnd(w)}  ${x.status.padEnd(12)}  ${x.detail}`);
  for (const x of rows) if (x.blocking?.length) console.log(`\nBlocking findings (${x.gate}):\n  ${x.blocking.join('\n  ')}`);
  console.log(`\nRESULT: ${failed.length === 0 ? 'ALL MEASURED GATES PASS' : `${failed.length} GATE(S) FAILED/SKIPPED`}; ${rows.filter((x) => x.status === 'NOT MEASURED').length} gates NOT MEASURED (pilot-only evidence: E3-E5 pending).`);
}
process.exitCode = failed.length === 0 ? 0 : 1;
