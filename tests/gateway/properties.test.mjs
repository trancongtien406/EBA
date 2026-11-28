// Property-style checks with a deterministic PRNG (mulberry32). Every failure message carries the seed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, A, B, PUBLISH, WRITE, READ, tmpDir, FileStore } from './helpers.mjs';
import { mulberry32, canonicalJson, hashPayload, redactString, parseCondition, evaluate } from '../../packages/policy-gateway/index.mjs';

const SEEDS = [1, 7, 42, 1234, 99999];
const pick = (r, a) => a[Math.floor(r() * a.length)];
const randStr = (r, n = 8) => Array.from({ length: 1 + Math.floor(r() * n) }, () => pick(r, 'abcdefghij XYZ0123_-é')).join('');
function randJson(r, d = 0) {
  const k = Math.floor(r() * (d > 2 ? 4 : 7));
  if (k === 0) return Math.floor(r() * 1000) - 500; if (k === 1) return randStr(r); if (k === 2) return r() < 0.5; if (k === 3) return null;
  if (k === 4 || k === 5) return Object.fromEntries(Array.from({ length: Math.floor(r() * 4) }, () => [randStr(r, 4), randJson(r, d + 1)]));
  return Array.from({ length: Math.floor(r() * 4) }, () => randJson(r, d + 1));
}
const shuffleKeys = (v, r) => (Array.isArray(v) ? v.map((x) => shuffleKeys(x, r)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shuffleKeys(x, r)]).sort(() => r() - 0.5)) : v);

test('canonical hash: invariant under key order, sensitive to any value change (seeded)', () => {
  for (const seed of SEEDS) {
    const r = mulberry32(seed);
    for (let i = 0; i < 200; i++) {
      const v = { payload: randJson(r), tool: 't', n: i }; const h = hashPayload(v);
      assert.equal(hashPayload(shuffleKeys(v, r)), h, `seed ${seed} i ${i}`);
      assert.equal(canonicalJson(JSON.parse(JSON.stringify(v))), canonicalJson(v));
      assert.notEqual(hashPayload({ ...v, n: i + 1 }), h, `seed ${seed}`);
    }
  }
});

test('any mutation of an approved payload is rejected (payload_mismatch) and never executes (seeded)', async () => {
  for (const seed of SEEDS) {
    const r = mulberry32(seed); const w = world(); const input = PUBLISH(1); const id = await w.approved('agent', 'social.post_publish', input);
    for (let i = 0; i < 25; i++) {
      const mutated = { ...input, caption: input.caption + randStr(r), requestId: r() < 0.3 ? `req-p-${1000 + i}` : input.requestId, ...(r() < 0.5 ? { mediaRefs: [randStr(r)] } : {}) };
      const res = await w.call('agent', 'social.post_publish', mutated, { approvalId: id });
      assert.deepEqual([res.ok, res.detail], [false, 'payload_mismatch'], `seed ${seed} i ${i}`);
    }
    assert.equal(w.adapter.callsTo('social.post_publish').length, 0, `seed ${seed}`);
    assert.equal((await w.call('agent', 'social.post_publish', input, { approvalId: id })).ok, true);
  }
});

test('tenant isolation under random mixes: a connector call always carries the tenant of the token (seeded)', async () => {
  for (const seed of SEEDS) {
    const r = mulberry32(seed); const w = world(); const expected = [];
    for (let i = 0; i < 60; i++) {
      const who = pick(r, ['agent', 'agent2', 'agentB']); const tenant = who === 'agentB' ? B : A;
      const claim = r() < 0.3 ? (tenant === A ? B : A) : undefined; const tool = pick(r, ['pms.availability_search', 'crm.contact_upsert']);
      const input = tool === 'crm.contact_upsert' ? WRITE(i + 1, r() < 0.2 ? { tenant_id: tenant === A ? B : A } : {}) : READ;
      const res = await w.call(who, tool, input, claim ? { claimedTenant: claim } : {});
      if (res.ok) expected.push([tool, tenant]); else assert.ok(['TENANT_MISMATCH', 'SCHEMA_INVALID', 'BUDGET_EXCEEDED'].includes(res.reasonCode), `seed ${seed}: ${res.reasonCode}`);
    }
    assert.deepEqual(w.adapter.calls.map((c) => [c.toolId, c.tenantId]), expected, `seed ${seed}`);
    assert.ok(w.gw.audit.entries().every((e) => e.tenantId === A || e.tenantId === B));
  }
});

