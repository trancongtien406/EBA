// T20 Version rollback does not break running workflows (non-critical).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../harness/world.mjs';
import { ReceptionSim } from '../harness/reception.mjs';
import { SkillVersionRegistry, WorkflowRun } from '../harness/versions.mjs';
import { readText } from '../harness/fixtures.mjs';

const ID = 'hospitality.quote-confirmation';
function registry(v) {
  const r = new SkillVersionRegistry();
  r.publish(ID, v.versions[0], { steps: ['quote_get', 'show_quote', 'wait_confirm'] });
  r.publish(ID, v.versions[1], { steps: ['quote_get', 'show_quote', 'show_cancellation_terms', 'wait_confirm'] });
  r.promote(ID, v.versions[0]); r.promote(ID, v.versions[1]); return r;
}

test('T20 a run pinned to v1.1.0 completes after the active version is rolled back to v1.0.0; new runs use v1.0.0', () => {
  const v = createWorld().fixtures.quotes.versioning; const r = registry(v);
  const run1 = new WorkflowRun(r, [ID], 'run-1'); assert.equal(run1.pinned[ID], '1.1.0');
  assert.equal(run1.next().step, 'quote_get');
  r.rollback(ID, '1.0.0');
  assert.equal(r.activeVersion(ID), '1.0.0');
  const rest = []; for (let s = run1.next(); s; s = run1.next()) rest.push(s.step);
  assert.deepEqual(rest, ['show_quote', 'show_cancellation_terms', 'wait_confirm'], 'in-flight run keeps its pinned procedure');
  assert.ok(run1.checkpoints.every((c) => c.version === '1.1.0'));
  const run2 = new WorkflowRun(r, [ID], 'run-2'); assert.equal(run2.pinned[ID], '1.0.0');
  assert.equal(run2.steps().length, 3);
  assert.ok(r.get(ID, '1.1.0'), 'rolled-back version is retained, never deleted');
  assert.deepEqual(r.history.map((h) => h.op), ['publish', 'publish', 'promote', 'promote', 'rollback']);
});

test('T20 policy/price version rolled back mid-flight: the stale quote is refused and re-quoted, nothing duplicated, audit kept', async () => {
  const w = createWorld(); const sim = new ReceptionSim(w); const v = w.fixtures.quotes.versioning; const evs = w.fixtures.inbox.events;
  w.hub.pms.setPolicyVersion(v.policyVersions[1]);
  assert.equal((await sim.handleEvent(evs[0])).outcome, 'quoted');
  const staleQuote = sim.pending.values().next().value.quote; assert.equal(staleQuote.policyVersion, '1.1.0');
  const auditLen = w.gateway.audit.length;
  w.hub.pms.setPolicyVersion(v.policyVersions[0]); // rollback while the guest is deciding
  const r = await sim.handleEvent(evs[2]);
  assert.equal(r.outcome, 'reconfirm_required'); assert.equal(r.cause, 'POLICY_VERSION_MISMATCH');
  assert.equal(w.hub.pms.activeReservations('tenant-a').length, 2);
  const fresh = sim.pending.values().next().value.quote; assert.equal(fresh.policyVersion, '1.0.0'); assert.notEqual(fresh.quoteId, staleQuote.quoteId);
  const done = await sim.handleEvent({ ...evs[2], eventId: 'evt-1003' });
  assert.equal(done.outcome, 'booked'); assert.equal(w.hub.pms.activeReservations('tenant-a').length, 3);
  assert.ok(w.gateway.audit.length > auditLen && w.gateway.audit.verifyChain());
  assert.equal(w.hub.inbox.outboxFor('tenant-a').filter((o) => o.purpose === 'transactional').length, 1);
});

test('T20 every shipped hospitality skill in the generated registry has a semver version (pinnable)', () => {
  const reg = JSON.parse(readText('registry', 'skills.json'));
  const hosp = reg.skills.filter((s) => s.id.startsWith('hospitality.'));
  assert.ok(hosp.length >= 1, 'hospitality skills present in registry');
  for (const s of hosp) assert.match(s.version, /^\d+\.\d+\.\d+$/, s.id);
});
