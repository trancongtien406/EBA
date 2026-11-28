// Workflow definitions: load workflows/*.yaml, pin a content-addressed definitionVersion, validate against tool manifests.
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { canonicalJson, sha256 } from './util.mjs';

export function loadWorkflowFile(file) { return YAML.parse(fs.readFileSync(file, 'utf8')); }
export function loadWorkflowDir(dir) {
  return fs.readdirSync(dir).filter((n) => n.endsWith('.yaml')).sort().map((n) => loadWorkflowFile(path.join(dir, n)));
}
export const digestOf = (spec) => sha256(canonicalJson(spec));
/** `<spec.version>+<first 8 hex of the content digest>`: changing a spec without bumping `version` still yields a NEW definitionVersion. */
export const definitionVersionOf = (spec) => `${spec.version}+${digestOf(spec).slice(0, 8)}`;

export function validateDefinition(spec, manifests = null) {
  const errs = [];
  if (!spec || typeof spec !== 'object') return ['spec must be an object'];
  if (!spec.id) errs.push('missing id'); if (!spec.version) errs.push('missing version');
  if (!Array.isArray(spec.steps) || !spec.steps.length) return [...errs, 'steps must be a non-empty array'];
  const ids = new Set();
  for (const s of spec.steps) {
    if (!s.id) { errs.push('step without id'); continue; }
    if (ids.has(s.id)) errs.push(`duplicate step id ${s.id}`); ids.add(s.id);
    if (s.tool && manifests && !(manifests instanceof Map ? manifests.has(s.tool) : manifests[s.tool])) errs.push(`step ${s.id}: unknown tool ${s.tool}`);
  }
  return errs;
}
/** Steps by id, plus the default linear path (all steps in file order). */
export function indexDefinition(spec) {
  const byId = Object.fromEntries(spec.steps.map((s) => [s.id, s]));
  return { spec, byId, order: spec.steps.map((s) => s.id) };
}
