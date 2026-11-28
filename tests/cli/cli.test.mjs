import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { eba, tmpdir, rm, snapshot, ROOT } from './helpers.mjs';
import { performUpdate } from '../../packages/cli/src/commands/update.mjs';

let tmp;
before(() => { tmp = tmpdir(); });
after(() => rm(tmp));
const ws = (n) => path.join(tmp, n);
const ready = (n, { pack = true } = {}) => {
  const r = eba(['init', '--dir', ws(n), '--id', n]);
  assert.equal(r.code, 0, r.stderr);
  if (pack) { const i = eba(['install', 'hospitality', '--dir', ws(n)]); assert.equal(i.code, 0, i.stderr); }
  return ws(n);
};

test('--help works for root and every command', () => {
  assert.equal(eba(['--help']).code, 0);
  for (const c of ['init', 'industries list', 'install', 'sync', 'doctor', 'validate', 'eval', 'update', 'uninstall', 'registry scan', 'registry validate', 'skill validate', 'pack export']) {
    const r = eba([...c.split(' '), '--help']);
    assert.equal(r.code, 0, c);
    assert.match(r.stdout, new RegExp(`eba ${c}`), c);
  }
});

test('unknown command and bad flags exit 1', () => {
  assert.equal(eba(['nope']).code, 1);
  assert.equal(eba(['init', '--bogus']).code, 1);
});

test('init creates business.yaml, lock, dirs; business.yaml and lock validate against schemas', async () => {
  const d = ready('init1', { pack: false });
  for (const p of ['business.yaml', '.eba/lock.json', 'knowledge', 'policies', 'integrations']) assert.ok(fs.existsSync(path.join(d, p)), p);
  const { makeAjv, readYaml } = await import('../../scripts/lib.mjs');
  const s = makeAjv();
  assert.ok(s.business(readYaml(path.join(d, 'business.yaml'))), JSON.stringify(s.business.errors));
  assert.ok(s.lock(JSON.parse(fs.readFileSync(path.join(d, '.eba/lock.json'), 'utf8'))), JSON.stringify(s.lock.errors));
  assert.equal(eba(['init', '--dir', d]).code, 3, 'second init conflicts');
  assert.equal(eba(['init', '--dir', ws('x'), '--industry', 'no-such-pack']).code, 2);
  assert.equal(eba(['init', '--dir', ws('y'), '--id', 'Bad ID']).code, 1);
});

test('industries list marks packs (--json parseable)', () => {
  const r = eba(['industries', 'list', '--json']);
  assert.equal(r.code, 0);
  const j = JSON.parse(r.stdout);
  const h = j.industries.find((i) => i.id === 'hospitality');
  assert.equal(h.pack, true);
  assert.ok(j.industries.some((i) => i.pack === false));
});

test('install pins versions and digests; lock matches registry', () => {
  const d = ready('inst1');
  const lock = JSON.parse(fs.readFileSync(path.join(d, '.eba/lock.json'), 'utf8'));
  const reg = JSON.parse(fs.readFileSync(path.join(ROOT, 'registry/skills.json'), 'utf8')).skills;
  assert.equal(lock.packs[0].id, 'hospitality');
  assert.ok(lock.capabilities.length >= 16);
  for (const c of lock.capabilities) { const s = reg.find((x) => x.id === c.id); assert.equal(c.digest, s.content_digest); assert.equal(c.version, s.version); assert.match(c.license, /\S/); }
  // transitive dependency_skills are included (foundation.task-planning is not required directly by the pack list but may be; availability-check via quote-confirmation is)
  assert.ok(lock.capabilities.some((c) => c.id === 'hospitality.availability-check'));
});

