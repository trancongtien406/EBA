// Pure UI logic (web/state.mjs) and the static ES-module wiring. No browser needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as S from '../../packages/control-center/web/state.mjs';
import { boot, req } from './helpers.mjs';

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'packages', 'control-center', 'web');

test('money: integer VND minor units with dot grouping, never guessed', () => {
  assert.equal(S.formatMoney(1500000), '1.500.000 ₫'); assert.equal(S.formatMoney(0), '0 ₫'); assert.equal(S.formatMoney(999), '999 ₫'); assert.equal(S.formatMoney(-12000), '-12.000 ₫');
  for (const bad of [null, undefined, 1.5, NaN, '100', Infinity]) assert.equal(S.formatMoney(bad), S.NO_DATA, String(bad));
  assert.equal(S.formatMoney(5, 'USD'), '5 USD');
});

test('time: Asia/Ho_Chi_Minh (UTC+7) absolute + Vietnamese relative', () => {
  assert.equal(S.formatAbsolute('2026-12-01T03:05:09.000Z'), '01/12/2026 10:05:09');
  assert.equal(S.formatAbsolute('2026-12-31T20:00:00Z'), '01/01/2027 03:00:00', 'crosses the date line');
  assert.equal(S.formatAbsolute('nonsense'), S.NO_DATA);
  const now = Date.parse('2026-12-01T03:10:00Z');
  assert.equal(S.formatRelative('2026-12-01T03:05:00Z', now), '5 phút trước'); assert.equal(S.formatRelative('2026-12-01T03:09:50Z', now), 'vừa xong');
  assert.equal(S.formatRelative('2026-12-01T05:10:00Z', now), 'sau 2 giờ'); assert.equal(S.formatRelative('2026-11-28T03:10:00Z', now), '3 ngày trước');
  assert.match(S.formatTime('2026-12-01T03:05:00Z', now).text, /5 phút trước · 01\/12\/2026 10:05:00 \(GMT\+7\)/);
  assert.equal(S.formatTime(null, now).text, S.NO_DATA);
});

test('routing: deep links, run ids, unknown screens, badges never invented', () => {
  assert.deepEqual([S.parseRoute('/').screen, S.parseRoute('/approvals', '?id=apr-1').params.id, S.parseRoute('/runs/run%2Fx').id], ['/overview', 'apr-1', 'run/x']);
  assert.equal(S.parseRoute('/runs/abc').screen, '/runs'); assert.equal(S.parseRoute('/nope').view, 'unknown'); assert.equal(S.approvalLink('a b'), '/approvals?id=a%20b');
  assert.deepEqual(S.navBadges(null), { '/approvals': null, '/runs': null });
  assert.deepEqual(S.navBadges({ pendingApprovals: 2, runsByState: { FAILED: 1, NEEDS_RECONCILIATION: 2 } }), { '/approvals': 2, '/runs': 3 });
  assert.deepEqual(S.navBadges({ pendingApprovals: null, runsByState: null }), { '/approvals': null, '/runs': null });
  assert.equal(S.badgeText(150), '99+');
});

test('overview cards: missing sources are "không có dữ liệu" (null), zero stays zero', () => {
  const none = S.overviewCards({ pendingApprovals: null, runsTotal: null, runsByState: null, invocations: null, blockedActions: null, costLedger: { runs: null, gatewayBudgetSpentMinor: null } });
  assert.ok(none.every((c) => c.value === null)); assert.ok(none.every((c) => c.sub === null));
  const some = S.overviewCards({ pendingApprovals: 0, runsTotal: 3, runsByState: { FAILED: 1 }, invocations: { total: 0, byState: {} }, blockedActions: { total: 2, byReason: { X: 2 } }, costLedger: { runs: { byCurrency: { VND: 9000 }, runsWithCost: 2 }, gatewayBudgetSpentMinor: { t1: 30 } } });
  assert.equal(some.find((c) => c.key === 'pending').value, 0); assert.equal(some.find((c) => c.key === 'cost').value, '9.000 ₫'); assert.equal(some.find((c) => c.key === 'budget').value, 't1: 30 ₫');
});

