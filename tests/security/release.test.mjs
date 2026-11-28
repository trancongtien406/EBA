// Release bundle: canonical content only, sorted names, fixed mtime/owner/mode, identical sha256 on a second run, refuses on gate failure.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { buildRelease, checkReproducible, collectFiles, runGates, DEFAULT_EPOCH } from '../../scripts/release.mjs';
import { ROOT, mkTmp, rmTmp, writeTree } from './helpers.mjs';

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const MINI = (extra = {}) => ({
  'package.json': JSON.stringify({ name: 'mini', version: '0.9.0', description: 'x' }),
  'registry/skills.json': JSON.stringify({ skills: [] }), 'registry/agents.json': JSON.stringify({ agents: [] }), 'registry/tools.json': JSON.stringify({ tools: [] }),
  'skills/a/SKILL.md': '# a\nXin chào\n', 'docs/Đặt phòng — ghi chú.md': 'tiếng Việt\n', 'README.md': 'hi\n', ...extra,
});
const GREEN = { results: [{ name: 'tests', status: 'PASS' }], scan: null };
const build = (root, outDir, o = {}) => buildRelease({ root, outDir, gateResults: GREEN, ...o });

test('collectFiles: canonical content only, bytewise-sorted, excludes .sources/node_modules/dist/out/.git/.env/keys/logs', () => {
  const d = writeTree(MINI({
    '.sources/x/README.md': 'x', 'node_modules/m/i.js': 'x', 'packages/p/node_modules/q/i.js': 'x', 'dist/old.tar': 'x', 'out/o.txt': 'x', '.git/HEAD': 'x',
    '.env': 'S=1', '.env.local': 'S=1', '.env.example': 'S=', 'keys/server.pem': 'x', 'keys/a.key': 'x', 'run.log': 'x', '.DS_Store': 'x', 'b/Z.md': 'z', 'b/a.md': 'a',
  }));
  try {
    const names = collectFiles(d).map((f) => f.path);
    assert.deepEqual(names, [...names].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))));
    for (const bad of ['.sources', 'node_modules', 'dist/', 'out/', '.git/', '.env', '.pem', '.key', '.log', '.DS_Store']) {
      assert.ok(!names.some((n) => (bad === '.env' ? /(^|\/)\.env(\.local)?$/.test(n) : n.includes(bad))), `${bad} leaked: ${names.join(',')}`);
    }
    assert.ok(names.includes('.env.example') && names.includes('docs/Đặt phòng — ghi chú.md') && names.includes('b/Z.md'));
    assert.ok(names.indexOf('b/Z.md') < names.indexOf('b/a.md'), 'bytewise order: uppercase before lowercase');
  } finally { rmTmp(d); }
});

test('collectFiles refuses symlinks (no path escape into the bundle)', () => {
  const d = writeTree(MINI());
  fs.symlinkSync('/etc/hosts', path.join(d, 'skills/a/link.md'));
  try { assert.throws(() => collectFiles(d), /symlink/); } finally { rmTmp(d); }
});

test('reproducible: two builds of the same tree give identical tar, manifest and SBOM hashes', () => {
  const d = writeTree(MINI()); const o1 = mkTmp(); const o2 = mkTmp();
  try {
    const a = build(d, o1); const b = build(d, o2);
    assert.ok(a.ok && b.ok);
    assert.equal(a.tarSha256, b.tarSha256);
    assert.equal(a.manifestSha256, b.manifestSha256);
    for (const f of ['eba-0.9.0.tar', 'RELEASE-MANIFEST.json', 'sbom.cdx.json']) assert.equal(sha(fs.readFileSync(path.join(o1, f))), sha(fs.readFileSync(path.join(o2, f))), f);
  } finally { rmTmp(d); rmTmp(o1); rmTmp(o2); }
});

test('reproducible regardless of file mtimes, creation order and output location', async () => {
  const files = MINI(); const reversed = Object.fromEntries(Object.entries(files).reverse());
  const d1 = writeTree(files); const d2 = writeTree(reversed);
  const past = new Date('2001-01-01T00:00:00Z');
  for (const f of collectFiles(d2)) fs.utimesSync(f.abs, past, past);
  await new Promise((r) => setTimeout(r, 1100)); // different wall clock second
  const o1 = mkTmp(); const o2 = mkTmp();
  try { assert.equal(build(d1, o1).tarSha256, build(d2, o2).tarSha256); } finally { rmTmp(d1); rmTmp(d2); rmTmp(o1); rmTmp(o2); }
});

test('any content change, mode change or SOURCE_DATE_EPOCH change alters the bundle hash', () => {
  const d = writeTree(MINI()); const o = mkTmp();
  try {
    const base = build(d, o).tarSha256;
    fs.appendFileSync(path.join(d, 'README.md'), 'x');
    const changed = build(d, o).tarSha256; assert.notEqual(changed, base);
    fs.chmodSync(path.join(d, 'README.md'), 0o755);
    const mode = build(d, o).tarSha256; assert.notEqual(mode, changed);
    assert.notEqual(build(d, o, { epoch: DEFAULT_EPOCH + 86400 }).tarSha256, mode);
  } finally { rmTmp(d); rmTmp(o); }
});

