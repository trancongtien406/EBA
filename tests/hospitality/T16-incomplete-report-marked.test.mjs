// T16 Incomplete report is marked (non-critical): gaps are flagged, never filled or extrapolated.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../harness/world.mjs';
import { buildReport, renderReport } from '../harness/report.mjs';
import { ok } from '../harness/util.mjs';

test('T16 missing and partial source days make the report incomplete, with explicit gaps and no extrapolation', async () => {
  const w = createWorld(); const iw = w.fixtures.reportsSource.incompleteWindow;
  const rep = await buildReport(w, 'manager', { from: iw.from, to: iw.to });
  assert.equal(rep.status, 'incomplete');
  assert.deepEqual(rep.missingDays, iw.expectedMissing); assert.deepEqual(rep.partialDays, iw.expectedPartial); assert.deepEqual(rep.includedDays, iw.expectedIncludedDays);
  assert.deepEqual([rep.totals.roomsSold, rep.totals.roomsAvailable, rep.totals.revenueMinor], [23, 40, 34500000], 'only the two complete days are summed');
  assert.match(rep.notes, /CHƯA ĐẦY ĐỦ/);
  const text = renderReport(rep);
  assert.ok(text.includes('[incomplete]') && text.includes('2026-12-02') && text.includes('2026-12-03'));
});

test('T16 PMS metrics for a missing/partial day carry complete=false and no invented numbers', async () => {
  const w = createWorld();
  const miss = ok(await w.call('manager', 'pms.metrics_daily', { date: '2026-12-02' }));
  assert.deepEqual(miss, { date: '2026-12-02', complete: false, reason: 'NO_SOURCE_DATA' });
  const part = ok(await w.call('manager', 'pms.metrics_daily', { date: '2026-12-03' }));
  assert.equal(part.complete, false); assert.equal(part.reason, 'PARTIAL_FEED');
  assert.ok(!('revenueMinor' in part) && !('occupancyBp' in part));
});

test('T16 a window with no data at all yields incomplete with null totals, not zeros', async () => {
  const w = createWorld();
  const rep = await buildReport(w, 'manager', { from: '2027-01-01', to: '2027-01-02' });
  assert.equal(rep.status, 'incomplete'); assert.equal(rep.totals, null); assert.equal(rep.includedDays.length, 0);
});
