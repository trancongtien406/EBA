#!/usr/bin/env node
// EBA SBOM generator (V1.0 prep, B10; master doc ch.11 "SBOM"; docs/PROVENANCE-POLICY.md muc 5.5).
// Emits a CycloneDX 1.5-shaped JSON document (own minimal implementation; not validated against the official
// JSON schema in this repo: shape checks live in validateSbomShape + tests/security/sbom.test.mjs).
//
// Components:
//   - npm packages from package-lock.json (purl, SHA-512 from lock integrity, license when the lock has it)
//   - every capability (skill), agent, tool manifest, workflow, industry pack and provider connector, with the
//     content digest used by the registry (registry/*.json content_digest) or the same algorithm for the rest
//   - adapted upstream sources (repo URL, pinned commit, license) that capabilities declare in provenance
// Deterministic: no wall-clock time (set SOURCE_DATE_EPOCH to stamp metadata.timestamp), sorted output, serial number
// derived from content.
//
//   node scripts/sbom.mjs [--out dist/sbom.cdx.json] [--stdout] [--check]
// --check validates shape and that the registry is the source (exit 1 on problems); never writes with --stdout/--check.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ROOT as LIB_ROOT, digestDir, digestFile, walk } from './lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..');
export const SPEC_VERSION = '1.5';

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const hexOf = (digest) => String(digest).replace(/^sha256:/, '');
const readJson = (root, rel) => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
const maybeJson = (root, rel, d) => { try { return readJson(root, rel); } catch { return d; } };
const byRef = (a, b) => (a['bom-ref'] < b['bom-ref'] ? -1 : a['bom-ref'] > b['bom-ref'] ? 1 : 0);

function licenseEntry(l) {
  if (!l || /^(unverified|unknown|n\/a|none)$/i.test(l)) return [{ license: { name: l ? `${l} (unverified)` : 'NOASSERTION' } }];
  if (/^LicenseRef-/.test(l)) return [{ license: { name: l } }];
  if (/\s(?:AND|OR|WITH)\s/.test(l)) return [{ expression: l }];
  return [{ license: { id: l } }];
}
const purlNpm = (name, version) => `pkg:npm/${name.startsWith('@') ? '%40' + name.slice(1) : name}@${version}`;
const prop = (name, value) => ({ name, value: String(value) });

/** `https://github.com/<owner>/<repo>/blob/<sha>/<path>` -> {owner, repo, url, sha}. */
export function parseSourceUrl(u) {
  const m = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/(?:blob|tree)\/([^/]+)\//.exec(u || '');
  return m ? { owner: m[1], repo: m[2], url: `https://github.com/${m[1]}/${m[2]}`, ref: m[3] } : null;
}