test('tar: ustar, sorted entries, owner 0/root, fixed mtime, modes 0644/0755, single top dir', () => {
  const d = writeTree(MINI({ 'bin/run.sh': '#!/bin/sh\n' })); fs.chmodSync(path.join(d, 'bin/run.sh'), 0o700); const o = mkTmp();
  try {
    const r = build(d, o);
    const tf = spawnSync('tar', ['-tvf', r.tarPath], { encoding: 'utf8', env: { ...process.env, TZ: 'UTC', LC_ALL: 'en_US.UTF-8' } }).stdout.split('\n').filter(Boolean);
    assert.equal(tf.length, r.manifest.bundle.entries);
    for (const l of tf) { assert.match(l, /^[-]rw[-x]r[-w][-x]r[-w][-x]\s/); assert.match(l, /\broot\b\s+\broot\b/); assert.match(l, /Nov\s+28\s+00:00/); assert.match(l, /eba-0\.9\.0\//); }
    assert.ok(tf.some((l) => l.startsWith('-rwxr-xr-x') && l.includes('bin/run.sh')));
    assert.ok(tf.some((l) => l.startsWith('-rw-r--r--') && l.includes('README.md')));
    const names = spawnSync('tar', ['-tf', r.tarPath], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'en_US.UTF-8' } }).stdout.split('\n').filter(Boolean);
    assert.deepEqual(names, [...names].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))));
  } finally { rmTmp(d); rmTmp(o); }
});

test('manifest: sha256 of every file matches the content extracted from the tarball; bundle hash matches the file', () => {
  const d = writeTree(MINI()); const o = mkTmp(); const x = mkTmp();
  try {
    const r = build(d, o);
    const m = JSON.parse(fs.readFileSync(r.manifestPath, 'utf8'));
    assert.equal(m.bundle.sha256, sha(fs.readFileSync(r.tarPath)));
    assert.equal(m.files.length, m.bundle.entries);
    assert.equal(spawnSync('tar', ['-xf', r.tarPath, '-C', x], { env: { ...process.env, LC_ALL: 'en_US.UTF-8' } }).status, 0);
    for (const f of m.files) assert.equal(sha(fs.readFileSync(path.join(x, m.bundle.top_dir, f.path))), f.sha256, f.path);
    assert.equal(m.sbom.sha256, sha(fs.readFileSync(r.sbomPath)));
    assert.equal(m.release_grade, true);
    assert.ok(m.registry.root_digest && m.registry.counts);
    assert.ok(!('timestamp' in m) && !('generated_at' in m));
  } finally { rmTmp(d); rmTmp(o); rmTmp(x); }
});

test('refuses on any gate failure and writes nothing to the output directory', () => {
  const d = writeTree(MINI()); const o = path.join(mkTmp(), 'out');
  try {
    const r = buildRelease({ root: d, outDir: o, gateResults: { results: [{ name: 'validate', status: 'PASS' }, { name: 'security-scan', status: 'FAIL', detail: 'blocking 2' }, { name: 'tests', status: 'FAIL', detail: '3 failed' }] } });
    assert.equal(r.ok, false);
    assert.equal(r.failures.length, 2);
    assert.match(r.failures.join('\n'), /security-scan: blocking 2/);
    assert.ok(!fs.existsSync(o), 'output dir must not be created on refusal');
  } finally { rmTmp(d); rmTmp(path.dirname(o)); }
});

test('--skip-gates builds an UNGATED bundle that says so; gates cannot recurse', () => {
  const d = writeTree(MINI()); const o = mkTmp();
  try {
    const r = buildRelease({ root: d, outDir: o, skipGates: true });
    assert.ok(r.ok);
    assert.match(path.basename(r.tarPath), /UNGATED/);
    assert.equal(r.manifest.release_grade, false);
    assert.equal(r.manifest.gates[0].status, 'SKIPPED');
  } finally { rmTmp(d); rmTmp(o); }
  const prev = process.env.EBA_RELEASE_RUNNING; process.env.EBA_RELEASE_RUNNING = '1';
  try { assert.throws(() => runGates({ root: ROOT }), /recursion/); } finally { if (prev === undefined) delete process.env.EBA_RELEASE_RUNNING; else process.env.EBA_RELEASE_RUNNING = prev; }
});

test('real repo: bundle (gates skipped here; the suite itself is a gate) is reproducible, excludes .sources/node_modules/dist, writes nothing in the repo', () => {
  const before = fs.existsSync(path.join(ROOT, 'dist')) ? fs.readdirSync(path.join(ROOT, 'dist')).sort().join() : null;
  const r = checkReproducible({ root: ROOT, skipGates: true });
  assert.equal(r.ok, true);
  assert.equal(r.reproducible, true, `${r.tarSha256} vs ${r.tarSha256Second}`);
  assert.equal(r.tarSha256, r.tarSha256Second);
  assert.ok(r.entries > 400);
  const files = collectFiles(ROOT).map((f) => f.path);
  assert.ok(files.includes('package.json') && files.includes('registry/skills.json') && files.includes('scripts/release.mjs') && files.includes('policies/egress-allowlist.yaml'));
  assert.ok(!files.some((n) => /^(\.sources|node_modules|dist|out|\.git)\//.test(n)));
  const after = fs.existsSync(path.join(ROOT, 'dist')) ? fs.readdirSync(path.join(ROOT, 'dist')).sort().join() : null;
  assert.equal(after, before, 'checkReproducible must not write into the repo dist/');
});

test('CLI: unknown argument exits 2', () => {
  assert.equal(spawnSync(process.execPath, [path.join(ROOT, 'scripts/release.mjs'), '--bogus'], { encoding: 'utf8' }).status, 2);
  void os;
});
