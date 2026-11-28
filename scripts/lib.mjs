// Shared helpers for EBA scripts. Dependency-light: only `yaml` and `ajv`.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import Ajv2020 from 'ajv/dist/2020.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
export const abs = (...p) => path.join(ROOT, ...p);
export const exists = (p) => fs.existsSync(p);

/** Parse YAML safely: no custom tags, duplicate keys are errors. */
export function parseYaml(text, file = '<yaml>') {
  const doc = YAML.parseDocument(text, { uniqueKeys: true, schema: 'core' });
  if (doc.errors.length) throw new Error(`${file}: ${doc.errors.map((e) => e.message).join('; ')}`);
  return doc.toJS();
}
export const readYaml = (p) => parseYaml(fs.readFileSync(p, 'utf8'), rel(p));
export const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

/** Split `---\nyaml\n---\nbody` markdown. */
export function parseFrontmatter(text, file = '<md>') {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) throw new Error(`${file}: missing YAML frontmatter`);
  return { data: parseYaml(m[1], file), body: m[2] };
}

/** List files recursively (sorted, deterministic). Symlinks are reported, never followed. */
export function walk(dir, { includeSymlinks = true } = {}) {
  const out = [];
  if (!exists(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = path.join(dir, e.name);
    if (e.isSymbolicLink()) { if (includeSymlinks) out.push(p); continue; }
    if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== '.git' && e.name !== '.sources' && e.name !== '.sandbox') out.push(...walk(p, { includeSymlinks })); }
    else out.push(p);
  }
  return out;
}

/** Deterministic sha256 over relative file paths + bytes of a directory. */
export function digestDir(dir) {
  const h = crypto.createHash('sha256');
  for (const f of walk(dir)) {
    h.update(path.relative(dir, f).split(path.sep).join('/')); h.update('\0');
    h.update(fs.readFileSync(f)); h.update('\0');
  }
  return 'sha256:' + h.digest('hex');
}
export const digestFile = (f) => 'sha256:' + crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

export function makeAjv() {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const compiled = {};
  for (const f of fs.readdirSync(abs('schemas')).filter((n) => n.endsWith('.schema.json'))) {
    compiled[f.replace('.schema.json', '')] = ajv.compile(readJson(abs('schemas', f)));
  }
  return compiled;
}
export const fmtErrors = (errs) => (errs || []).map((e) => `${e.instancePath || '/'} ${e.message}${e.params && e.params.additionalProperty ? ` (${e.params.additionalProperty})` : ''}`).join('; ');

/** Discover every manifest in the repo. */
export function discover() {
  const g = (dir, pred) => walk(abs(dir)).filter(pred);
  return {
    capabilities: g('skills', (p) => p.endsWith('/capability.yaml')),
    agents: g('agents', (p) => p.endsWith('.md') && !/README\.md$/.test(p)),
    tools: g('connectors/manifests', (p) => p.endsWith('.yaml')),
    packs: g('industry-packs', (p) => p.endsWith('/manifest.yaml') && path.dirname(p).split(path.sep).length === abs('industry-packs').split(path.sep).length + 1),
    workflows: g('workflows', (p) => p.endsWith('.yaml')),
    evalCases: g('evaluations/cases', (p) => /\/T\d{2}\.yaml$/.test(p)),
    policies: g('policies', (p) => p.endsWith('.yaml')),
  };
}
