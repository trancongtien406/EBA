import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exportPlan, applyPlan, safeTarget, ExportError, EXIT, MANIFEST_PATH } from '../../scripts/export-lib.mjs';

let tmp, canon, ws;
const FAKE = ['s', 'k-', 'a'.repeat(30)].join(''); // built at runtime so repo secret scans stay clean
const w = (p, c) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, c); };

function makeCanonical(root, { secret = false } = {}) {
  const skill = (layer, name, status) => ({ id: `${layer}.${name}`, name, layer, status, skill_path: `skills/${layer}/${name}`, risk_level: 'R0', required_tools: name === 'beta' ? ['pms.quote_get'] : [] });
  const list = [skill('foundation', 'alpha', 'reviewed'), skill('foundation', 'beta', 'approved'), skill('foundation', 'gamma', 'quarantined'), skill('foundation', 'delta', 'discovered')];
  for (const s of list) {
    w(path.join(root, s.skill_path, 'SKILL.md'), `---\nname: ${s.name}\ndescription: test skill\n---\n# ${s.name}\n${secret && s.name === 'alpha' ? `api_key = ${FAKE}` : 'safe text'}\n`);
    w(path.join(root, s.skill_path, 'capability.yaml'), `id: ${s.id}\n`);
    w(path.join(root, s.skill_path, 'references/ref.md'), 'reference');
  }
  w(path.join(root, 'registry/skills.json'), JSON.stringify({ skills: list }));
  w(path.join(root, 'agents/business/research.md'), '---\nid: research\nmission: Research things\n---\nBody\n');
  w(path.join(root, 'registry/agents.json'), JSON.stringify({ agents: [{ id: 'research', kind: 'business', status: 'reviewed', path: 'agents/business/research.md' }] }));
}

beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'eba-export-')); canon = path.join(tmp, 'canon'); ws = path.join(tmp, 'ws'); fs.mkdirSync(ws); makeCanonical(canon); });
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));
const plan = (host = 'claude-code') => exportPlan({ canonicalRoot: canon, workspaceRoot: ws, host });
const snapshot = (dir) => { const o = {}; const rec = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) rec(p); else o[path.relative(dir, p)] = fs.readFileSync(p, 'utf8'); } }; rec(dir); return o; };

test('idempotent sync: second apply is all unchanged', () => {
  const r1 = applyPlan(plan(), { yes: true });
  assert.ok(r1.written.length > 0);
  const r2 = applyPlan(plan(), { yes: true });
  assert.equal(r2.written.length, 0);
  assert.equal(r2.unchanged.length, r1.written.length);
  assert.equal(r1.lockDigest, r2.lockDigest);
  assert.deepEqual(r1.backupRefs, []);
});

test('diff stable: plans are deterministic and sorted', () => {
  assert.equal(JSON.stringify(plan()), JSON.stringify(plan()));
  const paths = plan().generatedFiles.map((f) => f.path);
  assert.deepEqual(paths, [...paths].sort());
  assert.ok(paths.includes('.claude/skills/alpha/SKILL.md'));
  assert.ok(paths.includes('.claude/skills/alpha/references/ref.md'));
  assert.ok(!paths.some((p) => p.endsWith('capability.yaml')));
});

test('preserves user-owned file: conflict, nothing written', () => {
  w(path.join(ws, 'CLAUDE.md'), 'my own notes');
  const p = plan();
  assert.deepEqual(p.conflicts.map((c) => c.path), ['CLAUDE.md']);
  assert.throws(() => applyPlan(p, { yes: true }), (e) => e instanceof ExportError && e.exitCode === EXIT.CONFLICT);
  assert.equal(fs.readFileSync(path.join(ws, 'CLAUDE.md'), 'utf8'), 'my own notes');
  assert.ok(!fs.existsSync(path.join(ws, '.claude')));
});

test('user edits to a generated file are preserved as conflict', () => {
  applyPlan(plan(), { yes: true });
  w(path.join(ws, '.claude/skills/alpha/SKILL.md'), 'edited by user');
  assert.deepEqual(plan().conflicts.map((c) => c.path), ['.claude/skills/alpha/SKILL.md']);
});

