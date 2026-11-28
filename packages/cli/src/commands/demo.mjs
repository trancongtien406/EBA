// `eba demo hotel-001` (V0.4): run the simulated Workflow B scenario(s) through the policy gateway and the V0.5 runtime. Live writes stay locked.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { CliError, EXIT, ROOT } from '../core.mjs';
import { SCENARIOS, parseScriptLines, runHotelDemo } from '../../../runtime/src/hotel-demo.mjs';

async function readStdin() {
  const lines = []; const rl = readline.createInterface({ input: process.stdin });
  for await (const l of rl) lines.push(l);
  return lines;
}

export default {
  name: 'demo',
  summary: 'run the simulated hotel-001 reception->booking demo (mock connectors, policy gateway, fake clock)',
  usage: 'eba demo hotel-001 [--scenario booking|timeout|handoff|cancel|all] [--script <file>|--stdin] [--decision approve|reject] [--stop-at-approval] [--resume] [--dir <workspace>]',
  positionals: 1,
  options: {
    scenario: { type: 'string', description: `scripted scenario (${SCENARIOS.join('|')}, default all)` },
    script: { type: 'string', description: 'file of guest lines and /commands (see docs/demo.md)' },
    stdin: { type: 'boolean', description: 'read guest lines and /commands from stdin' },
    decision: { type: 'string', description: 'manager decision for the approval step: approve (default) | reject' },
    'stop-at-approval': { type: 'boolean', description: 'leave the approval pending so you can use `eba approvals ...`' },
    resume: { type: 'boolean', description: 'continue after `eba approvals approve|reject` (rebuilds the in-memory mocks deterministically)' },
  },
  async run({ opts, args, out, ws }) {
    if (args[0] !== 'hotel-001') throw new CliError(`unknown demo "${args[0]}" (available: hotel-001)`, EXIT.MISSING_DEPENDENCY);
    const dir = opts.dir ? ws : path.join(ROOT, 'businesses', 'hotel-001');
    if (!fs.existsSync(path.join(dir, 'business.yaml'))) throw new CliError(`${dir} has no business.yaml (use --dir <workspace>)`, EXIT.MISSING_DEPENDENCY);
    const decision = opts.decision ?? 'approve';
    if (!['approve', 'reject'].includes(decision)) throw new CliError('--decision must be approve|reject', EXIT.VALIDATION);
    let steps = null;
    if (opts.script || opts.stdin) {
      const lines = opts.script ? fs.readFileSync(path.resolve(opts.script), 'utf8').split(/\r?\n/) : await readStdin();
      try { steps = parseScriptLines(lines); } catch (e) { throw new CliError(e.message, EXIT.VALIDATION); }
    }
    const lines = [];
    let res;
    try {
      res = await runHotelDemo({ ws: dir, scenario: opts.scenario ?? 'all', steps, decision, stopAtApproval: !!opts['stop-at-approval'], resume: !!opts.resume, out: (l) => { lines.push(l); out.line(l); } });
    } catch (e) { throw new CliError(e.message, EXIT.VALIDATION); }
    return { workspace: dir, scenario: res.scenario, runs: res.runs.map((r) => ({ runId: r.runId, state: r.state })), approvalsPending: res.approvalsPending, auditEntries: res.auditEntries, auditChainOk: res.chainOk, transcriptLines: opts.json ? lines.length : undefined };
  },
};
