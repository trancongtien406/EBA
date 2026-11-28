#!/usr/bin/env node
// EBA release bundler (V1.0 prep, B10: "release if gates pass"; master doc ch.13 gates, ch.11 SBOM).
//
// Builds a reproducible tarball of canonical content and a manifest with a sha256 of every file:
//   dist/eba-<version>.tar            ustar, names sorted bytewise, fixed mtime/owner/mode (system `tar`)
//   dist/RELEASE-MANIFEST.json        per-file sha256, registry digests, SBOM digest, gate results, bundle sha256
//   dist/sbom.cdx.json                CycloneDX 1.5-shaped SBOM (scripts/sbom.mjs)
// It REFUSES (exit 1, nothing written to the output dir) unless these all pass first:
//   validate, registry:check, test suite, security scan, SBOM shape check.
// Excluded from the bundle: .git, .sources, node_modules, dist, out, coverage, .env*, *.pem/*.key, logs, editor files.
// Reproducible: no timestamps; mtime is SOURCE_DATE_EPOCH or the constant below; a second run gives identical sha256.
// A bundle built with --skip-gates is named eba-<version>-UNGATED.tar and says so in the manifest.
//
//   node scripts/release.mjs [--out-dir dist] [--skip-gates] [--dry-run]
//   --dry-run: run the gates (unless skipped), build twice into a temp dir, compare hashes, write nothing to the repo.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildSbom, validateSbomShape } from './sbom.mjs';
import { scanRepo } from './security-scan.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..');
export const DEFAULT_EPOCH = Math.floor(Date.UTC(2026, 10, 28) / 1000); // 2026-11-28T00:00:00Z (V1.1 master document date)
const EXCLUDE_DIRS = new Set(['.git', '.sources', '.sandbox', 'node_modules', 'dist', 'out', 'coverage', '.claude', '.idea', '.vscode']);
const EXCLUDE_FILE = /(^|\/)(\.DS_Store|Thumbs\.db|npm-debug\.log.*|.*\.log|.*\.pem|.*\.key|\.env|\.env\.(?!example$).*)$/;

const sha256Buf = (b) => crypto.createHash('sha256').update(b).digest('hex');
const cmpBytes = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));

/** Canonical file list: [{path, abs, mode}], bytewise-sorted. Throws on symlinks or newline in a name. */
export function collectFiles(root) {
  const out = [];
  const rec = (rel) => {
    const dir = path.join(root, rel);
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink()) throw new Error(`symlink in release content refused: ${r}`);
      if (e.isDirectory()) { if (!(EXCLUDE_DIRS.has(e.name) && (rel === '' || e.name === 'node_modules'))) rec(r); continue; }
      if (!e.isFile()) continue;
      if (EXCLUDE_FILE.test(r)) continue;
      if (/[\n\r]/.test(r)) throw new Error(`newline in file name refused: ${JSON.stringify(r)}`);
      const st = fs.statSync(path.join(root, r));
      out.push({ path: r, abs: path.join(root, r), mode: st.mode & 0o111 ? 0o755 : 0o644, size: st.size });
    }
  };
  rec('');
  return out.sort((a, b) => cmpBytes(a.path, b.path));
}

function tarFlavor() {
  const v = spawnSync('tar', ['--version'], { encoding: 'utf8' });
  const t = `${v.stdout || ''}${v.stderr || ''}`;
  if (/bsdtar|libarchive/i.test(t)) return 'bsd';
  if (/GNU tar/i.test(t)) return 'gnu';
  throw new Error(`unsupported tar: ${t.split('\n')[0] || 'not found'}`);
}