const APPROVAL = { id: 'apr-1', toolId: 'pms.cancel_apply', tenantId: 'hotel-demo', requestedBy: 'booking', riskLevel: 'R3', state: 'pending', payloadRedacted: { requestId: 'r1', expectedFeeMinor: 100000, expectedRefundMinor: 0, reservationId: 'RSV-1' } };
test('approval summary shows exactly what is approved, money in VND', () => {
  const s = S.approvalSummary(APPROVAL);
  assert.ok(s.lines.some((l) => l.label === 'Phí' && l.value === '100.000 ₫' && l.money)); assert.ok(s.lines.some((l) => l.label === 'Hoàn lại' && l.value === '0 ₫'));
  assert.ok(s.lines.some((l) => l.label === 'Mã đặt phòng' && l.value === 'RSV-1')); assert.match(s.confirmText, /pms\.cancel_apply.*hotel-demo.*HASH_MISMATCH/);
  const t = S.approvalSummary({ ...APPROVAL, payloadRedacted: { expectedTotalMinor: 1500000 } }); assert.match(t.headline, /tổng 1\.500\.000 ₫/);
  assert.doesNotThrow(() => S.approvalSummary({ ...APPROVAL, payloadRedacted: null }));
});

test('reject reason, decision permission, in-place state update', () => {
  assert.equal(S.validateReason('').ok, false); assert.equal(S.validateReason('  ab ').ok, false); assert.deepEqual(S.validateReason('  sai gia '), { ok: true, reason: 'sai gia' });
  assert.equal(S.validateReason('x'.repeat(600)).reason.length, 500);
  assert.equal(S.canDecide({ role: 'approver' }, APPROVAL), true); assert.equal(S.canDecide({ role: 'operator' }, APPROVAL), false); assert.equal(S.canDecide({ role: 'approver' }, { ...APPROVAL, state: 'expired' }), false);
  assert.match(S.cannotDecideWhy({ role: 'approver' }, { ...APPROVAL, state: 'expired' }), /Hết hạn/); assert.match(S.cannotDecideWhy({ role: 'viewer' }, APPROVAL), /approver/);
  const res = { id: 'apr-1', decidedBy: 'me', reasonCode: 'APPROVAL_GRANTED', auditCorrelationId: 'corr-9' };
  const after = S.applyDecision(APPROVAL, 'approve', res, '2026-12-01T00:00:00Z');
  assert.deepEqual([after.state, after.approvedBy, APPROVAL.state], ['approved', 'me', 'pending'], 'pure: input untouched');
  assert.equal(S.applyDecision(APPROVAL, 'reject', res).state, 'rejected'); assert.match(S.decisionMessage('approve', res), /Đã duyệt apr-1 bởi me.*corr-9/);
  assert.deepEqual(S.decrementPending({ '/approvals': 2 }), { '/approvals': 1 }); assert.deepEqual(S.decrementPending({ '/approvals': 0 }), { '/approvals': 0 }); assert.deepEqual(S.decrementPending({ '/approvals': null }), { '/approvals': null });
});