test('full flow: dry-run writes nothing, apply, second apply unchanged, uninstall keeps user files', () => {
  const d = ready('flow');
  fs.mkdirSync(path.join(d, '.claude/skills/my-own'), { recursive: true });
  fs.writeFileSync(path.join(d, '.claude/skills/my-own/SKILL.md'), 'mine');
  fs.writeFileSync(path.join(d, 'notes.md'), 'user notes');
  const before = snapshot(d);
  const dry = eba(['sync', '--target', 'claude-code', '--dry-run', '--dir', d]);
  assert.equal(dry.code, 0, dry.stderr);
  assert.match(dry.stdout, /\.claude\/skills\/room-consultation\/SKILL\.md/);
  assert.deepEqual(snapshot(d), before, 'dry-run must not write');
  const noYes = eba(['sync', '--target', 'claude-code', '--apply', '--dir', d]);
  assert.equal(noYes.code, 4, 'apply without --yes is policy denied');
  assert.deepEqual(snapshot(d), before);
  const a1 = eba(['sync', '--target', 'claude-code', '--apply', '--yes', '--json', '--dir', d]);
  assert.equal(a1.code, 0, a1.stderr);
  const j1 = JSON.parse(a1.stdout);
  assert.ok(j1.written.length > 10 && j1.unchanged.length === 0);
  assert.ok(fs.existsSync(path.join(d, '.eba/generated-files.json')));
  assert.ok(fs.existsSync(path.join(d, 'CLAUDE.md')));
  const a2 = JSON.parse(eba(['sync', '--target', 'claude-code', '--apply', '--yes', '--json', '--dir', d]).stdout);
  assert.equal(a2.written.length, 0);
  assert.equal(a2.unchanged.length, j1.written.length);
  const pre = eba(['uninstall', 'hospitality', '--dir', d]);
  assert.equal(pre.code, 0);
  assert.ok(fs.existsSync(path.join(d, 'CLAUDE.md')), 'preview without --yes changes nothing');
  const un = eba(['uninstall', 'hospitality', '--yes', '--dir', d]);
  assert.equal(un.code, 0, un.stderr);
  assert.ok(!fs.existsSync(path.join(d, 'CLAUDE.md')));
  assert.ok(!fs.existsSync(path.join(d, '.claude/skills/room-consultation')));
  assert.ok(!fs.existsSync(path.join(d, '.eba/generated-files.json')));
  assert.equal(fs.readFileSync(path.join(d, '.claude/skills/my-own/SKILL.md'), 'utf8'), 'mine');
  assert.equal(fs.readFileSync(path.join(d, 'notes.md'), 'utf8'), 'user notes');
  assert.ok(fs.existsSync(path.join(d, 'business.yaml')));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(d, '.eba/lock.json'), 'utf8')).packs, []);
});

test('uninstall refuses (exit 3) to delete a generated file the user modified', () => {
  const d = ready('uninst-mod');
  assert.equal(eba(['sync', '--target', 'codex', '--apply', '--yes', '--dir', d]).code, 0);
  fs.appendFileSync(path.join(d, 'AGENTS.md'), '\nuser edit\n');
  assert.equal(eba(['uninstall', 'hospitality', '--yes', '--dir', d]).code, 3);
  assert.match(fs.readFileSync(path.join(d, 'AGENTS.md'), 'utf8'), /user edit/);
});

test('conflict with a user-owned file exits 3 and writes nothing', () => {
  const d = ready('conflict');
  fs.writeFileSync(path.join(d, 'CLAUDE.md'), 'my own instructions');
  const before = snapshot(d);
  for (const flags of [['--dry-run'], ['--apply', '--yes']]) {
    const r = eba(['sync', '--target', 'claude-code', ...flags, '--dir', d]);
    assert.equal(r.code, 3, r.stdout + r.stderr);
    assert.match(r.stdout, /CONFLICT CLAUDE\.md/);
  }
  assert.deepEqual(snapshot(d), before);
});

test('missing dependency exits 2 (unknown pack, no lock)', () => {
  const d = ready('missing', { pack: false });
  assert.equal(eba(['install', 'no-such-pack', '--dir', d]).code, 2);
  assert.equal(eba(['sync', '--target', 'codex', '--dir', ws('never-initialised')]).code, 2);
  assert.equal(eba(['sync', '--target', 'vim', '--dir', d]).code, 1);
});

test('sync refuses lockfile drift (exit 1)', () => {
  const d = ready('drift');
  const f = path.join(d, '.eba/lock.json');
  const lock = JSON.parse(fs.readFileSync(f, 'utf8'));
  lock.capabilities[0].digest = 'sha256:' + '0'.repeat(64);
  fs.writeFileSync(f, JSON.stringify(lock));
  assert.equal(eba(['sync', '--target', 'codex', '--dir', d]).code, 1);
  const doc = eba(['doctor', '--dir', d, '--json']);
  assert.equal(doc.code, 1);
  assert.ok(JSON.parse(doc.stdout).checks.some((c) => c.name === 'lockfile' && c.level === 'error'));
});

test('invalid lock file exits 1', () => {
  const d = ready('badlock');
  fs.writeFileSync(path.join(d, '.eba/lock.json'), JSON.stringify({ lockVersion: 2 }));
  assert.equal(eba(['sync', '--target', 'codex', '--dir', d]).code, 1);
});

test('update: lock changes only through performUpdate; rollback restores previous', () => {
  const d = ready('upd');
  const f = path.join(d, '.eba/lock.json');
  const good = fs.readFileSync(f, 'utf8');
  assert.deepEqual(performUpdate(d, { checks: () => { throw new Error('should not run when up to date'); } }), { updated: false });
  const stale = JSON.parse(good); stale.capabilities[0].digest = 'sha256:' + '1'.repeat(64);
  fs.writeFileSync(f, JSON.stringify(stale, null, 2) + '\n');
  const staleText = fs.readFileSync(f, 'utf8');
  assert.throws(() => performUpdate(d, { checks: () => { throw new Error('eval failed'); } }), /eval failed/);
  assert.equal(fs.readFileSync(f, 'utf8'), staleText, 'failed checks keep the lock');
  assert.ok(!fs.existsSync(path.join(d, '.eba/lock.prev.json')));
  assert.deepEqual(performUpdate(d, { checks: () => {} }), { updated: true });
  assert.equal(fs.readFileSync(f, 'utf8'), good);
  assert.equal(fs.readFileSync(path.join(d, '.eba/lock.prev.json'), 'utf8'), staleText);
  const rb = eba(['update', '--rollback', '--dir', d]);
  assert.equal(rb.code, 0, rb.stderr);
  assert.equal(fs.readFileSync(f, 'utf8'), staleText);
  assert.equal(eba(['update', '--rollback', '--dir', d]).code, 2, 'nothing left to roll back to');
});

