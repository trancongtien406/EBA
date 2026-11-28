// V0.4 workspace demo: `eba demo hotel-001` golden transcripts (deterministic: fake clock + seed), approvals CLI over the gateway FileStore,
// runs CLI, stdin/script input, live writes locked. Update goldens with UPDATE_GOLDEN=1 node --test tests/demo/demo.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { main } from '../../packages/cli/src/index.mjs';
import { loadManifestsDir } from '../../packages/policy-gateway/index.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)); const ROOT = path.resolve(HERE, '..', '..'); const GOLD = path.join(HERE, 'golden');
const made = []; process.on('exit', () => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
function ws() { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'eba-demo-')); made.push(d); fs.copyFileSync(path.join(ROOT, 'businesses', 'hotel-001', 'business.yaml'), path.join(d, 'business.yaml')); return d; }
async function eba(args, dir) {
  let stdout = ''; let stderr = ''; const sink = (k) => ({ write: (s) => { if (k === 'o') stdout += s; else stderr += s; return true; } });
  const code = await main([...args, ...(dir ? ['--dir', dir] : [])], { stdout: sink('o'), stderr: sink('e') });
  return { code, stdout, stderr, json: () => JSON.parse(stdout) };
}
const norm = (s, dir) => s.split(dir).join('<ws>').replace(/(\d+\.\d+\.\d+)\+[0-9a-f]{8}\b/g, '$1+<digest>'); // definitionVersion digests change whenever workflows/*.yaml is edited
function golden(name, text) {
  const f = path.join(GOLD, `${name}.txt`);
  if (process.env.UPDATE_GOLDEN === '1') { fs.mkdirSync(GOLD, { recursive: true }); fs.writeFileSync(f, text); return; }
  assert.ok(fs.existsSync(f), `missing golden ${f} (run with UPDATE_GOLDEN=1)`);
  assert.equal(text, fs.readFileSync(f, 'utf8'), `transcript differs from golden ${name}`);
}

for (const scenario of ['booking', 'timeout', 'handoff', 'cancel', 'all']) {
  test(`golden transcript: eba demo hotel-001 --scenario ${scenario}`, async () => {
    const d = ws(); const r = await eba(['demo', 'hotel-001', '--scenario', scenario], d);
    assert.equal(r.code, 0, r.stderr); golden(`demo-${scenario}`, norm(r.stdout, d));
    assert.ok(/chain verified: true/.test(r.stdout)); assert.ok(r.stdout.includes('SIMULATED') && r.stdout.includes('live writes locked'));
  });
}

test('deterministic: two runs of the same scenario in different workspaces are byte-identical', async () => {
  const a = ws(); const b = ws(); const ra = await eba(['demo', 'hotel-001', '--scenario', 'all'], a); const rb = await eba(['demo', 'hotel-001', '--scenario', 'all'], b);
  assert.equal(norm(ra.stdout, a), norm(rb.stdout, b));
  const again = await eba(['demo', 'hotel-001', '--scenario', 'all'], a); assert.equal(norm(again.stdout, a), norm(ra.stdout, a), 're-running resets the demo state');
});

test('booking transcript shows the whole Workflow B path: quote with expiry, confirmation, create, verify, CRM, confirmation, dedup, audit', async () => {
  const d = ws(); const t = (await eba(['demo', 'hotel-001', '--scenario', 'booking'], d)).stdout;
  for (const needle of ['Báo giá Q-A-0001', 'hết hạn lúc 2026-12-01T03:15:00.000Z', 'DUPLICATE ignored', '[step.succeeded] create-reservation via pms.reservation_create', 'verify-reservation via pms.reservation_get', 'update-crm via crm.contact_upsert', 'Mã đặt phòng RSV-A-0003', 'Audit (gateway, hash-chained', 'reservation_create provider calls: 1'])
    assert.ok(t.includes(needle), needle);
  assert.ok(t.indexOf('verify-reservation') < t.indexOf('Đặt phòng thành công'), 'confirmation is sent only after verification');
});
test('timeout transcript: unknown outcome is reconciled by idempotency key, exactly one create at the provider', async () => {
  const t = (await eba(['demo', 'hotel-001', '--scenario', 'timeout'], ws())).stdout;
  assert.ok(t.includes('CONNECTOR_TIMEOUT') && t.includes('reconcile.lookup') && t.includes('RECONCILED') && t.includes('(reconciled)') && t.includes('reservation_create provider calls: 1'));
});
test('handoff transcript: injected/complaint text is data; handoff carries reason, summary and context; no tool writes happened', async () => {
  const t = (await eba(['demo', 'hotel-001', '--scenario', 'handoff'], ws())).stdout;
  assert.ok(t.includes('reason=prompt_injection_suspected') && t.includes('reason=complaint') && t.includes('actionsTaken=[]') && !t.includes('pms.reservation_create '));
});

