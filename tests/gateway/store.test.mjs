// Persistence: file-backed JSONL store (atomic append, fsync, replay-on-open), crash recovery, audit tamper detection.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { world, tmpDir, A, WRITE, PUBLISH, FileStore, MemoryStore, ConnectorError } from './helpers.mjs';
import { StoreCorruptionError, AuditTamperError } from '../../packages/policy-gateway/index.mjs';

const reopen = (w0, dir, extra = {}) => world({ store: new FileStore({ dir }), clock: w0.clock, authenticator: w0.authenticator, tokens: w0.tokens, adapter: w0.adapter, ...extra });

test('FileStore: records are durable JSONL lines (0600), replayed on open, kv semantics survive put/del', () => {
  const dir = tmpDir('fs'); const s = new FileStore({ dir }); const c = s.collection('things');
  c.put('a', { n: 1 }); c.put('b', { n: 2 }); c.put('a', { n: 3 }); c.del('b'); c.append({ log: 1 });
  assert.equal(fs.statSync(path.join(dir, 'things.jsonl')).mode & 0o777, 0o600);
  s.close();
  const c2 = new FileStore({ dir }).collection('things');
  assert.deepEqual(c2.entries(), [['a', { n: 3 }]]); assert.deepEqual(c2.all(), [{ log: 1 }]);
  const raw = fs.readFileSync(path.join(dir, 'things.jsonl'), 'utf8'); assert.ok(raw.endsWith('\n')); assert.equal(raw.trim().split('\n').length, 5);
  assert.throws(() => new FileStore({ dir }).collection('../evil'), /bad collection/);
});

test('MemoryStore returns copies: callers cannot mutate stored state', () => {
  const c = new MemoryStore().collection('x'); c.put('k', { a: { b: 1 } }); const v = c.get('k'); v.a.b = 9; assert.equal(c.get('k').a.b, 1);
});

test('crash recovery: a torn trailing write is truncated, reported and audited; all acknowledged records survive', async () => {
  const dir = tmpDir('crash'); const w = world({ store: new FileStore({ dir }) });
  await w.call('agent', 'crm.contact_upsert', WRITE(1)); const n = w.gw.audit.length; const head = w.gw.audit.head();
  w.gw.close(); // process dies mid-append: half a JSON line, no newline
  fs.appendFileSync(path.join(dir, 'audit.jsonl'), '{"seq":99,"id":"aud-0009');
  fs.appendFileSync(path.join(dir, 'invocations.jsonl'), '{"_op":"put","key":"x');
  const w2 = reopen(w, dir);
  assert.equal(w2.gw.audit.verifyChain({ expectedHead: head }), true);
  assert.equal(w2.gw.audit.length, n + 2, 'two recovery notes appended after the surviving entries');
  assert.deepEqual(w2.gw.audit.entries().slice(n).map((e) => e.eventType), ['store.recovered_torn_write', 'store.recovered_torn_write']);
  assert.ok(fs.readFileSync(path.join(dir, 'audit.jsonl'), 'utf8').split('\n').every((l) => l === '' || JSON.parse(l)));
  const replay = await w2.call('agent', 'crm.contact_upsert', WRITE(1));
  assert.deepEqual([replay.replayed, replay.ok], [true, true]); assert.equal(w2.adapter.callsTo('crm.contact_upsert').length, 1, 'idempotency survived the restart');
});