export function buildSbom({ root = ROOT, timestamp = process.env.SOURCE_DATE_EPOCH ? new Date(Number(process.env.SOURCE_DATE_EPOCH) * 1000).toISOString() : undefined } = {}) {
  const pkg = readJson(root, 'package.json');
  const lock = maybeJson(root, 'package-lock.json', { packages: {} });
  const skills = maybeJson(root, 'registry/skills.json', { skills: [] }).skills;
  const agents = maybeJson(root, 'registry/agents.json', { agents: [] }).agents;
  const tools = maybeJson(root, 'registry/tools.json', { tools: [] }).tools;
  const sources = maybeJson(root, 'registry/sources.json', { repos: [] });
  const components = []; const deps = new Map();
  const addDep = (ref, on) => { if (!deps.has(ref)) deps.set(ref, new Set()); if (on) deps.get(ref).add(on); };
  const rootRef = `eba:root:${pkg.name}@${pkg.version}`;
  addDep(rootRef);

  // npm -------------------------------------------------------------------------------------------
  const topLevel = new Set([...Object.keys(pkg.dependencies || {}), ...Object.keys(pkg.devDependencies || {})]);
  for (const [p, v] of Object.entries(lock.packages || {})) {
    if (!p || !v.version) continue;
    const name = p.split('node_modules/').pop();
    const ref = purlNpm(name, v.version);
    const c = { type: 'library', 'bom-ref': ref, name, version: v.version, purl: ref, scope: v.dev || v.optional ? 'optional' : 'required' };
    if (v.integrity && /^sha512-/.test(v.integrity)) c.hashes = [{ alg: 'SHA-512', content: Buffer.from(v.integrity.slice(7), 'base64').toString('hex') }];
    if (v.license) c.licenses = licenseEntry(typeof v.license === 'string' ? v.license : v.license.type);
    if (v.resolved) c.externalReferences = [{ type: 'distribution', url: v.resolved }];
    if (v.dev) c.properties = [prop('npm:dev', 'true')];
    components.push(c);
    addDep(ref);
    if (!p.slice(0, p.lastIndexOf('node_modules/')).includes('node_modules/') && topLevel.has(name)) addDep(rootRef, ref);
    for (const d of Object.keys({ ...(v.dependencies || {}), ...(v.optionalDependencies || {}) })) {
      const dep = lock.packages[`${p}/node_modules/${d}`] || lock.packages[`node_modules/${d}`];
      if (dep?.version) addDep(ref, purlNpm(d, dep.version));
    }
  }

  // adapted sources -------------------------------------------------------------------------------
  const repoByUrl = new Map((sources.repos || []).map((r) => [String(r.url).toLowerCase(), r]));
  const srcRefs = new Map();
  const srcRef = (u, sha, license) => {
    const s = parseSourceUrl(u);
    if (!s) return null;
    const key = `${s.owner}/${s.repo}@${sha}`;
    if (!srcRefs.has(key)) {
      const reg = repoByUrl.get(s.url.toLowerCase());
      const ref = `pkg:github/${s.owner}/${s.repo}@${sha}`;
      const c = {
        type: 'data', 'bom-ref': ref, group: 'upstream-source', name: `${s.owner}/${s.repo}`, version: sha, purl: ref,
        description: 'Adapted upstream content (read-only, pinned commit). Not a runtime dependency.',
        licenses: licenseEntry(license),
        externalReferences: [{ type: 'vcs', url: s.url }],
        properties: [prop('eba:pinned-commit', sha), prop('eba:registry-id', reg?.id || 'n/a'), prop('eba:registry-license', reg?.license || 'n/a'), prop('eba:evidence', reg?.evidence || 'n/a')],
      };
      srcRefs.set(key, c); addDep(ref);
    }
    return srcRefs.get(key)['bom-ref'];
  };

  // capabilities / agents / tools -------------------------------------------------------------------
  for (const s of skills) {
    const ref = `eba:capability:${s.id}@${s.version}`;
    const pv = s.provenance || {};
    const c = {
      type: 'data', 'bom-ref': ref, group: 'eba.capability', name: s.id, version: String(s.version), licenses: licenseEntry(pv.license),
      hashes: [{ alg: 'SHA-256', content: hexOf(s.content_digest) }],
      properties: [prop('eba:layer', s.layer), prop('eba:risk', s.risk_level), prop('eba:status', s.status), prop('eba:provenance', pv.kind), prop('eba:evidence', pv.evidence), prop('eba:path', s.skill_path)],
    };
    if (pv.kind === 'adapted') {
      c.properties.push(prop('eba:source-commit', pv.source_commit), prop('eba:source-url', pv.source_url));
      const sr = srcRef(pv.source_url, pv.source_commit, pv.license);
      if (sr) addDep(ref, sr);
    }
    components.push(c); addDep(rootRef, ref);
  }
  for (const a of agents) {
    const ref = `eba:agent:${a.id}`;
    components.push({ type: 'data', 'bom-ref': ref, group: 'eba.agent', name: a.id, version: '0', hashes: [{ alg: 'SHA-256', content: hexOf(a.content_digest) }], properties: [prop('eba:kind', a.kind), prop('eba:risk', a.risk), prop('eba:status', a.status), prop('eba:path', a.path)] });
    addDep(rootRef, ref);
  }
  for (const t of tools) {
    const ref = `eba:tool:${t.id}@${t.version}`;
    components.push({ type: 'data', 'bom-ref': ref, group: 'eba.tool', name: t.id, version: String(t.version), hashes: [{ alg: 'SHA-256', content: hexOf(t.content_digest) }], properties: [prop('eba:transport', t.transport), prop('eba:side-effect', t.side_effect), prop('eba:risk', t.risk_level), prop('eba:live-writes-locked', t.live_writes_locked), prop('eba:path', t.path)] });
    addDep(rootRef, ref);
  }
  const dirsOf = (rel, filt) => { const d = path.join(root, rel); return fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory() && filt(e.name)).map((e) => e.name).sort() : []; };
  for (const n of dirsOf('industry-packs', () => true)) {
    const ref = `eba:pack:${n}`;
    components.push({ type: 'data', 'bom-ref': ref, group: 'eba.pack', name: n, version: '0', hashes: [{ alg: 'SHA-256', content: hexOf(digestDir(path.join(root, 'industry-packs', n))) }], properties: [prop('eba:path', `industry-packs/${n}`)] });
    addDep(rootRef, ref);
  }
  for (const n of dirsOf('connectors/providers', (x) => !x.startsWith('_'))) {
    const ref = `eba:provider:${n}`;
    components.push({ type: 'data', 'bom-ref': ref, group: 'eba.provider-connector', name: n, version: '0', hashes: [{ alg: 'SHA-256', content: hexOf(digestDir(path.join(root, 'connectors/providers', n))) }], properties: [prop('eba:path', `connectors/providers/${n}`), prop('eba:mode', 'recorded-fixture; live writes locked')] });
    addDep(rootRef, ref);
  }
  const wf = path.join(root, 'workflows');
  if (fs.existsSync(wf)) for (const f of walk(wf).filter((x) => x.endsWith('.yaml'))) {
    const rel = path.relative(root, f).split(path.sep).join('/');
    const ref = `eba:workflow:${rel}`;
    components.push({ type: 'data', 'bom-ref': ref, group: 'eba.workflow', name: rel, version: '0', hashes: [{ alg: 'SHA-256', content: hexOf(digestFile(f)) }] });
    addDep(rootRef, ref);
  }
  components.push(...srcRefs.values());
  components.sort(byRef);

  const dependencies = [...deps.entries()].map(([ref, on]) => ({ ref, dependsOn: [...on].sort() })).sort((a, b) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0));
  const digestOfParts = sha256(JSON.stringify({ components, dependencies }));
  const serial = `urn:uuid:${digestOfParts.slice(0, 8)}-${digestOfParts.slice(8, 12)}-5${digestOfParts.slice(13, 16)}-a${digestOfParts.slice(17, 20)}-${digestOfParts.slice(20, 32)}`;
  return {
    bomFormat: 'CycloneDX', specVersion: SPEC_VERSION, serialNumber: serial, version: 1,
    metadata: {
      ...(timestamp ? { timestamp } : {}),
      tools: { components: [{ type: 'application', name: 'eba-sbom', version: '1.0.0', description: 'scripts/sbom.mjs (own minimal CycloneDX 1.5 emitter)' }] },
      component: { type: 'application', 'bom-ref': rootRef, name: pkg.name, version: pkg.version, description: pkg.description, licenses: [{ license: { name: 'LicenseRef-EBA-Proprietary' } }] },
      properties: [prop('eba:content-digest', digestOfParts), prop('eba:note', 'private local use; capability components use registry content digests; adapted sources are read-only references')],
    },
    components, dependencies,
  };
}

