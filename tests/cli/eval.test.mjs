import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eba } from './helpers.mjs';

test('eba eval hospitality: per-case table and critical gate', () => {
  const r = eba(['eval', 'hospitality', '--json']);
  const j = JSON.parse(r.stdout);
  assert.equal(j.results.length, 20);
  assert.equal(j.gate.critical, 13);
  assert.equal(r.code, j.gate.passed && j.allPassed ? 0 : 1);
  assert.equal(r.code, 0, JSON.stringify(j.results.filter((x) => !x.passed).map((x) => x.id)));
  const t = eba(['eval', 'hospitality']);
  assert.match(t.stdout, /critical gate: 13\/13 PASS/);
});

test('eba eval rejects unknown fixture and unknown pack', () => {
  assert.equal(eba(['eval', 'hospitality', '--fixture', 'v9']).code, 1);
  assert.equal(eba(['eval', 'nope']).code, 2);
});

test('eba validate / registry validate map to validator exit codes', () => {
  const v = eba(['validate', '--json']);
  assert.ok([0, 1].includes(v.code));
  const j = JSON.parse(v.stdout);
  assert.equal(j.validatorExit === 0, v.code === 0);
});