/** Build the tarball from the canonical file list. Stages copies so mtime/mode can be fixed without touching the repo. */
export function buildTar(root, files, { version, epoch, tarPath }) {
  const flavor = tarFlavor();
  const stageParent = fs.mkdtempSync(path.join(os.tmpdir(), 'eba-release-'));
  const top = `eba-${version}`;
  try {
    const stage = path.join(stageParent, top);
    const when = new Date(epoch * 1000);
    for (const f of files) {
      const dest = path.join(stage, f.path);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(f.abs, dest);
      fs.chmodSync(dest, f.mode);
      fs.utimesSync(dest, when, when);
    }
    const listFile = path.join(stageParent, 'list.txt');
    fs.writeFileSync(listFile, files.map((f) => `${top}/${f.path}`).join('\n') + '\n');
    const common = flavor === 'bsd'
      ? ['--format', 'ustar', '--uid', '0', '--gid', '0', '--uname', 'root', '--gname', 'root', '--no-xattrs', '--no-acls', '--no-fflags', '--no-mac-metadata']
      : ['--format=ustar', '--owner=0', '--group=0', '--numeric-owner', `--mtime=@${epoch}`, '--no-recursion', '--sort=name'];
    const env = { ...process.env, LC_ALL: flavor === 'bsd' ? 'en_US.UTF-8' : 'C.UTF-8', COPYFILE_DISABLE: '1', TZ: 'UTC' };
    fs.mkdirSync(path.dirname(tarPath), { recursive: true });
    const r = spawnSync('tar', [...common, '-cf', tarPath, '-C', stageParent, '-T', listFile], { env, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`tar failed (${flavor}): ${(r.stderr || '').trim().split('\n')[0]}`);
    const t = spawnSync('tar', ['-tf', tarPath], { env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const n = (t.stdout || '').split('\n').filter(Boolean).length;
    if (n !== files.length) throw new Error(`tar listing has ${n} entries, expected ${files.length}`);
    return { flavor, entries: n };
  } finally { fs.rmSync(stageParent, { recursive: true, force: true }); }
}

/** Run the pre-release gates. Returns [{name, status:'PASS'|'FAIL'|'SKIPPED', detail}]. */
export function runGates({ root = ROOT, log = () => {} } = {}) {
  if (process.env.EBA_RELEASE_RUNNING === '1') throw new Error('release gates are already running (recursion refused)');
  const env = { ...process.env, EBA_RELEASE_RUNNING: '1' }; delete env.NODE_TEST_CONTEXT;
  const sh = (name, args) => {
    log(`gate: ${name} ...`);
    const r = spawnSync(process.execPath, args, { cwd: root, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 900000 });
    const tail = `${r.stdout || ''}${r.stderr || ''}`.trim().split('\n').slice(-3).join(' | ').slice(0, 300);
    return { name, status: r.status === 0 ? 'PASS' : 'FAIL', detail: tail };
  };
  const results = [
    sh('validate', ['scripts/validate.mjs']),
    sh('registry:check', ['scripts/build-registry.mjs', '--check']),
    sh('tests', ['--test', '--test-timeout=180000', 'tests/**/*.test.mjs']),
  ];
  log('gate: security-scan ...');
  const scan = scanRepo({ root });
  results.push({ name: 'security-scan', status: scan.passed ? 'PASS' : 'FAIL', detail: `${scan.files_scanned} files; blocking ${scan.summary.blocking}; by severity ${JSON.stringify(scan.summary.by_severity)}; suppressed ${scan.summary.suppressed}` });
  const sbom = buildSbom({ root }); const sp = validateSbomShape(sbom);
  results.push({ name: 'sbom', status: sp.length ? 'FAIL' : 'PASS', detail: sp.length ? sp.slice(0, 3).join('; ') : `${sbom.components.length} components` });
  return { results, scan };
}

/**
 * @param {{root?:string, outDir?:string, skipGates?:boolean, epoch?:number, log?:Function, gateResults?:object}} o
 * @returns {{ok:boolean, failures?:string[], manifest?:object, tarPath?:string, manifestPath?:string, sbomPath?:string}}
 */
export function buildRelease(o = {}) {
  const root = path.resolve(o.root || ROOT);
  const log = o.log || (() => {});
  const epoch = o.epoch ?? (process.env.SOURCE_DATE_EPOCH ? Number(process.env.SOURCE_DATE_EPOCH) : DEFAULT_EPOCH);
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  let gates; let scanSummary = null;
  if (o.skipGates) gates = [{ name: 'all', status: 'SKIPPED', detail: '--skip-gates: bundle is NOT release-grade' }];
  else if (o.gateResults) { gates = o.gateResults.results; scanSummary = o.gateResults.scan; }
  else { const g = runGates({ root, log }); gates = g.results; scanSummary = g.scan; }
  const failures = gates.filter((g) => g.status === 'FAIL').map((g) => `${g.name}: ${g.detail}`);
  if (failures.length) return { ok: false, failures, gates };

  const files = collectFiles(root);
  const outDir = path.resolve(o.outDir || path.join(root, 'dist'));
  const base = `eba-${pkg.version}${o.skipGates ? '-UNGATED' : ''}`;
  const tarPath = path.join(outDir, `${base}.tar`);
  const tmpTar = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'eba-tar-')), `${base}.tar`);
  try {
    const tar = buildTar(root, files, { version: pkg.version + (o.skipGates ? '-UNGATED' : ''), epoch, tarPath: tmpTar });
    const tarBytes = fs.readFileSync(tmpTar);
    const sbom = buildSbom({ root });
    const sbomJson = JSON.stringify(sbom, null, 2) + '\n';
    const reg = (f) => (fs.existsSync(path.join(root, f)) ? sha256Buf(fs.readFileSync(path.join(root, f))) : null);
    const skills = JSON.parse(fs.readFileSync(path.join(root, 'registry/skills.json'), 'utf8')).skills;
    const agents = JSON.parse(fs.readFileSync(path.join(root, 'registry/agents.json'), 'utf8')).agents;
    const tools = JSON.parse(fs.readFileSync(path.join(root, 'registry/tools.json'), 'utf8')).tools;
    const digests = {
      capabilities: Object.fromEntries(skills.map((s) => [s.id, s.content_digest])),
      agents: Object.fromEntries(agents.map((a) => [a.id, a.content_digest])),
      tools: Object.fromEntries(tools.map((t) => [t.id, t.content_digest])),
    };
    const manifest = {
      manifest_version: 1,
      name: pkg.name, version: pkg.version, release_grade: !o.skipGates,
      source_date_epoch: epoch,
      bundle: { file: path.basename(tarPath), sha256: sha256Buf(tarBytes), bytes: tarBytes.length, format: 'ustar', top_dir: `eba-${pkg.version}${o.skipGates ? '-UNGATED' : ''}/`, entries: tar.entries, mtime: 'fixed (source_date_epoch)', owner: '0:0', modes: '0644/0755' },
      registry: {
        files: { 'registry/skills.json': reg('registry/skills.json'), 'registry/agents.json': reg('registry/agents.json'), 'registry/tools.json': reg('registry/tools.json'), 'registry/sources.json': reg('registry/sources.json'), 'package-lock.json': reg('package-lock.json') },
        root_digest: sha256Buf(Buffer.from(JSON.stringify(digests))),
        counts: { capabilities: skills.length, agents: agents.length, tools: tools.length },
        ...digests,
      },
      sbom: { file: 'sbom.cdx.json', sha256: sha256Buf(Buffer.from(sbomJson)), components: sbom.components.length, spec: `CycloneDX ${sbom.specVersion}` },
      gates: gates.map((g) => ({ name: g.name, status: g.status })),
      security_scan: scanSummary ? { files_scanned: scanSummary.files_scanned, blocking: scanSummary.summary.blocking, by_severity: scanSummary.summary.by_severity, suppressed: scanSummary.summary.suppressed } : null,
      evidence_note: 'Local-only evidence (E2 sources, tests on mock/recorded fixtures). No host smoke test, no sandbox/live provider test, no pilot (E3-E5 pending). See docs/release/RELEASE-NOTES-v0.x.md.',
      files: files.map((f) => ({ path: f.path, bytes: f.size, mode: f.mode.toString(8), sha256: sha256Buf(fs.readFileSync(f.abs)) })),
    };
    const manifestJson = JSON.stringify(manifest, null, 2) + '\n';
    fs.mkdirSync(outDir, { recursive: true });
    fs.copyFileSync(tmpTar, tarPath);
    const manifestPath = path.join(outDir, 'RELEASE-MANIFEST.json');
    const sbomPath = path.join(outDir, 'sbom.cdx.json');
    fs.writeFileSync(manifestPath, manifestJson);
    fs.writeFileSync(sbomPath, sbomJson);
    return { ok: true, manifest, tarPath, manifestPath, sbomPath, gates, tarSha256: manifest.bundle.sha256, manifestSha256: sha256Buf(Buffer.from(manifestJson)) };
  } finally { fs.rmSync(path.dirname(tmpTar), { recursive: true, force: true }); }
}