/** Structural checks for what this emitter promises. Returns a list of problems (empty = OK). */
export function validateSbomShape(b) {
  const p = [];
  if (b.bomFormat !== 'CycloneDX') p.push('bomFormat must be CycloneDX');
  if (b.specVersion !== '1.5') p.push('specVersion must be 1.5');
  if (!/^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(b.serialNumber || '')) p.push('serialNumber must be urn:uuid');
  if (!Number.isInteger(b.version) || b.version < 1) p.push('version must be a positive integer');
  if (!b.metadata?.component?.name) p.push('metadata.component.name missing');
  const refs = new Set(); const types = new Set(['application', 'framework', 'library', 'container', 'platform', 'operating-system', 'device', 'device-driver', 'firmware', 'file', 'machine-learning-model', 'data']);
  for (const c of [b.metadata?.component, ...(b.components || [])]) {
    if (!c) continue;
    if (!types.has(c.type)) p.push(`bad component type ${c.type} (${c.name})`);
    if (!c.name) p.push('component without name');
    if (!c['bom-ref']) p.push(`component ${c.name} without bom-ref`);
    else if (refs.has(c['bom-ref'])) p.push(`duplicate bom-ref ${c['bom-ref']}`);
    else refs.add(c['bom-ref']);
    for (const h of c.hashes || []) {
      if (!['SHA-256', 'SHA-512'].includes(h.alg)) p.push(`${c.name}: bad hash alg ${h.alg}`);
      if (!new RegExp(`^[0-9a-f]{${h.alg === 'SHA-256' ? 64 : 128}}$`).test(h.content)) p.push(`${c.name}: malformed ${h.alg}`);
    }
    if (c.purl && !/^pkg:[a-z]+\/[^@]+@.+$/.test(c.purl)) p.push(`${c.name}: malformed purl`);
  }
  for (const d of b.dependencies || []) {
    if (!refs.has(d.ref)) p.push(`dependency ref not a component: ${d.ref}`);
    for (const x of d.dependsOn || []) if (!refs.has(x)) p.push(`${d.ref} dependsOn unknown ${x}`);
  }
  return p;
}

export function summarize(b) {
  const g = {};
  for (const c of b.components) { const k = c.group || c.type; g[k] = (g[k] || 0) + 1; }
  return g;
}

function main(argv) {
  const a = argv.slice(2);
  let out = path.join(ROOT, 'dist', 'sbom.cdx.json'); let stdout = false; let check = false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--out' && a[i + 1]) out = path.resolve(a[++i]);
    else if (a[i] === '--stdout') stdout = true;
    else if (a[i] === '--check') check = true;
    else { console.error(`unknown argument: ${a[i]}`); return 2; }
  }
  const bom = buildSbom();
  const problems = validateSbomShape(bom);
  if (problems.length) { for (const x of problems) console.error('SBOM problem: ' + x); return 1; }
  const json = JSON.stringify(bom, null, 2) + '\n';
  if (stdout) { process.stdout.write(json); return 0; }
  if (!check) { fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, json); }
  console.log(`${check ? 'SBOM OK (not written)' : `SBOM written: ${path.relative(ROOT, out)}`}: CycloneDX ${bom.specVersion}, ${bom.components.length} components, sha256 ${sha256(json).slice(0, 16)}…`);
  console.log('by group: ' + Object.entries(summarize(bom)).map(([k, v]) => `${k}=${v}`).join(' '));
  return 0;
}
void LIB_ROOT;
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv);