test('rejects symlink escape', () => {
  const outside = path.join(tmp, 'outside'); fs.mkdirSync(outside);
  fs.symlinkSync(outside, path.join(ws, '.claude'));
  assert.throws(() => plan(), (e) => e instanceof ExportError && /symlink/.test(e.message));
  assert.deepEqual(fs.readdirSync(outside), []);
});

test('rejects path traversal', () => {
  for (const bad of ['../x', 'a/../../x', '/etc/passwd', 'a//b']) assert.throws(() => safeTarget(ws, bad), ExportError);
});

test('rollback on partial failure restores previous state', () => {
  applyPlan(plan(), { yes: true });
  const before = snapshot(ws);
  for (const n of ['alpha', 'beta']) fs.writeFileSync(path.join(canon, `skills/foundation/${n}/SKILL.md`), `---\nname: ${n}\ndescription: v2\n---\nchanged\n`);
  let n = 0;
  const io = { rename: (a, b) => { if (++n === 2) throw new Error('disk full'); fs.renameSync(a, b); } };
  assert.throws(() => applyPlan(plan(), { yes: true }, io), ExportError);
  assert.deepEqual(snapshot(ws), before);
  const ws2 = path.join(tmp, 'ws2'); fs.mkdirSync(ws2);
  const p2 = exportPlan({ canonicalRoot: canon, workspaceRoot: ws2, host: 'codex' });
  n = 0;
  assert.throws(() => applyPlan(p2, { yes: true }, io), ExportError);
  assert.deepEqual(snapshot(ws2), {});
});

test('no secret in output; secret in canonical source is refused (policy denied)', () => {
  applyPlan(plan('cursor'), { yes: true });
  for (const c of Object.values(snapshot(ws))) assert.ok(!/sk-[A-Za-z0-9]{20,}|BEGIN .*PRIVATE KEY/.test(c));
  makeCanonical(canon, { secret: true });
  assert.throws(() => plan(), (e) => e instanceof ExportError && e.exitCode === EXIT.POLICY_DENIED);
});

test('dry-run (exportPlan) writes nothing', () => {
  plan('claude-code'); plan('codex'); plan('cursor');
  assert.deepEqual(fs.readdirSync(ws), []);
});

test('apply requires confirmation', () => {
  assert.throws(() => applyPlan(plan(), {}), (e) => e.exitCode === EXIT.POLICY_DENIED);
  assert.deepEqual(fs.readdirSync(ws), []);
});

test('quarantined/discovered skills excluded, with warning', () => {
  const p = plan();
  assert.ok(!/gamma|delta/.test(p.generatedFiles.map((f) => f.path).join('\n')));
  assert.ok(p.warnings.some((x) => /gamma/.test(x) && /quarantined/.test(x)));
  assert.deepEqual(p.requiredTools, ['pms.quote_get']);
});

test('unsupported features warn, no fake files; manifest records generated files', () => {
  const p = plan('codex');
  assert.ok(p.unsupportedFeatures.includes('agents'));
  assert.ok(!p.generatedFiles.some((f) => /research/.test(f.path)));
  applyPlan(p, { yes: true });
  const m = JSON.parse(fs.readFileSync(path.join(ws, MANIFEST_PATH), 'utf8'));
  assert.equal(m.host, 'codex');
  assert.deepEqual(m.files.map((f) => f.path), p.generatedFiles.map((f) => f.path));
});

test('claude-code exports agents; a different host in the same workspace is a conflict', () => {
  const p = plan('claude-code');
  assert.ok(p.generatedFiles.some((f) => f.path === '.claude/agents/research.md'));
  applyPlan(p, { yes: true });
  assert.throws(() => plan('cursor'), (e) => e.exitCode === EXIT.CONFLICT);
});

test('stale generated files are removed on re-apply', () => {
  applyPlan(plan(), { yes: true });
  const reg = JSON.parse(fs.readFileSync(path.join(canon, 'registry/skills.json'), 'utf8'));
  reg.skills.find((s) => s.name === 'beta').status = 'quarantined';
  fs.writeFileSync(path.join(canon, 'registry/skills.json'), JSON.stringify(reg));
  const r = applyPlan(plan(), { yes: true });
  assert.ok(r.removed.some((p) => p.includes('beta')));
  assert.ok(!fs.existsSync(path.join(ws, '.claude/skills/beta/SKILL.md')));
});
