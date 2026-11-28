import fs from 'node:fs';
import path from 'node:path';
import { ROOT, readYaml, parseFrontmatter, fmtErrors } from '../../../../scripts/lib.mjs';
import { CliError, EXIT, schemas } from '../core.mjs';

const SECTIONS = ['When to use', 'Inputs', 'Procedure', 'Guardrails', 'Tools', 'Failure handling', 'Sample', 'Acceptance test'];

export default {
  name: 'skill validate',
  summary: 'validate one skill directory (capability.yaml schema, SKILL.md frontmatter + required sections)',
  usage: 'eba skill validate <path-to-skill-dir>',
  positionals: 1,
  options: {},
  async run({ args, out }) {
    const dir = path.resolve(args[0]);
    if (!fs.existsSync(path.join(dir, 'SKILL.md'))) throw new CliError(`${dir}/SKILL.md not found`, EXIT.VALIDATION);
    const errors = [];
    const capFile = path.join(dir, 'capability.yaml');
    let cap = null;
    if (!fs.existsSync(capFile)) errors.push('capability.yaml missing');
    else {
      try { cap = readYaml(capFile); } catch (e) { errors.push(`capability.yaml: ${e.message}`); }
      if (cap && !schemas().capability(cap)) errors.push(`capability.yaml schema: ${fmtErrors(schemas().capability.errors)}`);
    }
    let fm = null; let body = '';
    try { ({ data: fm, body } = parseFrontmatter(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8'), 'SKILL.md')); } catch (e) { errors.push(e.message); }
    if (fm) {
      const extra = Object.keys(fm).filter((k) => !['name', 'description'].includes(k));
      if (extra.length) errors.push(`SKILL.md frontmatter has extra keys: ${extra.join(', ')}`);
      if (fm.name !== path.basename(dir)) errors.push(`frontmatter name "${fm.name}" != directory "${path.basename(dir)}"`);
      if (cap && cap.name !== fm.name) errors.push(`capability.name "${cap.name}" != frontmatter name`);
      if (typeof fm.description !== 'string' || !fm.description || fm.description.length > 1024) errors.push('description must be 1..1024 chars');
      const h2 = [...body.matchAll(/^## (.+)$/gm)].map((m) => m[1].trim());
      let last = -1;
      for (const s of SECTIONS) { const i = h2.indexOf(s); if (i < 0) errors.push(`missing section "## ${s}"`); else if (i < last) errors.push(`section "## ${s}" out of order`); else last = i; }
    }
    for (const e of errors) out.line(`  error: ${e}`);
    out.line(errors.length ? `invalid: ${path.relative(ROOT, dir) || dir}` : `valid: ${path.relative(ROOT, dir) || dir}`);
    return { exitCode: errors.length ? 1 : 0, path: dir, errors };
  },
};
