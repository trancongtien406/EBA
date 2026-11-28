import { runNode } from '../core.mjs';

export default {
  name: 'validate',
  summary: 'run the canonical library validator (scripts/validate.mjs)',
  usage: 'eba validate [--json]',
  options: {},
  async run({ out }) {
    const r = runNode(['scripts/validate.mjs']);
    const lines = (r.stdout + r.stderr).split('\n').filter(Boolean);
    if (!out.json) for (const l of lines) out.line(l);
    return { exitCode: r.status === 0 ? 0 : 1, validatorExit: r.status, output: lines };
  },
};