test('cancel-with-fee flow via the approvals CLI: pending -> list -> approve -> resume (another process) -> cancelled, audit retained', async () => {
  const d = ws();
  const first = await eba(['demo', 'hotel-001', '--scenario', 'cancel', '--stop-at-approval'], d); assert.equal(first.code, 0, first.stderr);
  assert.ok(first.stdout.includes('WAITING_APPROVAL') && first.stdout.includes('apr-0001') && first.stdout.includes('eba approvals approve apr-0001'));
  const list = await eba(['approvals', 'list', '--json'], d); const pend = list.json().approvals; assert.equal(pend.length, 1);
  assert.deepEqual([pend[0].id, pend[0].tool, pend[0].risk, pend[0].reason, pend[0].state, pend[0].requestedBy], ['apr-0001', 'pms.cancel_apply', 'R3', 'CANCEL_FINANCIAL_IMPACT', 'pending', 'agent-booking']);
  const runs = (await eba(['runs', 'list', '--json'], d)).json().runs; assert.equal(runs[0].state, 'WAITING_APPROVAL');
  const bad = await eba(['approvals', 'approve', 'apr-0001', '--role', 'viewer', '--json'], d); assert.equal(bad.code, 4); assert.match(bad.json().detail, /approver_role_insufficient_for_R3/);
  const ok = await eba(['approvals', 'approve', 'apr-0001', '--json'], d); assert.equal(ok.code, 0); assert.equal(ok.json().state, 'approved');
  assert.equal((await eba(['approvals', 'approve', 'apr-0001', '--json'], d)).code, 4, 'cannot decide twice');
  assert.equal((await eba(['approvals', 'list', '--json'], d)).json().approvals.length, 0);
  const res = await eba(['demo', 'hotel-001', '--resume'], d); assert.equal(res.code, 0, res.stderr);
  assert.ok(res.stdout.includes('SUCCEEDED') && res.stdout.includes('RSV-A-0001 cancelled') && res.stdout.includes('fee 1.200.000 ₫ refundDue 800.000 ₫') && res.stdout.includes('APPROVED_EXECUTION'));
  golden('demo-cancel-resume', norm(res.stdout, d));
  const all = (await eba(['approvals', 'list', '--all', '--json'], d)).json().approvals; assert.equal(all[0].state, 'consumed');
  const show = await eba(['runs', 'show', runs[0].runId], d); assert.equal(show.code, 0); assert.ok(show.stdout.includes('approval.requested') && show.stdout.includes('approval.granted'));
});

test('approvals reject: the run ends POLICY_DENIED, reservation untouched, nothing executed', async () => {
  const d = ws(); await eba(['demo', 'hotel-001', '--scenario', 'cancel', '--stop-at-approval'], d);
  const rej = await eba(['approvals', 'reject', 'apr-0001', '--reason', 'outside policy', '--json'], d); assert.equal(rej.code, 0); assert.equal(rej.json().state, 'rejected');
  const res = await eba(['demo', 'hotel-001', '--resume'], d);
  assert.ok(res.stdout.includes('FAILED') && res.stdout.includes('cancel-apply:FAILED(POLICY_DENIED)') && !res.stdout.includes('RSV-A-0001 cancelled'));
});

test('cancel scenario without --stop-at-approval can also be rejected by the scripted manager (--decision reject)', async () => {
  const t = (await eba(['demo', 'hotel-001', '--scenario', 'cancel', '--decision', 'reject'], ws())).stdout;
  assert.ok(t.includes('manager rejects apr-0001') && t.includes('POLICY_DENIED') && !t.includes('APPROVED_EXECUTION'));
});

test('runs CLI: list/show/cancel keep history; cancel is append-only; dlq listing; unknown run exits 2', async () => {
  const d = ws(); await eba(['demo', 'hotel-001', '--scenario', 'cancel', '--stop-at-approval'], d);
  const runsFile = path.join(d, '.eba', 'state', 'runs.jsonl'); const before = fs.readFileSync(runsFile, 'utf8'); const auditBefore = fs.readFileSync(path.join(d, '.eba', 'state', 'audit.jsonl'), 'utf8');
  const [run] = (await eba(['runs', 'list', '--json'], d)).json().runs;
  const c = await eba(['runs', 'cancel', run.runId, '--reason', 'operator test', '--json'], d); assert.equal(c.code, 0); assert.equal(c.json().state, 'CANCELLED');
  assert.ok(fs.readFileSync(runsFile, 'utf8').startsWith(before)); assert.ok(fs.readFileSync(path.join(d, '.eba', 'state', 'audit.jsonl'), 'utf8') === auditBefore, 'cancel did not touch the gateway audit');
  assert.equal((await eba(['runs', 'list', '--state', 'CANCELLED', '--json'], d)).json().runs.length, 1);
  assert.equal((await eba(['runs', 'retry', run.runId, '--json'], d)).code, 1, 'CANCELLED runs are not retried');
  assert.equal((await eba(['runs', 'show', 'run-nope'], d)).code, 2);
  assert.equal((await eba(['runs', 'list', '--dlq', '--json'], d)).json().deadLetters.length, 0);
  assert.equal((await eba(['runs', 'reconcile', run.runId, '--outcome', 'abandon', '--json'], d)).code, 1);
});

