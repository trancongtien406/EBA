#!/usr/bin/env node
// Build registry/{skills,agents,tools}.json from manifests. Generated files must not be edited by hand.
// Deterministic (no timestamps). `--check` fails if the committed index is stale.
import fs from 'node:fs';
import { ROOT, abs, rel, readYaml, parseFrontmatter, discover, digestDir, digestFile } from './lib.mjs';
import path from 'node:path';

const check = process.argv.includes('--check');
const d = discover();
const byId = (a, b) => a.id.localeCompare(b.id);

const skills = d.capabilities.map((f) => {
  const c = readYaml(f);
  const dir = path.dirname(f);
  return {
    id: c.id, version: c.version, name: c.name, layer: c.layer, capability_group: c.capability_group,
    department: c.department, industry: c.industry, roles: c.roles, risk_level: c.risk_level,
    status: c.status, skill_path: rel(dir), dependency_skills: c.dependency_skills, required_tools: c.required_tools,
    eval_suite: c.eval_suite, provenance: c.provenance, locales: c.locales, content_digest: digestDir(dir),
  };
}).sort(byId);

const agents = d.agents.map((f) => {
  const { data } = parseFrontmatter(fs.readFileSync(f, 'utf8'), rel(f));
  return { id: data.id, kind: data.kind, role: data.role, risk: data.risk, status: data.status, path: rel(f),
    skill_refs: data.skill_refs, tool_allowlist: data.tool_allowlist, content_digest: digestFile(f) };
}).sort(byId);

const tools = d.tools.map((f) => {
  const t = readYaml(f);
  return { id: t.id, version: t.version, transport: t.transport, provider: t.provider, port: t.port, method: t.method,
    side_effect: t.side_effect, risk_level: t.risk_level, status: t.status, live_writes_locked: t.live_writes_locked,
    path: rel(f), content_digest: digestFile(f) };
}).sort(byId);

const outputs = {
  'registry/skills.json': { _generated: 'by scripts/build-registry.mjs — do not edit', skills },
  'registry/agents.json': { _generated: 'by scripts/build-registry.mjs — do not edit', agents },
  'registry/tools.json': { _generated: 'by scripts/build-registry.mjs — do not edit', tools },
};
let stale = false;
for (const [file, obj] of Object.entries(outputs)) {
  const text = JSON.stringify(obj, null, 2) + '\n';
  const p = abs(file);
  if (check) {
    if (!fs.existsSync(p) || fs.readFileSync(p, 'utf8') !== text) { console.error(`STALE: ${file} (run npm run registry:build)`); stale = true; }
  } else { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); console.log(`wrote ${file} (${Object.values(obj)[1].length} entries)`); }
}
if (check) { if (stale) process.exit(1); console.log('registry index up to date'); }
