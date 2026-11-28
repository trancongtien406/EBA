import { runNode } from '../core.mjs';

const wrap = (name, summary, argsFor, post) => ({
  name, summary, usage: `eba ${name} [--json]`, options: {},
  async run({ out }) {
    const lines = []; let code = 0;
    for (const a of argsFor) {
      const r = runNode(a); const l = (r.stdout + r.stderr).split('\n').filter(Boolean); lines.push(...l);
      if (!out.json) for (const x of l) out.line(x);
      if (r.status !== 0) { code = 1; break; }
    }
    return { exitCode: code, output: lines, ...post };
  },
});
export const registryScan = wrap('registry scan', 'rebuild registry/{skills,agents,tools}.json from manifests (alias of npm run registry:build)', [['scripts/build-registry.mjs']]);
export const registryValidate = wrap('registry validate', 'check registry freshness and validate the library', [['scripts/build-registry.mjs', '--check'], ['scripts/validate.mjs']]);