test('crash during execution: in-flight invocation becomes UNKNOWN on restart and is reconciled before any retry', async () => {
  const dir = tmpDir('inflight'); const w = world({ store: new FileStore({ dir }) }); const input = { requestId: 'req-rsv-0009', quoteId: 'Q1', availabilityToken: 'a', roomType: 'STD', arrivalDate: '2026-12-10', departureDate: '2026-12-11', adults: 1, guestContactRef: 'G-1', expectedTotalMinor: 100 };
  let hang; w.adapter.handlers['pms.reservation_create'] = () => new Promise((r) => { hang = r; }); // never answers: "process killed" while the provider may have written
  w.call('agent', 'pms.reservation_create', input); await new Promise((r) => setImmediate(r));
  assert.equal(w.gw.getInvocation(A, 'pms.reservation_create', input.requestId).state, 'in_progress');
  w.gw.close();
  const w2 = reopen(w, dir); w2.adapter.calls.length = 0;
  assert.equal(w2.gw.getInvocation(A, 'pms.reservation_create', input.requestId).state, 'unknown');
  assert.ok(w2.gw.audit.entries().some((e) => e.eventType === 'recovery.marked_unknown'));
  w2.adapter.handlers['pms.reservation_get'] = () => ({ reservationId: 'RSV-77', status: 'confirmed', totalMinor: 100 }); // provider did write
  const r = await w2.call('agent', 'pms.reservation_create', input);
  assert.deepEqual([r.ok, r.reasonCode], [true, 'RECONCILED']); assert.equal(w2.adapter.callsTo('pms.reservation_create').length, 0, 'never re-executed');
  hang?.({});
});

test('approvals persist across restart: pending stays pending, consumed approvals cannot be replayed after a crash, kill switch persists', async () => {
  const dir = tmpDir('appr'); const w = world({ store: new FileStore({ dir }) });
  const pend = await w.call('agent', 'social.post_publish', PUBLISH(1));
  const id = await w.approved('agent', 'social.post_publish', PUBLISH(2));
  assert.equal((await w.call('agent', 'social.post_publish', PUBLISH(2), { approvalId: id })).ok, true);
  w.gw.setKillSwitch('tool', 'pms.metrics_daily'); w.gw.pinVersion('pms.quote_get', '0.1.0'); w.gw.close();
  const w2 = reopen(w, dir);
  assert.deepEqual(w2.gw.listPending({ tenantId: A }).map((a) => a.id), [pend.approval.id]);
  assert.equal(w2.gw.approve(pend.approval.id, w2.tokens.mgr).ok, true, 'a pending approval can be decided after restart');
  assert.equal(w2.gw.getApproval(id).state, 'consumed');
  const other = await w2.call('agent', 'social.post_publish', PUBLISH(3), { approvalId: id });
  assert.deepEqual([other.reasonCode, other.detail], ['APPROVAL_INVALID', 'replay']);
  assert.equal((await w2.call('agent', 'social.post_publish', PUBLISH(2), { approvalId: id })).replayed, true, 'same result, no second publish');
  assert.equal(w2.adapter.callsTo('social.post_publish').length, 1);
  assert.equal((await w2.call('agent', 'pms.metrics_daily', { date: '2026-11-28' })).reasonCode, 'KILL_SWITCH_ACTIVE');
  const nextId = (await w2.call('agent', 'social.post_publish', PUBLISH(4))).approval.id; assert.notEqual(nextId, pend.approval.id); assert.notEqual(nextId, id);
});

test('budget spend persists and is enforced after restart', async () => {
  const dir = tmpDir('bud'); const gw = { budgets: { [A]: 60 }, costs: { 'crm.contact_upsert': 30 } };
  const w = world({ store: new FileStore({ dir }), gw }); await w.call('agent', 'crm.contact_upsert', WRITE(1)); await w.call('agent', 'crm.contact_upsert', WRITE(2)); w.gw.close();
  const w2 = reopen(w, dir, { gw }); assert.equal(w2.gw.budgetSpent(A), 60);
  assert.equal((await w2.call('agent', 'crm.contact_upsert', WRITE(3))).reasonCode, 'BUDGET_EXCEEDED');
});