test('update via CLI: either checks pass and lock is refreshed, or exit 1 and lock untouched', () => {
  const d = ready('upd-cli');
  const f = path.join(d, '.eba/lock.json');
  const stale = JSON.parse(fs.readFileSync(f, 'utf8')); stale.capabilities[0].digest = 'sha256:' + '2'.repeat(64);
  const staleText = JSON.stringify(stale, null, 2) + '\n';
  fs.writeFileSync(f, staleText);
  const r = eba(['update', '--dir', d, '--json']);
  if (r.code === 0) assert.ok(fs.existsSync(path.join(d, '.eba/lock.prev.json')));
  else { assert.equal(r.code, 1); assert.equal(fs.readFileSync(f, 'utf8'), staleText); }
});

test('doctor never prints credential values; reports set/unset', () => {
  const d = ready('doc');
  const biz = path.join(d, 'business.yaml');
  fs.writeFileSync(biz, fs.readFileSync(biz, 'utf8').replace('pms:\n    transport: mock', 'pms:\n    transport: mock\n    credentialRef: env:EBA_FAKE_SET_VAR').replace('crm:\n    transport: mock', 'crm:\n    transport: mock\n    credentialRef: env:EBA_FAKE_UNSET_VAR'));
  const SECRET = 'zz-not-a-real-secret-value-12345';
  for (const args of [['doctor', '--dir', d], ['doctor', '--dir', d, '--json']]) {
    const r = eba(args, { env: { EBA_FAKE_SET_VAR: SECRET } });
    assert.ok(!r.stdout.includes(SECRET) && !r.stderr.includes(SECRET), 'secret leaked');
    assert.match(r.stdout, /EBA_FAKE_SET_VAR/);
  }
  const j = JSON.parse(eba(['doctor', '--dir', d, '--json'], { env: { EBA_FAKE_SET_VAR: SECRET } }).stdout);
  assert.deepEqual(j.credentials.map((c) => [c.ref, c.state]).sort(), [['env:EBA_FAKE_SET_VAR', 'set'], ['env:EBA_FAKE_UNSET_VAR', 'unset']]);
  assert.ok(j.checks.some((c) => c.name.startsWith('host:')));
});

test('--json output is a single parseable object, errors included', () => {
  const ok = JSON.parse(eba(['industries', 'list', '--json']).stdout);
  assert.equal(ok.ok, true);
  const bad = eba(['install', 'no-such-pack', '--dir', ws('never'), '--json']);
  const j = JSON.parse(bad.stdout);
  assert.equal(j.ok, false); assert.equal(j.exitCode, bad.code);
});

test('skill validate: good skill passes, broken skill exits 1', () => {
  assert.equal(eba(['skill', 'validate', path.join(ROOT, 'skills/foundation/market-research')]).code, 0);
  const bad = path.join(tmp, 'broken-skill');
  fs.mkdirSync(bad); fs.writeFileSync(path.join(bad, 'SKILL.md'), '---\nname: other\ndescription: x\n---\n## When to use\n');
  const r = eba(['skill', 'validate', bad, '--json']);
  assert.equal(r.code, 1);
  assert.ok(JSON.parse(r.stdout).errors.length >= 3);
});

test('pack export writes a bundle and refuses a non-empty dir', () => {
  const out = path.join(tmp, 'bundle');
  const r = eba(['pack', 'export', 'hospitality', '--out', out]);
  assert.equal(r.code, 0, r.stderr);
  for (const p of ['industry-packs/hospitality/manifest.yaml', '.eba/lock.json', 'skills/foundation/market-research/SKILL.md']) assert.ok(fs.existsSync(path.join(out, p)), p);
  assert.equal(eba(['pack', 'export', 'hospitality', '--out', out]).code, 3);
});

test('sync --global targets EBA_HOME only (never the real home)', () => {
  const home = path.join(tmp, 'fakehome');
  fs.mkdirSync(home);
  const init = eba(['init', '--dir', home, '--id', 'home']); assert.equal(init.code, 0);
  assert.equal(eba(['install', 'hospitality', '--dir', home]).code, 0);
  const r = eba(['sync', '--target', 'codex', '--global', '--apply', '--yes'], { env: { EBA_HOME: home } });
  assert.equal(r.code, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(home, 'AGENTS.md')));
});
