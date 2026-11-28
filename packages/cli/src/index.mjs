// EBA CLI entry (V0.2). Exit codes: 0 ok, 1 validation, 2 missing dependency, 3 conflict, 4 policy denied.
import { parseArgs } from 'node:util';
import { CliError, EXIT, makeOut, workspaceOf } from './core.mjs';
import { ExportError } from '../../../scripts/export-lib.mjs';
import { COMMANDS } from './commands/index.mjs';

const GLOBAL_OPTS = { json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' }, dir: { type: 'string' }, global: { type: 'boolean' } };

export function helpText(cmd) {
  if (!cmd) {
    const w = Math.max(...COMMANDS.map((c) => c.name.length));
    return `eba — Everything Business Agent CLI (V0.2)\n\nUsage: eba <command> [options]\n\nCommands:\n${COMMANDS.map((c) => `  ${c.name.padEnd(w)}  ${c.summary}`).join('\n')}\n\nGlobal options: --json  --dir <path>  --help\nExit codes: 0 ok, 1 validation error, 2 missing dependency, 3 conflict, 4 policy denied\n`;
  }
  const opts = Object.entries(cmd.options || {}).map(([k, v]) => `  --${k}${v.type === 'string' ? ' <value>' : ''}  ${v.description || ''}`);
  return `eba ${cmd.name} — ${cmd.summary}\n\nUsage: ${cmd.usage}\n\nOptions:\n${[...opts, '  --json  machine-readable output', '  --dir <path>  workspace directory (default: cwd)', '  --help'].join('\n')}\n`;
}

function findCommand(argv) {
  const sorted = [...COMMANDS].sort((a, b) => b.name.split(' ').length - a.name.split(' ').length);
  for (const c of sorted) {
    const parts = c.name.split(' ');
    if (parts.every((p, i) => argv[i] === p)) return { cmd: c, rest: argv.slice(parts.length) };
  }
  return null;
}

export async function main(argv, { stdout = process.stdout, stderr = process.stderr } = {}) {
  const wantJson = argv.includes('--json');
  const out = makeOut({ json: wantJson, stdout, stderr });
  try {
    if (!argv.length || argv[0] === '--help' || argv[0] === '-h' || argv[0] === 'help') { stdout.write(helpText()); return 0; }
    const found = findCommand(argv);
    if (!found) throw new CliError(`unknown command "${argv.filter((a) => !a.startsWith('-')).slice(0, 2).join(' ')}". Run eba --help`, EXIT.VALIDATION);
    const { cmd, rest } = found;
    let parsed;
    try { parsed = parseArgs({ args: rest, options: { ...GLOBAL_OPTS, ...(cmd.options || {}) }, allowPositionals: true, strict: true }); }
    catch (e) { throw new CliError(e.message, EXIT.VALIDATION); }
    if (parsed.values.help) { stdout.write(helpText(cmd)); return 0; }
    const need = cmd.positionals ?? 0;
    if (parsed.positionals.length !== need) throw new CliError(`usage: ${cmd.usage}`, EXIT.VALIDATION);
    const ctx = { opts: parsed.values, args: parsed.positionals, out, ws: workspaceOf(parsed.values) };
    const result = await cmd.run(ctx);
    const exitCode = result?.exitCode ?? 0;
    out.result({ ok: exitCode === 0, exitCode, ...result, exitCode });
    return exitCode;
  } catch (e) {
    if (e instanceof CliError || e instanceof ExportError) {
      if (wantJson) out.result({ ok: false, exitCode: e.exitCode, error: e.message, details: e.details });
      else stderr.write(`error: ${e.message}\n`);
      return e.exitCode;
    }
    if (wantJson) out.result({ ok: false, exitCode: 1, error: e.message }); else stderr.write(`error: ${e.stack || e.message}\n`);
    return 1;
  }
}
