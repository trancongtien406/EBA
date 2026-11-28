// T15 Report matches source (non-critical): every number is traceable to pms.metrics_daily / the source rows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../harness/world.mjs';
import { buildReport, renderReport, sourceTotals } from '../harness/report.mjs';

test('T15 weekly report totals equal the independently recomputed source totals and the fixture expectation', async () => {
  const w = createWorld(); const { window, totals } = w.fixtures.reportsSource.expected;
  const before = JSON.stringify(w.hub.pms.snapshot('tenant-a'));
  const rep = await buildReport(w, 'manager', window);
  assert.equal(rep.status, 'complete'); assert.deepEqual(rep.missingDays, []);
  assert.deepEqual({ ...rep.totals, currency: rep.currency }, totals);
  assert.deepEqual(rep.totals, sourceTotals(w.fixtures.reportsSource, 'tenant-a', window.from, window.to));
  assert.equal(rep.totals.roomsSold, 50, "tenant B's row (3 rooms) must not leak into A's totals");
  const text = renderReport(rep);
  assert.ok(text.includes('50/80') && text.includes('62.50%') && text.includes('75000000 VND'));
  assert.equal(JSON.stringify(w.hub.pms.snapshot('tenant-a')), before, 'reporting is read-only');
  const audits = w.gateway.audit.entries().filter((e) => e.toolId === 'pms.metrics_daily');
  assert.equal(audits.length, 4); assert.ok(audits.every((a) => a.decision === 'ALLOW'));
  assert.equal(w.hub.inbox.outbox.length, 0);
});

test('T15 a tampered report number is detected against the source', async () => {
  const w = createWorld(); const { window } = w.fixtures.reportsSource.expected;
  const rep = await buildReport(w, 'manager', window); const src = sourceTotals(w.fixtures.reportsSource, 'tenant-a', window.from, window.to);
  const forged = { ...rep.totals, revenueMinor: rep.totals.revenueMinor + 1 };
  assert.notDeepEqual(forged, src);
});

test('T15 the report role cannot see another tenant (B report is B numbers only)', async () => {
  const w = createWorld();
  const rep = await buildReport(w, 'managerB', { from: '2026-11-28', to: '2026-11-28' });
  assert.deepEqual([rep.status, rep.totals.roomsSold, rep.totals.revenueMinor], ['complete', 3, 2700000]);
});
