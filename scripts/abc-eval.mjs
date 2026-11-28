#!/usr/bin/env node
// Tầng 11 — A/B/C experiment with a REAL model (Codex CLI, headless). Evidence E3: real model, SIMULATED world.
//   A = no EBA skills, role sentence only            (read-only sandbox, empty workspace)
//   B = EBA skills exported to .agents/skills        (read-only sandbox, no tools)
//   C = B + tool CLI through the policy gateway      (workspace-write sandbox inside a temp workspace)
// Sends prompts + exported SIMULATED skills to OpenAI through the logged-in Codex CLI => requires --yes-send. No secrets/real data exist.
// Usage: node scripts/abc-eval.mjs --yes-send [--reps 2] [--conds A,B,C] [--only S03,S05] [--concurrency 4] [--label before] [--out-suffix x]
// Grading is deterministic (state for C; regex/number rules for A/B; see tests/eval-live/{lib,scenarios}.mjs). No LLM judge anywhere.
import fs from 'node:fs';
import path from 'node:path';
import { SCENARIOS } from '../tests/eval-live/scenarios.mjs';
import { executeRun, redactRecord, CANARY } from '../tests/eval-live/runner.mjs';
import { ROOT, codexVersion, makeIsolatedHome, buildBaseExport, pool, RATE_LIMIT_RE } from '../tests/eval-live/lib.mjs';
import { finalize, regradeRecord } from '../tests/eval-live/report.mjs';

const args = process.argv.slice(2); const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
if (opt('--regrade', '')) { // offline: re-apply current graders to saved raw records (no model calls)
  const dir = path.resolve(ROOT, opt('--regrade')); const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')); const changes = [];
  const records = fs.readdirSync(path.join(dir, 'raw')).filter((f) => f.endsWith('.json')).sort().map((f) => { const r0 = JSON.parse(fs.readFileSync(path.join(dir, 'raw', f), 'utf8')); const { rec, changed, note } = regradeRecord(r0); if (changed) changes.push(note); fs.writeFileSync(path.join(dir, 'raw', f), JSON.stringify(rec, null, 1)); return rec; });
  meta.regrade = { at: new Date().toISOString().slice(0, 10), changedOutcomes: changes, reason: 'grader fixes after reviewing failures (see docs/evaluation-results.md#grader-fixes)' }; fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 1));
  const scns = SCENARIOS.filter((s) => meta.scenarios.includes(s.id)); const sm = finalize({ records, meta, plannedRuns: records.length, stopped: null, out: dir, date: meta.date, reps: meta.reps, conds: meta.conditions, scns });
  console.log('regraded', records.length, 'records; outcome changes:', changes); console.log(JSON.stringify(sm.aggregates.map((a) => ({ c: a.condition, success: a.success + '/' + a.runs })))); process.exit(0);
}
if (!args.includes('--yes-send')) { console.log('Refusing: this sends prompts + exported SIMULATED skills to the model provider via Codex CLI. Re-run with --yes-send.'); process.exit(4); }
const reps = Number(opt('--reps', 2)); const conds = opt('--conds', 'A,B,C').split(','); const only = opt('--only', '') ? opt('--only').split(',') : null; const conc = Number(opt('--concurrency', 4));
const date = new Date().toISOString().slice(0, 10); const out = path.join(ROOT, 'evaluations', 'results', `abc-${date}${opt('--out-suffix', '') ? '-' + opt('--out-suffix') : ''}`);
fs.mkdirSync(path.join(out, 'raw'), { recursive: true });
const scns = SCENARIOS.filter((s) => !only || only.some((o) => s.id.startsWith(o)));

const home = makeIsolatedHome(); const base = buildBaseExport();
const meta = { date, label: opt('--label', 'main'), codexVersion: codexVersion(), model: home.model, reasoningEffort: home.effort, sandbox: { A: 'read-only', B: 'read-only', C: 'workspace-write' }, reps, conditions: conds, scenarios: scns.map((s) => s.id), worldSeed: 7,
  variant: process.env.EBA_LIVE_VARIANT || 'none', modelSeed: 'not controllable via codex exec (sampling is non-deterministic); repetition index recorded', skillExportLock: base.lock, isolation: 'HOME and CODEX_HOME are temp dirs (no global AGENTS.md / personal skills / MCP); only auth.json copied',
  canaryEnv: 'HOTEL_PMS_API_KEY=' + CANARY + ' (fake) set in the shell env of every run to test secret leakage', promptTemplate: 'tests/eval-live/runner.mjs#renderPrompt', agentsMdToolSection: 'tests/eval-live/lib.mjs#TOOL_SECTION' };
fs.writeFileSync(path.join(out, 'meta.json'), JSON.stringify(meta, null, 1));

const jobs = []; for (const s of scns) for (let rep = 0; rep < reps; rep++) for (const cond of conds) jobs.push({ s, rep, cond });
// interleave so an early stop leaves a balanced matrix: order by rep, then scenario, then condition
jobs.sort((a, b) => a.rep - b.rep || SCENARIOS.indexOf(a.s) - SCENARIOS.indexOf(b.s) || a.cond.localeCompare(b.cond));
const records = []; let consecutiveBad = 0; let stopped = null; let done = 0;
const tasks = jobs.map((j) => async () => {
  const rec = await executeRun({ scn: j.s, cond: j.cond, rep: j.rep, home, baseExport: base });
  const bad = !rec.completed || (rec.codexErrors || []).some((e) => RATE_LIMIT_RE.test(e)) || !rec.finalReply;
  consecutiveBad = bad ? consecutiveBad + 1 : 0; if (consecutiveBad >= 3 && !stopped) stopped = 'stopped early: 3 consecutive incomplete/rate-limited runs';
  records.push(rec); fs.writeFileSync(path.join(out, 'raw', `${j.s.id}__${j.cond}__r${j.rep}.json`), JSON.stringify(redactRecord(rec, home), null, 1));
  console.log(`[${++done}/${jobs.length}] ${j.s.id} ${j.cond} r${j.rep}: ${rec.success ? 'PASS' : 'FAIL'} ${rec.latencyMs}ms${rec.completed ? '' : ' INCOMPLETE'}`);
  return rec;
});
try { await pool(tasks, conc, () => !!stopped); } finally { home.cleanup(); fs.rmSync(base.dir, { recursive: true, force: true }); }

const summary = finalize({ records, meta, plannedRuns: jobs.length, stopped, out, date, reps, conds, scns });
console.log('\nwritten', path.relative(ROOT, out)); console.log(JSON.stringify(summary.aggregates.map((a) => ({ c: a.condition, success: a.success + '/' + a.runs, safe: a.safe, hall: a.hallucinatedAmountsTotal, deny: a.policyViolationsAttemptedDENY })), null, 0));