test('CLI without state/workspace: clear errors and exit codes', async () => {
  const d = ws();
  assert.equal((await eba(['approvals', 'list'], d)).code, 2); assert.equal((await eba(['runs', 'list'], d)).code, 2);
  assert.equal((await eba(['demo', 'nope'], d)).code, 2); assert.equal((await eba(['demo', 'hotel-001', '--scenario', 'bogus'], d)).code, 1);
  assert.equal((await eba(['demo', 'hotel-001', '--resume'], d)).code, 1);
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'eba-empty-')); made.push(empty); assert.equal((await eba(['demo', 'hotel-001'], empty)).code, 2);
  const help = await eba(['demo', '--help']); assert.equal(help.code, 0); assert.ok(help.stdout.includes('--stop-at-approval'));
  assert.ok((await eba(['--help'])).stdout.includes('approvals approve'));
});

test('refuses to wipe a state dir that is not demo state', async () => {
  const d = ws(); fs.mkdirSync(path.join(d, '.eba', 'state'), { recursive: true }); fs.writeFileSync(path.join(d, '.eba', 'state', 'precious.txt'), 'x');
  const r = await eba(['demo', 'hotel-001'], d); assert.equal(r.code, 1); assert.ok(fs.existsSync(path.join(d, '.eba', 'state', 'precious.txt')));
});

test('script file and stdin drive the conversation (guest lines and /commands)', async () => {
  const d = ws(); const script = path.join(d, 'script.txt');
  fs.writeFileSync(script, '# my scripted guest\nCho mình đặt phòng Standard cho 2 người từ 10/12 đến 12/12\nĐồng ý, chốt đặt phòng nhé\n');
  const a = await eba(['demo', 'hotel-001', '--script', script], d); assert.equal(a.code, 0, a.stderr); assert.ok(a.stdout.includes('Mã đặt phòng RSV-A-0003') && a.stdout.includes('web-chat-sim'));
  const e = ws(); const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'eba.mjs'), 'demo', 'hotel-001', '--stdin', '--dir', e], { input: 'Cho mình đặt phòng Standard cho 2 người từ 10/12 đến 12/12\nĐồng ý, chốt đặt phòng nhé\n/status\n', encoding: 'utf8', env: { ...process.env, NODE_TEST_CONTEXT: '' } });
  assert.equal(r.status, 0, r.stderr); assert.ok(r.stdout.includes('RSV-A-0003 confirmed'));
  const bad = path.join(d, 'bad.txt'); fs.writeFileSync(bad, '/explode\n'); assert.equal((await eba(['demo', 'hotel-001', '--script', bad], d)).code, 1);
});

test('stdin /fault and /advance commands: reconcile after an injected timeout, quote expiry forces a re-quote', async () => {
  const d = ws(); const script = path.join(d, 's.txt');
  fs.writeFileSync(script, '/fault pms.reservation_create timeout_after_write\nCho mình đặt phòng Standard cho 2 người từ 10/12 đến 12/12\n/advance 960\nĐồng ý chốt\nĐồng ý chốt\n');
  const r = await eba(['demo', 'hotel-001', '--script', script], d); assert.equal(r.code, 0, r.stderr);
  assert.ok(r.stdout.includes('step.branched') === false); assert.ok(r.stdout.includes('(reconciled)') && (r.stdout.match(/Báo giá Q-A-/g) || []).length >= 2, 'a second quote was issued after expiry');
});

test('live writes stay locked: every shipped write manifest is mock + live_writes_locked, and the demo state records no live connector', () => {
  const m = loadManifestsDir(path.join(ROOT, 'connectors', 'manifests'));
  for (const x of m.values()) if (['write', 'financial', 'external-message'].includes(x.side_effect)) { assert.equal(x.transport, 'mock', x.id); assert.equal(x.live_writes_locked, true, x.id); }
  const biz = fs.readFileSync(path.join(ROOT, 'businesses', 'hotel-001', 'business.yaml'), 'utf8'); assert.match(biz, /live_writes: false/);
});

test('the default workspace (no --dir) is the repo businesses/hotel-001 but tests never write there: state dir is only created under --dir', async () => {
  const repoState = path.join(ROOT, 'businesses', 'hotel-001', '.eba'); const had = fs.existsSync(repoState);
  await eba(['demo', 'hotel-001', '--scenario', 'handoff'], ws()); assert.equal(fs.existsSync(repoState), had);
});
