// The `when` expression language: deterministic, safe (no eval/Function), and the real policies/*.yaml coverage report.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseCondition, compileCondition, evaluate, ConditionSyntaxError, PolicySet } from '../../packages/policy-gateway/index.mjs';
import { loadPolicies } from '../harness/fixtures.mjs';

const ev = (src, facts = {}) => evaluate(parseCondition(src), facts).value;

test('grammar: comparisons, boolean operators, precedence, parentheses, in / not in, symbols and literals', () => {
  assert.equal(ev('a.fee > 0 or a.refund > 0', { a: { fee: 0, refund: 3 } }), true);
  assert.equal(ev('a.fee > 0 or a.refund > 0', { a: { fee: 0, refund: 0 } }), false);
  assert.equal(ev("t in [marketing, follow_up] and r.opted_out == true", { t: 'marketing', r: { opted_out: true } }), true);
  assert.equal(ev('t in [marketing, follow_up]', { t: 'service_reply' }), false);
  assert.equal(ev('t not in [marketing]', { t: 'service_reply' }), true);
  assert.equal(ev('r.consent != granted', { r: { consent: 'none' } }), true);
  assert.equal(ev('r.consent != granted', { r: { consent: 'granted' } }), false);
  assert.equal(ev('x == "a b"', { x: 'a b' }), true);
  assert.equal(ev('x >= -2 and x <= 2.5', { x: -2 }), true);
  assert.equal(ev('always'), true); assert.equal(ev('never'), false);
  assert.equal(ev('not a or b', { a: true, b: false }), false, 'not binds tighter than or');
  assert.equal(ev('a or b and c', { a: true, b: false, c: false }), true, 'and binds tighter than or');
  assert.equal(ev('(a or b) and c', { a: true, b: false, c: false }), false);
  assert.equal(ev('tool.side_effect in [write, financial, external-message] and mode == dry_run', { tool: { side_effect: 'external-message' }, mode: 'dry_run' }), true);
  assert.equal(ev('x == null', { x: null }), true);
});

test('missing facts never satisfy an ordering and never throw: undefined == x is false, undefined != x is true', () => {
  assert.equal(ev('a.b > 0', {}), false); assert.equal(ev('a.b == 0', {}), false); assert.equal(ev('a.b != 0', {}), true); assert.equal(ev('a.b < 5', { a: { b: 'x' } }), false);
  assert.deepEqual(evaluate(parseCondition('a.b > 0 or c'), {}).missing, ['a.b', 'c']);
});

test('narrative (prose) conditions do not parse and are never evaluated', () => {
  for (const prose of ['budget exceeded', 'tenant_id missing', 'quote valid and guest_confirmed == true and idempotency_key present', 'message_type == service_reply and conversation initiated by the guest', 'credential revoked', '']) {
    assert.equal(compileCondition(prose).kind, 'narrative', prose);
  }
  assert.throws(() => parseCondition('a ==='), ConditionSyntaxError);
  assert.throws(() => parseCondition('(a'), ConditionSyntaxError);
  assert.throws(() => parseCondition('"unterminated'), ConditionSyntaxError);
});

test('safe by construction: no code execution, no prototype access, bounded size and depth', () => {
  globalThis.__pwned = false;
  for (const evil of ['constructor.constructor("globalThis.__pwned=true")()', '__proto__.polluted == 1', 'a; globalThis.__pwned = true', 'process.exit(1)', '${1+1}', 'a.b()', 'require("fs")', '`x`', 'a[0]', 'a + 1', '1; 2']) {
    const c = compileCondition(evil);
    if (c.kind === 'expr') assert.equal(evaluate(c.ast, {}).value, false, evil);
  }
  assert.equal(globalThis.__pwned, false);
  assert.equal(ev('constructor.name == x', { x: 'Object' }), false, 'inherited properties are invisible');
  assert.equal(ev('__proto__.x == 1', {}), false); assert.equal({}.polluted, undefined);
  assert.equal(compileCondition('a == 1 '.repeat(200)).kind, 'narrative', 'over-long conditions are rejected');
  assert.equal(compileCondition('('.repeat(60) + 'a' + ')'.repeat(60)).kind, 'narrative', 'deep nesting is rejected');
  const src = fs.readFileSync(new URL('../../packages/policy-gateway/src/expr.mjs', import.meta.url), 'utf8');
  assert.ok(!/\beval\s*\(|new Function|Function\s*\(|\bimport\s*\(/.test(src.replace(/\/\/.*$/gm, '')), 'evaluator source contains no eval/Function');
});

test('real policies: AR-001..AR-007 and AR-015 are enforced expressions; coverage is reported for every rule', () => {
  const ps = new PolicySet(loadPolicies()); const cov = Object.fromEntries(ps.coverage().map((r) => [r.id, r.status]));
  for (const id of ['AR-001', 'AR-003', 'AR-005', 'AR-006', 'AR-007', 'AR-015']) assert.equal(cov[id], 'enforced', id);
  for (const id of ['AR-002', 'AR-004', 'AR-008', 'AR-010']) assert.equal(cov[id], 'annotation', id);
  for (const id of ['AR-011', 'AR-012', 'AR-013', 'AR-014', 'DD-001', 'DD-006', 'DD-009', 'DD-010', 'DD-012']) assert.equal(cov[id], 'builtin', id);
  for (const id of ['CO-001', 'CO-002', 'CO-005']) assert.equal(cov[id], 'builtin', id + ' is enforced via AR-006/AR-007 and the ConsentRegistry');
  assert.equal(cov['CO-006'], 'narrative', 'spam heuristics (SPAM_R4) are NOT enforced: documented gap');
  assert.ok(ps.coverage().every((r) => ['enforced', 'builtin', 'annotation', 'narrative'].includes(r.status)));
  const sk = ps.evaluate('pms.reservation_create', { tenant_id: 't', mode: 'live', tool: {} });
  assert.deepEqual(sk.skipped.map((s) => s.id), ['AR-009'], 'rules whose fact namespaces are unavailable are reported, not silently passed');
  assert.deepEqual(ps.evaluate('pms.reservation_create', { tenant_id: 't', mode: 'live', tool: {} }, { strict: true }).matched.map((r) => r.id), ['AR-009'], 'strict mode fails closed');
});
