// Shared CLI plumbing: errors, output, workspace paths, lockfile, dependency resolution.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, abs, readJson, readYaml, digestDir, digestFile, makeAjv, fmtErrors, exists } from '../../../scripts/lib.mjs';
import { EXIT, EXPORTABLE_STATUS, safeTarget } from '../../../scripts/export-lib.mjs';

export { ROOT, EXIT };
export const GENERATOR = 'eba-cli@0.2';
export const LOCK_PATH = '.eba/lock.json';
export const LOCK_PREV_PATH = '.eba/lock.prev.json';

export class CliError extends Error {
  constructor(message, code = EXIT.VALIDATION, details = undefined) { super(message); this.name = 'CliError'; this.exitCode = code; this.details = details; }
}

/** Output sink: text mode prints human lines, json mode collects a single result object. */
export function makeOut({ json, stdout = process.stdout, stderr = process.stderr }) {
  return {
    json,
    line: (s = '') => { if (!json) stdout.write(`${s}\n`); },
    warn: (s) => { if (!json) stderr.write(`warning: ${s}\n`); },
    table(rows, cols) {
      if (json) return;
      const w = cols.map((c) => Math.max(c.length, ...rows.map((r) => String(r[c] ?? '').length)));
      stdout.write(`${cols.map((c, i) => c.padEnd(w[i])).join('  ')}\n`);
      for (const r of rows) stdout.write(`${cols.map((c, i) => String(r[c] ?? '').padEnd(w[i])).join('  ')}\n`);
    },
    result(obj) { if (json) stdout.write(`${JSON.stringify(obj, null, 2)}\n`); },
  };
}

export const workspaceOf = (opts) => path.resolve(opts.global ? (process.env.EBA_HOME || process.env.HOME || ROOT) : (opts.dir || process.cwd()));
const wsFile = (ws, rp) => safeTarget(ws, rp);

let ajvCache;
export const schemas = () => (ajvCache ||= makeAjv());

export function readLock(ws, { required = true } = {}) {
  const p = wsFile(ws, LOCK_PATH);
  if (!fs.existsSync(p)) { if (required) throw new CliError(`no ${LOCK_PATH} in ${ws} (run eba init, then eba install <pack>)`, EXIT.MISSING_DEPENDENCY); return null; }
  let lock;
  try { lock = JSON.parse(fs.readFileSync(p, 'utf8')); } catch { throw new CliError(`${LOCK_PATH} is not valid JSON`, EXIT.VALIDATION); }
  if (!schemas().lock(lock)) throw new CliError(`${LOCK_PATH} violates lock.schema.json: ${fmtErrors(schemas().lock.errors)}`, EXIT.VALIDATION);
  return lock;
}

export function writeAtomic(full, text) {
  fs.mkdirSync(path.dirname(full), { recursive: true });
  const tmp = `${full}.eba-tmp-${process.pid}`;
  fs.writeFileSync(tmp, text); fs.renameSync(tmp, full);
}
export const stableJson = (o) => `${JSON.stringify(o, null, 2)}\n`;

export function writeLock(ws, lock) {
  if (!schemas().lock(lock)) throw new CliError(`refusing to write invalid lock: ${fmtErrors(schemas().lock.errors)}`, EXIT.VALIDATION);
  writeAtomic(wsFile(ws, LOCK_PATH), stableJson(lock));
}

export function loadRegistry() {
  const get = (f, k) => {
    const p = abs('registry', f);
    if (!exists(p)) throw new CliError(`missing registry/${f} (run npm run registry:build)`, EXIT.MISSING_DEPENDENCY);
    return readJson(p)[k] || [];
  };
  return { skills: new Map(get('skills.json', 'skills').map((s) => [s.id, s])), tools: new Map(get('tools.json', 'tools').map((t) => [t.id, t])) };
}

export function listPacks() {
  const dir = abs('industry-packs');
  if (!exists(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && exists(path.join(dir, e.name, 'manifest.yaml'))).map((e) => e.name).sort();
}

export function loadPack(id) {
  if (!/^[a-z0-9-]+$/.test(String(id))) throw new CliError(`invalid pack id "${id}"`, EXIT.VALIDATION);
  const file = abs('industry-packs', id, 'manifest.yaml');
  if (!exists(file)) throw new CliError(`unknown pack "${id}" (available: ${listPacks().join(', ') || 'none'})`, EXIT.MISSING_DEPENDENCY);
  const manifest = readYaml(file);
  if (!schemas().pack(manifest)) throw new CliError(`pack ${id} violates pack.schema.json: ${fmtErrors(schemas().pack.errors)}`, EXIT.VALIDATION);
  return { manifest, file, digest: digestFile(file) };
}

// ---- minimal semver range support: comparators (>=,>,<=,<,=), ^, ~, exact; space = AND
const parseV = (v) => String(v).split('.').map((n) => parseInt(n, 10));
const cmp = (a, b) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; return 0; };
export function satisfies(version, range) {
  const v = parseV(version);
  return String(range).trim().split(/\s+/).filter(Boolean).every((tok) => {
    const m = /^(>=|<=|>|<|=|\^|~)?(\d+\.\d+\.\d+)$/.exec(tok);
    if (!m) return false;
    const r = parseV(m[2]); const op = m[1] || '=';
    const c = cmp(v, r);
    if (op === '>=') return c >= 0; if (op === '>') return c > 0; if (op === '<=') return c <= 0; if (op === '<') return c < 0;
    if (op === '=') return c === 0;
    if (op === '^') return c >= 0 && cmp(v, r[0] > 0 ? [r[0] + 1, 0, 0] : [0, r[1] + 1, 0]) < 0;
    return c >= 0 && cmp(v, [r[0], r[1] + 1, 0]) < 0; // ~
  });
}

