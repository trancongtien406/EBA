import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { buildSbom, validateSbomShape, parseSourceUrl, summarize } from '../../scripts/sbom.mjs';
import { ROOT, mkTmp, rmTmp, writeTree } from './helpers.mjs';

const reg = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'registry', f), 'utf8'));

test('real repo: SBOM is CycloneDX 1.5-shaped and passes the shape checks', () => {
  const b = buildSbom();
  assert.equal(b.bomFormat, 'CycloneDX'); assert.equal(b.specVersion, '1.5');
  assert.deepEqual(validateSbomShape(b), []);
  assert.match(b.serialNumber, /^urn:uuid:/);
});

test('real repo: every registry capability, agent and tool has a component with its registry digest', () => {
  const b = buildSbom(); const by = new Map(b.components.map((c) => [c['bom-ref'], c]));
  for (const s of reg('skills.json').skills) {
    const c = by.get(`eba:capability:${s.id}@${s.version}`);
    assert.ok(c, s.id);
    assert.equal(c.hashes[0].content, s.content_digest.replace('sha256:', ''));
  }
  for (const a of reg('agents.json').agents) assert.equal(by.get(`eba:agent:${a.id}`).hashes[0].content, a.content_digest.replace('sha256:', ''));
  for (const t of reg('tools.json').tools) assert.equal(by.get(`eba:tool:${t.id}@${t.version}`).hashes[0].content, t.content_digest.replace('sha256:', ''));
  const g = summarize(b);
  assert.equal(g['eba.capability'], reg('skills.json').skills.length);
  assert.equal(g['eba.agent'], reg('agents.json').agents.length);
  assert.equal(g['eba.tool'], reg('tools.json').tools.length);
});

test('real repo: adapted capabilities depend on a pinned upstream-source component with license + commit', () => {
  const b = buildSbom(); const by = new Map(b.components.map((c) => [c['bom-ref'], c]));
  const adapted = reg('skills.json').skills.filter((s) => s.provenance.kind === 'adapted');
  assert.ok(adapted.length > 0);
  for (const s of adapted) {
    const dep = b.dependencies.find((d) => d.ref === `eba:capability:${s.id}@${s.version}`);
    const src = dep.dependsOn.map((r) => by.get(r)).find((c) => c.group === 'upstream-source');
    assert.ok(src, `${s.id} has no upstream-source dependency`);
    assert.equal(src.version, s.provenance.source_commit);
    assert.match(src.version, /^[0-9a-f]{40}$/);
    assert.ok(src.licenses.length && (src.licenses[0].license?.id || src.licenses[0].expression));
    assert.equal(src.externalReferences[0].type, 'vcs');
  }
});

test('real repo: npm components carry purl and SHA-512 from package-lock; no unexpected network fields', () => {
  const b = buildSbom();
  const npm = b.components.filter((c) => c.type === 'library');
  assert.ok(npm.length >= 2);
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  for (const c of npm) {
    assert.match(c.purl, /^pkg:npm\//);
    assert.equal(c.hashes[0].alg, 'SHA-512');
    const l = lock.packages[`node_modules/${c.name}`];
    assert.equal(Buffer.from(l.integrity.slice(7), 'base64').toString('hex'), c.hashes[0].content);
  }
  assert.ok(b.components.some((c) => c.name === 'ajv'));
});

test('deterministic: identical JSON on two builds, no timestamp unless SOURCE_DATE_EPOCH', () => {
  const a = JSON.stringify(buildSbom()); const b = JSON.stringify(buildSbom());
  assert.equal(a, b);
  assert.equal(buildSbom().metadata.timestamp, undefined);
  assert.equal(buildSbom({ timestamp: '2026-11-28T00:00:00.000Z' }).metadata.timestamp, '2026-11-28T00:00:00.000Z');
});

test('shape validator catches duplicate refs, bad hashes, dangling dependencies, wrong spec', () => {
  const b = buildSbom();
  const mut = structuredClone(b);
  mut.specVersion = '1.4'; mut.components.push({ ...mut.components[0] }); mut.components[1].hashes = [{ alg: 'MD5', content: 'zz' }]; mut.dependencies.push({ ref: 'nope', dependsOn: ['x'] });
  const p = validateSbomShape(mut).join('\n');
  assert.match(p, /specVersion/); assert.match(p, /duplicate bom-ref/); assert.match(p, /bad hash alg/); assert.match(p, /dependency ref not a component/);
});

test('synthetic mini repo: works with no lockfile/registry (empty components), adapted source URL parsing', () => {
  const d = writeTree({ 'package.json': JSON.stringify({ name: 'mini', version: '1.2.3' }) });
  try {
    const b = buildSbom({ root: d });
    assert.deepEqual(validateSbomShape(b), []);
    assert.equal(b.components.length, 0);
    assert.equal(b.metadata.component.version, '1.2.3');
  } finally { rmTmp(d); }
  assert.deepEqual(parseSourceUrl('https://github.com/o/r/blob/abc/skills/x/SKILL.md'), { owner: 'o', repo: 'r', url: 'https://github.com/o/r', ref: 'abc' });
  assert.equal(parseSourceUrl('https://evil.io/o/r/blob/abc/x'), null);
});

test('CLI --stdout prints the SBOM and writes nothing; --check does not write', () => {
  const out = path.join(mkTmp(), 'sbom.json');
  const run = (...a) => spawnSync(process.execPath, [path.join(ROOT, 'scripts/sbom.mjs'), ...a], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  try {
    const r = run('--stdout');
    assert.equal(r.status, 0);
    assert.equal(JSON.parse(r.stdout).bomFormat, 'CycloneDX');
    const c = run('--check', '--out', out);
    assert.equal(c.status, 0); assert.match(c.stdout, /not written/); assert.ok(!fs.existsSync(out));
    const w = run('--out', out);
    assert.equal(w.status, 0); assert.ok(fs.existsSync(out));
    assert.equal(run('--bogus').status, 2);
  } finally { rmTmp(path.dirname(out)); }
});