test('audit tamper detection: edited, deleted or reordered lines are detected on open (fail closed) and by verifyChain', async () => {
  const dir = tmpDir('tamper'); const w = world({ store: new FileStore({ dir }) });
  for (let i = 1; i <= 4; i++) await w.call('agent', 'crm.contact_upsert', WRITE(i));
  const head = w.gw.audit.head(); w.gw.close();
  const file = path.join(dir, 'audit.jsonl'); const orig = fs.readFileSync(file, 'utf8'); const lines = orig.trim().split('\n');
  // 1. edit a decision in the middle
  fs.writeFileSync(file, lines.map((l, i) => (i === 1 ? l.replace('"decision":"ALLOW"', '"decision":"DENY "') : l)).join('\n') + '\n');
  assert.throws(() => reopen(w, dir), AuditTamperError);
  const lax = reopen(w, dir, { gw: { strictAudit: false } }); assert.equal(lax.gw.audit.verifyChain(), false); assert.equal(lax.gw.audit.firstInvalid(), 2); lax.gw.close();
  // 2. delete a middle line
  fs.writeFileSync(file, lines.filter((_, i) => i !== 1).join('\n') + '\n'); assert.throws(() => reopen(w, dir), AuditTamperError);
  // 3. swap two lines
  const sw = [...lines]; [sw[1], sw[2]] = [sw[2], sw[1]]; fs.writeFileSync(file, sw.join('\n') + '\n'); assert.throws(() => reopen(w, dir), AuditTamperError);
  // 4. tail truncation is invisible to the chain alone but caught against an externally anchored head
  fs.writeFileSync(file, lines.slice(0, -2).join('\n') + '\n');
  const t = reopen(w, dir); assert.equal(t.gw.audit.verifyChain(), true); assert.equal(t.gw.audit.verifyChain({ expectedHead: head }), false); t.gw.close();
  // 5. restored file is clean again
  fs.writeFileSync(file, orig); const ok = reopen(w, dir); assert.equal(ok.gw.audit.verifyChain({ expectedHead: head }), true);
});

test('a corrupt COMPLETE line (not a torn tail) fails closed with StoreCorruptionError', () => {
  const dir = tmpDir('corrupt'); const s = new FileStore({ dir }); s.collection('x').put('a', 1); s.close();
  fs.appendFileSync(path.join(dir, 'x.jsonl'), 'not json\n{"_op":"put","key":"b","value":2}\n');
  assert.throws(() => new FileStore({ dir }).collection('x'), StoreCorruptionError);
});

test('file store and memory store produce the same decisions and the same audit chain (minus nothing)', async () => {
  const run = async (store) => { const w = world({ store }); await w.call('agent', 'crm.contact_upsert', WRITE(1)); await w.call('agent', 'pms.availability_search', { arrivalDate: '2026-12-10', departureDate: '2026-12-11' }); await w.call('agent', 'social.post_publish', PUBLISH(1)); return w.gw.audit.entries().map((e) => e.hash); };
  assert.deepEqual(await run(new MemoryStore()), await run(new FileStore({ dir: tmpDir('eq') })));
});

test('persistResults:false keeps digests only; replays after restart say the result is unavailable', async () => {
  const dir = tmpDir('nores'); const gw = { persistResults: false }; const w = world({ store: new FileStore({ dir }), gw }); await w.call('agent', 'crm.contact_upsert', WRITE(1)); w.gw.close();
  assert.ok(!fs.readFileSync(path.join(dir, 'invocations.jsonl'), 'utf8').includes('"echo"'));
  const w2 = reopen(w, dir, { gw }); const r = await w2.call('agent', 'crm.contact_upsert', WRITE(1)); assert.deepEqual([r.replayed, r.resultUnavailable, r.result], [true, true, null]);
});

test('queued tasks are memory only: tokens are never written to any store file', async () => {
  const dir = tmpDir('tok'); const w = world({ store: new FileStore({ dir }) }); w.gw.enqueue({ token: w.tokens.agent, toolId: 'crm.contact_upsert', input: WRITE(1) }); await w.gw.drain();
  for (const f of fs.readdirSync(dir)) { const t = fs.readFileSync(path.join(dir, f), 'utf8'); for (const tok of Object.values(w.tokens)) assert.ok(!t.includes(tok), f); }
});