/** Gates once, then build twice into temp dirs; returns equality of tar/manifest/sbom hashes. Writes nothing in the repo. */
export function checkReproducible({ root = ROOT, skipGates = false, gateResults, log } = {}) {
  const dirs = [fs.mkdtempSync(path.join(os.tmpdir(), 'eba-rel-a-')), fs.mkdtempSync(path.join(os.tmpdir(), 'eba-rel-b-'))];
  try {
    const runs = dirs.map((d, i) => buildRelease({ root, outDir: d, skipGates, gateResults: i === 0 ? gateResults : (gateResults || { results: [{ name: 'reused', status: 'PASS' }], scan: null }), log }));
    const bad = runs.find((r) => !r.ok);
    if (bad) return { ok: false, failures: bad.failures };
    const [a, b] = runs;
    const same = a.tarSha256 === b.tarSha256 && a.manifestSha256 === b.manifestSha256;
    return { ok: true, reproducible: same, tarSha256: a.tarSha256, tarSha256Second: b.tarSha256, manifestSha256: a.manifestSha256, entries: a.manifest.bundle.entries, bytes: a.manifest.bundle.bytes };
  } finally { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); }
}

function main(argv) {
  const a = argv.slice(2); const o = { log: (m) => console.error(m) }; let dry = false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--out-dir' && a[i + 1]) o.outDir = a[++i];
    else if (a[i] === '--skip-gates') o.skipGates = true;
    else if (a[i] === '--dry-run') dry = true;
    else { console.error(`unknown argument: ${a[i]}`); return 2; }
  }
  try {
    if (dry) {
      const r = checkReproducible({ skipGates: o.skipGates, log: o.log });
      if (!r.ok) { console.error('RELEASE REFUSED:\n  ' + r.failures.join('\n  ')); return 1; }
      console.log(`dry-run: ${r.entries} files, ${r.bytes} bytes; tar sha256 ${r.tarSha256}; second build ${r.reproducible ? 'IDENTICAL' : 'DIFFERENT'}`);
      return r.reproducible ? 0 : 1;
    }
    const r = buildRelease(o);
    if (!r.ok) { console.error('RELEASE REFUSED (nothing written):\n  ' + r.failures.join('\n  ')); return 1; }
    console.log(`release ${r.manifest.release_grade ? 'built' : 'built UNGATED (not release-grade)'}: ${path.relative(ROOT, r.tarPath) || r.tarPath}`);
    console.log(`  files ${r.manifest.bundle.entries}, bytes ${r.manifest.bundle.bytes}, sha256 ${r.tarSha256}`);
    console.log(`  manifest ${path.relative(ROOT, r.manifestPath)}  sbom ${path.relative(ROOT, r.sbomPath)}`);
    console.log('  gates: ' + r.gates.map((g) => `${g.name}=${g.status}`).join(' '));
    return 0;
  } catch (e) { console.error(`release error: ${e.message}`); return 2; }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv);
