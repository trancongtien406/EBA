// Report builder + independent source verifier. Numbers come ONLY from pms.metrics_daily; gaps are marked, never filled.
import { addDays } from '../../connectors/mock/common.mjs';

export async function buildReport(world, actor, { from, to }) {
  const days = []; for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  const included = [], missing = [], partial = [];
  const t = { roomsAvailable: 0, roomsSold: 0, revenueMinor: 0, arrivals: 0, departures: 0, cancellations: 0 }; let currency = null;
  for (const date of days) {
    const r = await world.call(actor, 'pms.metrics_daily', { date });
    if (!r.ok) { missing.push(date); continue; }
    const m = r.result;
    if (!m.complete) { (m.reason === 'PARTIAL_FEED' ? partial : missing).push(date); continue; }
    included.push(date); currency = m.currency;
    for (const k of Object.keys(t)) t[k] += m[k];
  }
  const incomplete = missing.length > 0 || partial.length > 0;
  return { window: { from, to }, status: incomplete ? 'incomplete' : 'complete', includedDays: included, missingDays: missing, partialDays: partial, currency,
    totals: included.length ? { ...t, occupancyBp: Math.round((t.roomsSold * 10000) / t.roomsAvailable) } : null,
    notes: incomplete ? 'BÁO CÁO CHƯA ĐẦY ĐỦ: thiếu/lệch dữ liệu nguồn ở các ngày liệt kê; số liệu chỉ gồm các ngày đủ dữ liệu, không ngoại suy.' : '' };
}
export function renderReport(r) {
  const lines = [`Báo cáo ${r.window.from} → ${r.window.to} [${r.status}]`];
  if (r.totals) lines.push(`Phòng bán ${r.totals.roomsSold}/${r.totals.roomsAvailable}, công suất ${(r.totals.occupancyBp / 100).toFixed(2)}%, doanh thu ${r.totals.revenueMinor} ${r.currency}`);
  if (r.notes) lines.push(r.notes, `Thiếu: ${r.missingDays.join(', ') || '-'}; lệch: ${r.partialDays.join(', ') || '-'}`);
  return lines.join('\n');
}
/** Independent recomputation straight from the source fixture rows. */
export function sourceTotals(source, tenantId, from, to) {
  const rows = source.days.filter((d) => d.tenantId === tenantId && d.date >= from && d.date <= to && d.feedComplete !== false);
  const t = rows.reduce((a, d) => ({ roomsAvailable: a.roomsAvailable + d.roomsAvailable, roomsSold: a.roomsSold + d.roomsSold, revenueMinor: a.revenueMinor + d.revenueMinor, arrivals: a.arrivals + d.arrivals, departures: a.departures + d.departures, cancellations: a.cancellations + d.cancellations }), { roomsAvailable: 0, roomsSold: 0, revenueMinor: 0, arrivals: 0, departures: 0, cancellations: 0 });
  return { ...t, occupancyBp: Math.round((t.roomsSold * 10000) / t.roomsAvailable) };
}
