#!/usr/bin/env node
// EBA V0.1 validator: schemas, references, IDs, duplicates, missing files, provenance, secrets, path safety.
// Exit 0 = valid, 1 = validation errors. Never executes anything from the repo content.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, abs, rel, readYaml, readJson, parseFrontmatter, discover, walk, makeAjv, fmtErrors, exists } from './lib.mjs';

const errors = []; const warnings = [];
const err = (f, m) => errors.push(`${f}: ${m}`);
const warn = (f, m) => warnings.push(`${f}: ${m}`);
const schema = makeAjv();
const d = discover();
const safeLoad = (f, fn) => { try { return fn(); } catch (e) { err(rel(f), `parse error: ${e.message}`); return null; } };
const ok = (name, data, f) => { if (!schema[name](data)) { err(rel(f), `schema(${name}): ${fmtErrors(schema[name].errors)}`); return false; } return true; };

// ---- path safety: no symlinks anywhere, no traversal in manifest paths
for (const f of walk(ROOT)) { if (fs.lstatSync(f).isSymbolicLink()) err(rel(f), 'symlink not allowed (path-escape risk)'); }
const safeRel = (f, p) => { if (typeof p !== 'string' || path.isAbsolute(p) || p.split('/').includes('..')) { err(rel(f), `unsafe path "${p}"`); return false; } return true; };

// ---- sources
const sources = readJson(abs('registry/sources.json'));
ok('source', sources, abs('registry/sources.json'));
const sourceIds = new Set([...sources.repos, ...sources.source_audit, ...sources.connectors].map((s) => s.id));
const dup = (arr, f, what) => { const s = new Set(); for (const x of arr) { if (s.has(x)) err(f, `duplicate ${what} "${x}"`); s.add(x); } };
dup([...sources.repos, ...sources.source_audit, ...sources.connectors].map((s) => s.id), 'registry/sources.json', 'source id');

// ---- tools
const tools = new Map();
for (const f of d.tools) {
  const t = safeLoad(f, () => readYaml(f)); if (!t || !ok('tool', t, f)) continue;
  if (tools.has(t.id)) err(rel(f), `duplicate tool id ${t.id}`); tools.set(t.id, t);
  if (t.live_writes_locked !== true) err(rel(f), 'live_writes_locked must be true in V0.1');
  if (t.transport !== 'mock' && t.status === 'mock') err(rel(f), 'status mock requires transport mock');
  if (['write', 'financial', 'external-message'].includes(t.side_effect) && !t.idempotency.required) err(rel(f), 'side-effect tools must require idempotency');
  if (['financial'].includes(t.side_effect) && !['R3', 'R4'].includes(t.risk_level)) err(rel(f), 'financial tools must be R3/R4');
}

