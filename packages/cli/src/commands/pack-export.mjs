import fs from 'node:fs';
import path from 'node:path';
import { abs, walk } from '../../../../scripts/lib.mjs';
import { CliError, EXIT, resolveLock, stableJson, writeAtomic } from '../core.mjs';

export default {
  name: 'pack export',
  summary: 'write a portable bundle (pack manifest, skills, tool manifests, lock slice) to --out',
  usage: 'eba pack export <pack> --out <dir>',
  positionals: 1,
  options: { out: { type: 'string', description: 'output directory (must be empty or absent)' } },
  async run({ args, opts, out }) {
    if (!opts.out) throw new CliError('--out <dir> is required', EXIT.VALIDATION);
    const dest = path.resolve(opts.out);
    if (fs.existsSync(dest) && fs.readdirSync(dest).length) throw new CliError(`${dest} is not empty`, EXIT.CONFLICT);
    const lock = resolveLock([args[0]]);
    const files = [];
    const copy = (from, to) => { const t = path.join(dest, to); fs.mkdirSync(path.dirname(t), { recursive: true }); fs.copyFileSync(from, t); files.push(to); };
    copy(abs('industry-packs', args[0], 'manifest.yaml'), `industry-packs/${args[0]}/manifest.yaml`);
    for (const c of lock.capabilities) for (const f of walk(abs(c.skill_path))) copy(f, path.relative(abs('.'), f).split(path.sep).join('/'));
    const reg = JSON.parse(fs.readFileSync(abs('registry/tools.json'), 'utf8')).tools;
    for (const t of lock.tools) copy(abs(reg.find((x) => x.id === t.id).path), reg.find((x) => x.id === t.id).path);
    writeAtomic(path.join(dest, '.eba/lock.json'), stableJson(lock)); files.push('.eba/lock.json');
    out.line(`exported pack ${args[0]} to ${dest} (${files.length} files)`);
    return { pack: args[0], out: dest, files };
  },
};