const badLicense = (l) => !l || /^(unknown|none|noassertion|unlicensed)$/i.test(String(l).trim());

/** Resolve packs -> lock. Exit 2 on missing dep/tool/version mismatch, 4 on status/license policy, 1 on stale registry. */
export function resolveLock(packIds) {
  const reg = loadRegistry();
  const packs = []; const capIds = new Set(); const toolIds = new Set();
  for (const id of [...new Set(packIds)].sort()) {
    const { manifest, digest } = loadPack(id);
    if (!EXPORTABLE_STATUS.has(manifest.status)) throw new CliError(`pack ${id} status "${manifest.status}" is not reviewed/approved/published`, EXIT.POLICY_DENIED);
    const pCaps = new Set(manifest.capabilities);
    for (const dep of manifest.dependencies.skills) {
      const s = reg.skills.get(dep.id);
      if (!s) throw new CliError(`pack ${id}: missing dependency ${dep.id}`, EXIT.MISSING_DEPENDENCY);
      if (!satisfies(s.version, dep.range)) throw new CliError(`pack ${id}: ${dep.id}@${s.version} does not satisfy "${dep.range}"`, EXIT.MISSING_DEPENDENCY);
      pCaps.add(dep.id);
    }
    // transitive closure through capability dependency_skills
    const queue = [...pCaps];
    while (queue.length) {
      const cid = queue.pop(); const s = reg.skills.get(cid);
      if (!s) throw new CliError(`pack ${id}: missing capability ${cid}`, EXIT.MISSING_DEPENDENCY);
      for (const d of s.dependency_skills || []) { if (!pCaps.has(d)) { pCaps.add(d); queue.push(d); } }
    }
    const pTools = new Set(manifest.tools);
    for (const cid of pCaps) for (const t of reg.skills.get(cid).required_tools || []) pTools.add(t);
    for (const t of pTools) if (!reg.tools.has(t) || !exists(abs(reg.tools.get(t).path))) throw new CliError(`pack ${id}: tool ${t} is not available (missing manifest)`, EXIT.MISSING_DEPENDENCY);
    for (const c of pCaps) capIds.add(c);
    for (const t of pTools) toolIds.add(t);
    packs.push({ id: manifest.id, version: manifest.version, digest, capabilities: [...pCaps].sort(), tools: [...pTools].sort() });
  }
  const capabilities = [...capIds].sort().map((cid) => {
    const s = reg.skills.get(cid);
    if (!EXPORTABLE_STATUS.has(s.status)) throw new CliError(`${cid}: status "${s.status}" is not reviewed/approved/published`, EXIT.POLICY_DENIED);
    const lic = s.provenance && s.provenance.license;
    if (badLicense(lic)) throw new CliError(`${cid}: license unknown`, EXIT.POLICY_DENIED);
    const live = digestDir(abs(s.skill_path));
    if (live !== s.content_digest) throw new CliError(`${cid}: registry is stale (content digest differs); run npm run registry:build`, EXIT.VALIDATION);
    return { id: cid, version: s.version, digest: s.content_digest, status: s.status, license: lic, skill_path: s.skill_path };
  });
  const tools = [...toolIds].sort().map((tid) => { const t = reg.tools.get(tid); return { id: tid, version: t.version, digest: t.content_digest, transport: t.transport }; });
  return { lockVersion: 1, generator: GENERATOR, packs, capabilities, tools };
}

/** Compare a lock to the current canonical registry. Returns list of drift messages. */
export function lockDrift(lock) {
  const reg = loadRegistry(); const drift = [];
  for (const c of lock.capabilities) {
    const s = reg.skills.get(c.id);
    if (!s) drift.push(`capability ${c.id} no longer in registry`);
    else if (s.content_digest !== c.digest || s.version !== c.version) drift.push(`capability ${c.id} changed (locked ${c.version} ${c.digest.slice(0, 15)}…, now ${s.version} ${s.content_digest.slice(0, 15)}…)`);
  }
  for (const t of lock.tools) {
    const x = reg.tools.get(t.id);
    if (!x) drift.push(`tool ${t.id} no longer in registry`); else if (x.content_digest !== t.digest) drift.push(`tool ${t.id} manifest changed`);
  }
  for (const p of lock.packs) {
    const f = abs('industry-packs', p.id, 'manifest.yaml');
    if (!exists(f)) drift.push(`pack ${p.id} no longer exists`); else if (digestFile(f) !== p.digest) drift.push(`pack ${p.id} manifest changed`);
  }
  return drift;
}

/** Run a repo script as a child process (never inherits node:test context). */
export function runNode(args, { cwd = ROOT, timeout = 600000 } = {}) {
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status ?? 1, stdout: r.stdout || '', stderr: r.stderr || '' };
}

export const requireWorkspaceFile = (ws, rp, hint) => {
  const p = wsFile(ws, rp);
  if (!fs.existsSync(p)) throw new CliError(`${rp} not found in ${ws}${hint ? ` (${hint})` : ''}`, EXIT.MISSING_DEPENDENCY);
  return p;
};
export { wsFile };