test('errors map to a visible message and a recovery action, never silent', () => {
  const E = (status, error, message) => S.errorInfo(Object.assign(new Error(message || error), { status, body: error ? { error } : null }));
  assert.equal(E(401, 'UNAUTHENTICATED').action, 'relogin');
  assert.equal(E(409, 'HASH_MISMATCH').action, 'reload'); assert.match(E(409, 'HASH_MISMATCH').title, /thay đổi/);
  assert.match(E(409, 'APPROVAL_EXPIRED', 'gateway refused: APPROVAL_EXPIRED').title, /hết hạn/);
  assert.match(E(409, 'APPROVAL_NOT_PENDING', 'gateway refused: X').hint, /Tải lại/);
  assert.match(E(403, 'SCOPE_MISSING', 'gateway refused: SCOPE_MISSING (self_approval)').title, /tự duyệt/);
  assert.match(E(403, 'FORBIDDEN', 'role approver required').title, /quyền/); assert.equal(E(403, 'FORBIDDEN', 'role approver required').action, 'relogin');
  assert.equal(E(403, 'ORIGIN').action, 'none'); assert.equal(E(404, 'NOT_FOUND').action, 'reload'); assert.equal(E(500, 'INTERNAL').action, 'retry'); assert.equal(E(429, 'TOO_MANY_STREAMS').action, 'retry');
  assert.equal(E(400, 'REASON_REQUIRED', 'reason needed').title, 'reason needed');
  const net = S.errorInfo(Object.assign(new Error('network'), { status: 0, code: 'NETWORK' })); assert.equal(net.action, 'retry'); assert.match(net.title, /kết nối/);
  assert.equal(S.errorInfo(new TypeError('x is not a function')).code, 'UI_ERROR', 'a UI bug is not reported as a network failure');
  for (const st of [400, 401, 403, 404, 409, 413, 415, 429, 500, 503]) { const i = E(st, 'X'); assert.ok(i.title && i.action, String(st)); }
});

test('kill switch confirmation must be exactly scope:id', () => {
  assert.equal(S.killConfirmText('agent', ' loyalty '), 'agent:loyalty');
  assert.equal(S.validateKill('agent', 'loyalty', 'agent:loyalty', true).ok, true); assert.equal(S.validateKill('agent', 'loyalty', 'agent: loyalty', true).ok, false);
  assert.match(S.validateKill('tenant', 'a', '', false).message, /TẮT/); assert.match(S.validateKill('tenant', 'a', '', true).message, /BẬT/);
  assert.equal(S.validateKill('bad', 'a', 'bad:a', true).ok, false); assert.equal(S.validateKill('tool', 'a b', 'tool:a b', true).ok, false);
});

test('labels (Vietnamese first, technical id kept) and idle notice', () => {
  const s = S.statusLabel('run', 'WAITING_APPROVAL'); assert.deepEqual([s.text, s.id, s.tone], ['Chờ duyệt', 'WAITING_APPROVAL', 'warn']);
  assert.equal(S.statusLabel('approval', 'approved').text, 'Đã duyệt'); assert.equal(S.statusLabel('decision', 'DENY').text, 'Từ chối'); assert.equal(S.statusLabel('run', 'WEIRD').text, 'WEIRD');
  assert.ok(S.statusLabel('run', 'FAILED').mark, 'state is not conveyed by colour alone');
  assert.equal(S.idleState(0, S.IDLE_WARN_MS - 1).warn, false); assert.deepEqual([S.idleState(0, S.IDLE_WARN_MS).warn, S.idleState(0, S.IDLE_WARN_MS).minutes], [true, 15]);
  assert.equal(S.SCREENS.length, 9);
});

test('state.mjs has no DOM/network access and no HTML insertion; app.js imports it; server serves it as a JS module', async () => {
  const st = fs.readFileSync(path.join(WEB, 'state.mjs'), 'utf8'); const app = fs.readFileSync(path.join(WEB, 'app.js'), 'utf8');
  assert.doesNotMatch(st, /document\.|window\.|fetch\(|innerHTML|eval\(|localStorage/); assert.match(app, /from '\/static\/state\.mjs'/);
  assert.doesNotMatch(fs.readFileSync(path.join(WEB, 'style.css'), 'utf8'), /@import|url\(\s*['"]?https?:/);
  const b = await boot();
  try {
    const r = await req(b.cc, 'GET', '/static/state.mjs'); assert.equal(r.status, 200); assert.match(r.headers['content-type'], /javascript/); assert.match(r.headers['content-security-policy'], /script-src 'self'/);
    for (const p of ['/approvals?id=apr-1', '/runs/run-1', '/overview']) assert.equal((await req(b.cc, 'GET', p)).status, 200, p);
    const html = (await req(b.cc, 'GET', '/overview')).text; assert.match(html, /<main id="main"/); assert.match(html, /<nav id="nav" aria-label/); assert.match(html, /aria-live="polite"/); assert.match(html, /lang="vi"/);
  } finally { await b.close(); }
});