// ---- capabilities / skills
const caps = new Map();
for (const f of d.capabilities) {
  const dir = path.dirname(f);
  const c = safeLoad(f, () => readYaml(f)); if (!c || !ok('capability', c, f)) continue;
  if (caps.has(c.id)) err(rel(f), `duplicate capability id ${c.id}`); caps.set(c.id, c);
  if (!safeRel(f, c.skill_path)) continue;
  if (c.skill_path !== rel(dir)) err(rel(f), `skill_path "${c.skill_path}" != directory "${rel(dir)}"`);
  if (path.basename(dir) !== c.name) err(rel(f), `name "${c.name}" != directory name`);
  if (path.basename(path.dirname(dir)) !== c.layer) err(rel(f), `layer "${c.layer}" != parent directory`);
  const md = path.join(dir, 'SKILL.md');
  if (!exists(md)) { err(rel(f), 'missing SKILL.md'); continue; }
  const fm = safeLoad(md, () => parseFrontmatter(fs.readFileSync(md, 'utf8'), rel(md)));
  if (fm) {
    const { data, body } = fm;
    if (data.name !== c.name) err(rel(md), `frontmatter name "${data.name}" != capability name "${c.name}"`);
    if (typeof data.description !== 'string' || !data.description.length || data.description.length > 1024) err(rel(md), 'frontmatter description required, <=1024 chars');
    for (const k of Object.keys(data)) if (!['name', 'description', 'license', 'compatibility', 'metadata', 'allowed-tools'].includes(k)) err(rel(md), `unexpected frontmatter key "${k}" (EBA metadata belongs in capability.yaml)`);
    for (const h of ['## When to use', '## Inputs', '## Procedure', '## Guardrails', '## Tools', '## Failure handling', '## Sample', '## Acceptance test']) if (!body.includes(h)) err(rel(md), `missing section "${h}"`);
    { const n = body.split('\n').length; if (n > 500) warn(rel(md), 'SKILL.md over 500 lines; move detail to references/'); else if (n < 50) warn(rel(md), `SKILL.md only ${n} lines (contract: 60-150)`); }
  }
  const p = c.provenance;
  if (p.kind === 'adapted' && (p.source_commit === 'n/a' || /unpinned/.test(p.source_commit) || /unverified|unknown/i.test(p.license)) && !['quarantined', 'discovered'].includes(c.status)) err(rel(f), 'adapted skill without pinned commit + known license must be quarantined/discovered');
  if (p.kind === 'adapted') {
    if (!/^[0-9a-f]{40}$/.test(p.source_commit)) err(rel(f), 'adapted skill requires full 40-hex source_commit');
    if (!/^https:\/\/github\.com\/.+\/blob\/[0-9a-f]{40}\//.test(p.source_url)) err(rel(f), 'adapted skill requires source_url blob URL at pinned SHA');
    if (!(p.inspired_by || []).length) err(rel(f), 'adapted skill requires inspired_by');
    const known = (sources.repos || []).filter((r) => (p.inspired_by || []).includes(r.id));
    if (known.length && !known.some((r) => r.commit_sha === p.source_commit || p.source_url.includes(r.commit_sha))) warn(rel(f), 'source_commit differs from pin in registry/sources.json');
  }
  if (['approved', 'published'].includes(c.status) && /unknown|unverified/i.test(p.license)) err(rel(f), 'approved/published requires known license');
  for (const s of p.inspired_by || []) if (!sourceIds.has(s)) err(rel(f), `inspired_by "${s}" not in registry/sources.json`);
  if (p.kind === 'original' && p.evidence !== 'E0' && !(p.inspired_by || []).length) warn(rel(f), `original with evidence ${p.evidence} but no inspired_by`);
  if (c.risk_level === 'R4' && c.approval_policy !== 'forbidden') err(rel(f), 'R4 must have approval_policy forbidden');
  if (c.risk_level === 'R3' && !['specific'].includes(c.approval_policy)) err(rel(f), 'R3 requires approval_policy specific');
  for (const sub of walk(dir)) {
    const r = path.relative(dir, sub);
    if (/^scripts\//.test(r)) warn(rel(sub), 'bundled script: never executed automatically; review before use');
    if (fs.statSync(sub).size > 512 * 1024) err(rel(sub), 'file > 512KB');
  }
}
for (const c of caps.values()) {
  for (const dep of c.dependency_skills) if (!caps.has(dep)) err(c.skill_path, `dependency_skills: unknown ${dep}`);
  for (const t of c.required_tools) if (!tools.has(t)) err(c.skill_path, `required_tools: unknown tool ${t}`);
}
// cycle detection
const visiting = new Set(), done = new Set();
const dfs = (id, trail) => { if (done.has(id)) return; if (visiting.has(id)) { err('registry', `dependency cycle: ${[...trail, id].join(' -> ')}`); return; } visiting.add(id); for (const x of caps.get(id)?.dependency_skills || []) if (caps.has(x)) dfs(x, [...trail, id]); visiting.delete(id); done.add(id); };
for (const id of caps.keys()) dfs(id, []);

// ---- eval cases
const evalCases = new Map();
for (const f of d.evalCases) {
  const e = safeLoad(f, () => readYaml(f)); if (!e || !ok('eval-case', e, f)) continue;
  if (path.basename(f, '.yaml') !== e.id) err(rel(f), 'filename must equal id');
  evalCases.set(e.id, e);
  for (const k of ['fixture', 'implemented_by']) { if (safeRel(f, e[k]) && !exists(abs(e[k]))) err(rel(f), `${k} path missing: ${e[k]}`); }
  for (const t of e.allowedTools) if (!tools.has(t)) err(rel(f), `allowedTools: unknown tool ${t}`);
  for (const c of e.capability_refs) if (!caps.has(c)) err(rel(f), `capability_refs: unknown ${c}`);
}
for (const c of caps.values()) for (const t of c.eval_suite) if (!evalCases.has(t)) err(c.skill_path, `eval_suite: unknown eval ${t}`);

// ---- agents
const agents = new Map();
for (const f of d.agents) {
  const fm = safeLoad(f, () => parseFrontmatter(fs.readFileSync(f, 'utf8'), rel(f))); if (!fm || !ok('agent', fm.data, f)) continue;
  const a = fm.data;
  if (agents.has(a.id)) err(rel(f), `duplicate agent id ${a.id}`); agents.set(a.id, a);
  if (path.basename(f, '.md') !== a.id) err(rel(f), 'filename must equal id');
  if (path.basename(path.dirname(f)) !== a.kind) err(rel(f), `kind "${a.kind}" != directory`);
  if (a.kind === 'development' && a.credentials_access !== 'none') err(rel(f), 'development agents must have credentials_access none');
  if (a.kind === 'development' && a.tool_allowlist.length) err(rel(f), 'development agents must not be allowed business tools');
  if (a.risk === 'R4') err(rel(f), 'agent risk must not be R4');
  if (a.kind === 'business' && ['R3'].includes(a.risk)) warn(rel(f), 'business agent with autonomous R3 — confirm approval path');
  for (const s of a.skill_refs) if (!caps.has(s)) err(rel(f), `skill_refs: unknown capability ${s}`);
  for (const t of a.tool_allowlist) if (!tools.has(t)) err(rel(f), `tool_allowlist: unknown tool ${t}`);
  if (fm.body.trim().length < 200) err(rel(f), 'instructions body too short (<200 chars)');
}

// ---- workflows
const workflows = new Map();
for (const f of d.workflows) {
  const w = safeLoad(f, () => readYaml(f)); if (!w || !ok('workflow', w, f)) continue;
  workflows.set(rel(f), w);
  const ids = new Set();
  for (const s of w.steps) {
    if (ids.has(s.id)) err(rel(f), `duplicate step id ${s.id}`); ids.add(s.id);
    if (!agents.has(s.actor)) err(rel(f), `step ${s.id}: unknown actor ${s.actor}`);
    if (s.capability && !caps.has(s.capability)) err(rel(f), `step ${s.id}: unknown capability ${s.capability}`);
    if (s.tool && !tools.has(s.tool)) err(rel(f), `step ${s.id}: unknown tool ${s.tool}`);
    const tl = s.tool && tools.get(s.tool);
    if (tl && ['R3'].includes(tl.risk_level) && !['specific', 'owner'].includes(s.approval)) err(rel(f), `step ${s.id}: R3 tool needs approval`);
    if (tl && ['write', 'financial', 'external-message'].includes(tl.side_effect) && !s.verify) err(rel(f), `step ${s.id}: write step needs verify`);
  }
}

// ---- packs
for (const f of d.packs) {
  const p = safeLoad(f, () => readYaml(f)); if (!p || !ok('pack', p, f)) continue;
  for (const dep of p.dependencies.skills) {
    const c = caps.get(dep.id); if (!c) { err(rel(f), `dependency skill missing: ${dep.id}`); continue; }
    if (!['reviewed', 'approved', 'published'].includes(c.status)) err(rel(f), `dependency ${dep.id} status ${c.status} not usable in a pack`);
  }
  for (const c of p.capabilities) if (!caps.has(c)) err(rel(f), `capability missing: ${c}`);
  for (const r of p.roles) if (!agents.has(r)) err(rel(f), `role (agent) missing: ${r}`);
  for (const t of p.tools) if (!tools.has(t)) err(rel(f), `tool missing: ${t}`);
  for (const w of p.workflows) if (safeRel(f, w) && !exists(abs(w))) err(rel(f), `workflow missing: ${w}`);
  for (const x of p.fixtures) if (safeRel(f, x) && !exists(abs(x))) err(rel(f), `fixture missing: ${x}`);
  for (const t of p.evals) if (!evalCases.has(t)) err(rel(f), `eval missing: ${t}`);
  for (const c of p.capabilities) { const cap = caps.get(c); if (cap) for (const t of cap.required_tools) if (!p.tools.includes(t)) err(rel(f), `capability ${c} needs tool ${t} not listed in pack.tools`); }
}

// ---- provider connectors
for (const f of walk(abs('connectors/providers')).filter((x) => x.endsWith('/connector.yaml'))) {
  const c = safeLoad(f, () => readYaml(f)); if (!c || !ok('connector', c, f)) continue;
  if (path.basename(path.dirname(f)) !== c.providerId) err(rel(f), 'providerId must equal directory name');
  for (const t of c.supportedTools) if (!tools.has(t)) err(rel(f), `supportedTools: unknown tool ${t}`);
  if (c.mode === 'live') err(rel(f), 'mode live not allowed before acceptance');
  if (/agpl/i.test(c.licenseTerms) && !/contract/i.test(c.licenseTerms)) err(rel(f), 'AGPL provider must be marked contract-only in licenseTerms');
  for (const need of ['adapter.mjs', 'README.md']) if (!exists(path.join(path.dirname(f), need))) err(rel(f), `missing ${need}`);
}

// ---- business workspaces
for (const f of walk(abs('businesses')).filter((x) => x.endsWith('/business.yaml'))) {
  const b = safeLoad(f, () => readYaml(f)); if (!b || !ok('business', b, f)) continue;
  for (const p of b.packs) if (!exists(abs('industry-packs', p, 'manifest.yaml'))) err(rel(f), `pack missing: ${p}`);
  for (const pr of b.agent_profiles) for (const r of pr.roles) if (!agents.has(r)) err(rel(f), `profile ${pr.id}: unknown agent ${r}`);
}

// ---- policies
for (const f of d.policies) {
  const p = safeLoad(f, () => readYaml(f)); if (!p) continue;
  for (const k of ['id', 'version', 'kind']) if (!p[k]) err(rel(f), `policy missing "${k}"`);
}
if (!exists(abs('policies/default-deny.yaml'))) err('policies', 'missing default-deny.yaml');

// ---- secret scan (content), only high-confidence patterns
const SECRET = [/AKIA[0-9A-Z]{16}/, /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/, /sk-[A-Za-z0-9]{32,}/, /ghp_[A-Za-z0-9]{36}/, /xox[bap]-[A-Za-z0-9-]{10,}/, /AIza[0-9A-Za-z_-]{35}/];
for (const f of walk(ROOT)) {
  if (/(\.png|\.jpg|\.xlsx|package-lock\.json)$/.test(f)) continue;
  const txt = fs.readFileSync(f, 'utf8');
  for (const re of SECRET) if (re.test(txt)) err(rel(f), `possible secret matches ${re}`);
}
// ---- generated registry must exist
for (const g of ['skills', 'agents', 'tools']) if (!exists(abs(`registry/${g}.json`))) err('registry', `${g}.json missing — run npm run registry:build`);

for (const w of warnings) console.warn('WARN  ' + w);
if (errors.length) { for (const e of errors) console.error('ERROR ' + e); console.error(`\nFAILED: ${errors.length} error(s), ${warnings.length} warning(s)`); process.exit(1); }
console.log(`OK: ${caps.size} capabilities, ${agents.size} agents, ${tools.size} tools, ${d.packs.length} pack(s), ${workflows.size} workflow(s), ${evalCases.size} eval case(s); ${warnings.length} warning(s)`);