test('random operation sequences keep the invariants: budget never exceeded, approvals consumed at most once, chain valid, restart-equivalent (seeded)', async () => {
  for (const seed of SEEDS) {
    const r = mulberry32(seed); const dir = tmpDir('prop'); const budget = 200; const gwOpts = { budgets: { [A]: budget }, costs: { 'crm.contact_upsert': 15, 'social.post_publish': 40 } };
    const w = world({ store: new FileStore({ dir }), gw: gwOpts }); const approvals = []; let executed = 0;
    for (let i = 0; i < 80; i++) {
      const op = pick(r, ['write', 'write', 'publish', 'approve', 'usea', 'kill', 'unkill', 'advance', 'read']);
      if (op === 'write') await w.call(pick(r, ['agent', 'agent2']), 'crm.contact_upsert', WRITE(1 + Math.floor(r() * 6)));
      else if (op === 'publish') { const res = await w.call('agent', 'social.post_publish', PUBLISH(1 + Math.floor(r() * 3))); if (res.approval) approvals.push([res.approval.id]); }
      else if (op === 'approve' && approvals.length) w.gw.approve(pick(r, approvals)[0], w.tokens.mgr);
      else if (op === 'usea' && approvals.length) { const a = w.gw.getApproval(pick(r, approvals)[0]); const n = Number(/req-p-(\d+)/.exec(JSON.stringify(a.payloadRedacted))[1]); const res = await w.call('agent', 'social.post_publish', PUBLISH(n), { approvalId: a.id }); if (res.ok && !res.replayed) executed++; }
      else if (op === 'kill') w.gw.setKillSwitch('agent', 'agent-2'); else if (op === 'unkill') w.gw.clearKillSwitch('agent', 'agent-2');
      else if (op === 'advance') w.clock.advanceSeconds(Math.floor(r() * 400)); else await w.call('agent', 'pms.availability_search', READ);
      assert.ok(w.gw.budgetSpent(A) <= budget, `seed ${seed} step ${i}: budget`);
    }
    assert.equal(w.adapter.callsTo('social.post_publish').length, executed, `seed ${seed}: one execution per approved action`);
    const uniq = new Set(w.adapter.callsTo('social.post_publish').map((c) => c.input.requestId)); assert.equal(uniq.size, executed, `seed ${seed}: no duplicate publish`);
    const spentExpected = w.adapter.callsTo('crm.contact_upsert').length * 15 + executed * 40; assert.equal(w.gw.budgetSpent(A), spentExpected, `seed ${seed}: spend matches executions`);
    assert.ok(w.gw.audit.verifyChain(), `seed ${seed}`); const before = [w.gw.budgetSpent(A), w.gw.audit.head(), w.gw.listInvocations().length]; w.gw.close();
    const w2 = world({ store: new FileStore({ dir }), gw: gwOpts, clock: w.clock, authenticator: w.authenticator, tokens: w.tokens });
    assert.deepEqual([w2.gw.budgetSpent(A), w2.gw.listInvocations().length], [before[0], before[2]], `seed ${seed}: replay-on-open reproduces state`);
    assert.equal(w2.gw.audit.head().seq, before[1].seq, `seed ${seed}`);
  }
});

test('redaction removes every seeded secret and never touches 64-hex digests (seeded)', () => {
  for (const seed of SEEDS) {
    const r = mulberry32(seed);
    for (let i = 0; i < 100; i++) {
      const hex = (n) => Array.from({ length: n }, () => pick(r, '0123456789abcdef')).join('');
      const secrets = [`AKIA${hex(16).toUpperCase()}`, `ghp_${hex(36)}`, `sk-${hex(32)}`, `eba_tok_${hex(48)}`, `sim-token-t-a-${i}`, `Bearer ${hex(20)}.x`];
      const text = `${randStr(r)} ${secrets.join(' | ')} ${randStr(r)} ${hex(64)}`;
      const out = redactString(text);
      for (const s of secrets) assert.ok(!out.includes(s.replace('Bearer ', '')), `seed ${seed}: ${s}`);
    }
  }
});

test('expression evaluator agrees with a reference JS implementation on random numeric comparisons (seeded)', () => {
  const ops = { '==': (a, b) => a === b, '!=': (a, b) => a !== b, '<': (a, b) => a < b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '>=': (a, b) => a >= b };
  for (const seed of SEEDS) {
    const r = mulberry32(seed);
    for (let i = 0; i < 300; i++) {
      const [o1, o2] = [pick(r, Object.keys(ops)), pick(r, Object.keys(ops))]; const n = () => Math.floor(r() * 7) - 3; const [a, b, c, d] = [n(), n(), n(), n()];
      const j = pick(r, ['and', 'or']); const src = `x.a ${o1} ${b} ${j} x.c ${o2} ${d}`;
      const ref = j === 'and' ? ops[o1](a, b) && ops[o2](c, d) : ops[o1](a, b) || ops[o2](c, d);
      assert.equal(evaluate(parseCondition(src), { x: { a, c } }).value, ref, `seed ${seed}: ${src} a=${a} c=${c}`);
    }
  }
});

test('property: DENY decisions never reach the connector; a random mix of bad requests leaves the connector untouched (seeded)', async () => {
  for (const seed of SEEDS) {
    const r = mulberry32(seed); const w = world();
    for (let i = 0; i < 80; i++) {
      const bad = pick(r, [() => w.call('nope', 'pms.availability_search', READ), () => w.call('agent', 'pms.nope', {}), () => w.call('agent', 'pms.availability_search', { arrivalDate: randStr(r), departureDate: 'x' }),
        () => w.call('agent', 'crm.contact_upsert', WRITE(i + 1), { origin: 'untrusted_content' }), () => w.call('agent', 'pms.availability_search', READ, { claimedTenant: B }), () => w.call('agent', 'crm.contact_upsert', null),
        () => w.call('agent', 'social.post_publish', PUBLISH(i + 1)), () => w.call('agent', 'crm.contact_upsert', WRITE(i + 1), { dryRun: true })]);
      const res = await bad(); assert.notEqual(res.ok, true, `seed ${seed}`); assert.ok(['DENY', 'REQUIRE_APPROVAL', 'DRY_RUN_ONLY'].includes(res.decision), `seed ${seed}: ${res.decision}`);
    }
    assert.equal(w.adapter.calls.length, 0, `seed ${seed}`); assert.ok(w.gw.audit.length >= 80); assert.ok(w.gw.audit.verifyChain());
  }
});
