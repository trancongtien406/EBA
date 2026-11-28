// Pure UI logic for the Control Center (no DOM, no fetch). Loaded by the browser as an ES module (/static/state.mjs) and by node tests.
// Everything here returns plain data/strings; app.js renders it with textContent only.

export const TZ = 'Asia/Ho_Chi_Minh';
const TZ_OFFSET_MS = 7 * 3600 * 1000; // Vietnam has no DST: fixed UTC+7
export const NO_DATA = 'không có dữ liệu';
export const IDLE_WARN_MS = 15 * 60 * 1000;

export const SCREENS = [
  ['/overview', 'Tổng quan', 'Overview'], ['/runs', 'Luồng công việc', 'Workflow runs'], ['/approvals', 'Hộp duyệt', 'Approvals'], ['/agents', 'Tác tử', 'Agents'],
  ['/skills', 'Kỹ năng', 'Skills'], ['/connectors', 'Kết nối', 'Connectors'], ['/audit', 'Nhật ký kiểm toán', 'Audit'], ['/killswitch', 'Công tắc khẩn cấp', 'Kill switch'], ['/evals', 'Đánh giá', 'Evaluations'],
];

const RUN_STATE = { QUEUED: 'Đang chờ', RUNNING: 'Đang chạy', WAITING_APPROVAL: 'Chờ duyệt', WAITING_EXTERNAL: 'Chờ bên ngoài', SUCCEEDED: 'Thành công', FAILED: 'Thất bại', CANCELLED: 'Đã hủy', NEEDS_RECONCILIATION: 'Cần đối soát' };
const APPROVAL_STATE = { pending: 'Chờ duyệt', approved: 'Đã duyệt', rejected: 'Đã từ chối', consumed: 'Đã dùng', expired: 'Hết hạn' };
const DECISION = { ALLOW: 'Cho phép', DENY: 'Từ chối', REQUIRE_APPROVAL: 'Cần duyệt', DRY_RUN_ONLY: 'Chỉ chạy thử' };
const TONE = { SUCCEEDED: 'ok', approved: 'ok', ALLOW: 'ok', FAILED: 'bad', rejected: 'bad', DENY: 'bad', expired: 'bad', NEEDS_RECONCILIATION: 'warn', pending: 'warn', WAITING_APPROVAL: 'warn', REQUIRE_APPROVAL: 'warn', RUNNING: 'info' };
const MARK = { ok: '✓', bad: '✕', warn: '●', info: '▶', '': '' };

/** {text:'Chờ duyệt', id:'pending', tone:'warn', mark:'●'}; unknown ids pass through unchanged. */
export function statusLabel(kind, id) {
  const table = kind === 'run' ? RUN_STATE : kind === 'approval' ? APPROVAL_STATE : DECISION;
  const tone = TONE[id] || '';
  return { text: table[id] || String(id ?? NO_DATA), id: id == null ? null : String(id), tone, mark: MARK[tone] };
}

// ------------------------------------------------------------------ money and time
/** Integer minor units (VND has no decimals) -> "1.500.000 ₫". Anything that is not a safe integer is "không có dữ liệu", never guessed. */
export function formatMoney(minor, currency = 'VND') {
  if (typeof minor !== 'number' || !Number.isSafeInteger(minor)) return NO_DATA;
  const neg = minor < 0; const digits = String(Math.abs(minor)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const sym = currency === 'VND' ? '₫' : currency || '?';
  return `${neg ? '-' : ''}${digits} ${sym}`;
}

const pad = (n) => String(n).padStart(2, '0');
/** ISO -> "01/12/2026 10:05:00 (GMT+7, Asia/Ho_Chi_Minh)". */
export function formatAbsolute(iso) {
  const t = Date.parse(iso); if (!Number.isFinite(t)) return NO_DATA;
  const d = new Date(t + TZ_OFFSET_MS);
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}
/** Relative Vietnamese phrase, past or future. */
export function formatRelative(iso, nowMs) {
  const t = Date.parse(iso); if (!Number.isFinite(t) || !Number.isFinite(nowMs)) return '';
  const diff = Math.round((t - nowMs) / 1000); const s = Math.abs(diff); const fut = diff > 0;
  let q;
  if (s < 45) return fut ? 'ngay sau đây' : 'vừa xong';
  if (s < 3600) q = `${Math.round(s / 60)} phút`; else if (s < 86400) q = `${Math.round(s / 3600)} giờ`; else if (s < 86400 * 30) q = `${Math.round(s / 86400)} ngày`; else q = `${Math.round(s / (86400 * 30))} tháng`;
  return fut ? `sau ${q}` : `${q} trước`;
}
/** {rel, abs, tz, title, text}: text = "5 phút trước · 01/12/2026 10:05:00 (GMT+7)". */
export function formatTime(iso, nowMs) {
  if (!iso) return { rel: '', abs: NO_DATA, text: NO_DATA, title: '' };
  const abs = formatAbsolute(iso); if (abs === NO_DATA) return { rel: '', abs, text: NO_DATA, title: '' };
  const rel = formatRelative(iso, nowMs);
  return { rel, abs, text: `${rel ? `${rel} · ` : ''}${abs} (GMT+7)`, title: `${abs} ${TZ} (UTC ${iso})` };
}

// ------------------------------------------------------------------ routing
/** {screen, id?, params} from a location. /approvals?id=... is the deep link to one approval. */
export function parseRoute(pathname, search = '') {
  const p = pathname === '/' || !pathname ? '/overview' : pathname.replace(/\/+$/, '') || '/overview';
  const params = Object.fromEntries(new URLSearchParams(search));
  let m;
  if ((m = /^\/runs\/([^/]+)$/.exec(p))) { let id; try { id = decodeURIComponent(m[1]); } catch { id = m[1]; } return { screen: '/runs', view: 'run', id, params, path: p }; }
  if (SCREENS.some(([s]) => s === p)) return { screen: p, view: p.slice(1), params, path: p };
  return { screen: null, view: 'unknown', params, path: p };
}
export const approvalLink = (id) => `/approvals?id=${encodeURIComponent(id)}`;

/** Nav badge counts from /api/overview: null (not shown) when the source is missing; never invented. */
export function navBadges(o) {
  if (!o) return { '/approvals': null, '/runs': null };
  const failed = o.runsByState ? (o.runsByState.FAILED || 0) + (o.runsByState.NEEDS_RECONCILIATION || 0) : null;
  return { '/approvals': Number.isInteger(o.pendingApprovals) ? o.pendingApprovals : null, '/runs': failed };
}
export const badgeText = (n) => (n > 99 ? '99+' : String(n));

// ------------------------------------------------------------------ overview
/** Cards for the Overview. A card without a source has value null and is rendered "không có dữ liệu". */
export function overviewCards(o) {
  const kv = (obj, f = (v) => v) => Object.entries(obj).map(([k, v]) => `${k}: ${f(v)}`).join(', ');
  const runsCost = o.costLedger && o.costLedger.runs;
  const budget = o.costLedger && o.costLedger.gatewayBudgetSpentMinor;
  const money = (m, cur) => formatMoney(m, cur);
  return [
    { key: 'pending', title: 'Chờ duyệt', value: o.pendingApprovals ?? null, sub: o.pendingApprovals == null ? null : 'yêu cầu đang chờ người duyệt', link: '/approvals' },
    { key: 'runs', title: 'Lượt chạy workflow', value: o.runsTotal ?? null, sub: o.runsByState ? `${o.runsByState.FAILED || 0} thất bại, ${o.runsByState.NEEDS_RECONCILIATION || 0} cần đối soát` : null, link: '/runs' },
    { key: 'inv', title: 'Lệnh gọi công cụ', value: o.invocations ? o.invocations.total : null, sub: o.invocations ? kv(o.invocations.byState) || null : null },
    { key: 'deny', title: 'Hành động bị chặn (DENY)', value: o.blockedActions ? o.blockedActions.total : null, sub: o.blockedActions ? kv(o.blockedActions.byReason) || null : null, link: '/audit' },
    { key: 'cost', title: 'Chi phí chạy (sổ run)', value: runsCost ? (Object.entries(runsCost.byCurrency).map(([c, m]) => money(m, c)).join('; ') || formatMoney(0)) : null, sub: runsCost ? `${runsCost.runsWithCost} run có báo chi phí` : null, text: true },
    { key: 'budget', title: 'Ngân sách gateway đã chi', value: budget ? (Object.entries(budget).map(([t, m]) => `${t}: ${money(m)}`).join('; ') || formatMoney(0)) : null, sub: budget ? 'theo tenant' : null, text: true },
  ];
}

// ------------------------------------------------------------------ approvals
const FIELD_LABEL = { channel: 'Kênh', caption: 'Nội dung', roomType: 'Loại phòng', arrivalDate: 'Ngày đến', departureDate: 'Ngày đi', adults: 'Số khách', reservationId: 'Mã đặt phòng', quoteId: 'Mã báo giá', draftId: 'Mã bản nháp', previewId: 'Mã xem trước', requestId: 'Mã yêu cầu' };
const MONEY_LABEL = { expectedTotalMinor: 'Tổng tiền dự kiến', expectedFeeMinor: 'Phí', expectedRefundMinor: 'Hoàn lại', amountMinor: 'Số tiền', totalMinor: 'Tổng tiền', feeMinor: 'Phí', refundMinor: 'Hoàn lại' };
const short = (v) => { const s = typeof v === 'string' ? v : JSON.stringify(v); return s.length > 140 ? `${s.slice(0, 140)}…` : s; };
/** Plain Vietnamese lines describing exactly what Approve would authorise. Money keys (*Minor) are shown as VND. */
export function approvalSummary(a) {
  const p = a && a.payloadRedacted && typeof a.payloadRedacted === 'object' ? a.payloadRedacted : {};
  const lines = [{ label: 'Thao tác', value: a.toolId }, { label: 'Tenant', value: a.tenantId }, { label: 'Người yêu cầu', value: a.requestedBy }, { label: 'Mức rủi ro', value: a.riskLevel }];
  let money = null;
  for (const [k, v] of Object.entries(p)) {
    if (/Minor$/.test(k)) { const cur = typeof p.currency === 'string' ? p.currency : 'VND'; lines.push({ label: MONEY_LABEL[k] || k, value: formatMoney(v, cur), money: true }); if (money === null && /total|amount/i.test(k)) money = formatMoney(v, cur); }
    else if (v !== null && typeof v !== 'object' && k !== 'currency') lines.push({ label: FIELD_LABEL[k] || k, value: short(v) });
    else if (v !== null && typeof v === 'object') lines.push({ label: FIELD_LABEL[k] || k, value: short(v) });
  }
  const headline = `${a.toolId} cho tenant ${a.tenantId}${money ? `, tổng ${money}` : ''}`;
  return { headline, lines, confirmText: `Bạn sắp DUYỆT: ${headline}. Chỉ payload và mã băm hành động đang hiển thị được duyệt; nếu nội dung đổi, hệ thống sẽ từ chối (HASH_MISMATCH).` };
}
export const REASON_MIN = 3;
/** Reject needs a human-readable reason. */
export function validateReason(reason) {
  const r = String(reason ?? '').trim();
  if (r.length < REASON_MIN) return { ok: false, message: `Cần nhập lý do từ chối (ít nhất ${REASON_MIN} ký tự) để lưu vào nhật ký kiểm toán.` };
  return { ok: true, reason: r.slice(0, 500) };
}
export function canDecide(session, a) { return !!(session && a && session.role === 'approver' && a.state === 'pending'); }
export function cannotDecideWhy(session, a) {
  if (a.state !== 'pending') return `Yêu cầu này đã ở trạng thái "${statusLabel('approval', a.state).text}" (${a.state}); không thể quyết định lại.`;
  if (!session || session.role !== 'approver') return 'Vai trò của bạn không được duyệt (cần approver). Gateway cũng từ chối tự duyệt yêu cầu của chính mình.';
  return '';
}

/** Map any failure of an API call to {title, hint, action:'relogin'|'reload'|'retry'|'none', severity}. Never silent. */
export function errorInfo(err, ctx = 'action') {
  const status = err && err.status; const code = (err && err.body && err.body.error) || (err && err.code) || '';
  const detail = (err && err.message) || '';
  if (status === 401 || code === 'UNAUTHENTICATED') return { title: 'Phiên đăng nhập hết hạn hoặc token bị từ chối.', hint: 'Đăng nhập lại; thao tác chưa được thực hiện.', action: 'relogin', code: code || 'UNAUTHENTICATED' };
  if (code === 'NETWORK') return { title: 'Không kết nối được tới Control Center (mạng hoặc máy chủ đã dừng).', hint: 'Thao tác có thể chưa được ghi. Thử lại, hoặc tải lại trạng thái để kiểm tra trước khi làm lại.', action: 'retry', code: 'NETWORK' };
  if (!status) return { title: `Lỗi hiển thị trong trình duyệt: ${detail || 'không rõ'}.`, hint: 'Đây là lỗi giao diện, không phải lỗi mạng. Thử lại; nếu lặp lại, báo cáo kèm mã lỗi.', action: 'retry', code: 'UI_ERROR' };
  if (status === 403) {
    if (/self_approval/.test(detail)) return { title: 'Không được tự duyệt yêu cầu của chính mình (self_approval).', hint: 'Nhờ một người duyệt khác.', action: 'none', code: code || 'FORBIDDEN' };
    if (code === 'ORIGIN') return { title: 'Yêu cầu bị chặn vì khác nguồn (Origin).', hint: 'Mở Control Center trực tiếp qua địa chỉ localhost đã in ra.', action: 'none', code };
    return { title: 'Bạn không có quyền thực hiện thao tác này (403).', hint: `${detail} Đăng nhập bằng tài khoản có vai trò phù hợp.`.trim(), action: 'relogin', code: code || 'FORBIDDEN' };
  }
  if (status === 404) return { title: 'Không tìm thấy mục này (404). Có thể không thuộc tenant của bạn.', hint: 'Quay lại danh sách.', action: 'reload', code: code || 'NOT_FOUND' };
  if (code === 'HASH_MISMATCH') return { title: 'Nội dung yêu cầu đã thay đổi kể từ khi bạn xem (HASH_MISMATCH).', hint: 'Không có gì được duyệt. Tải lại thẻ để xem nội dung mới rồi quyết định lại.', action: 'reload', code };
  if (status === 409) {
    if (/expired|EXPIRED/.test(detail + code)) return { title: 'Yêu cầu đã hết hạn nên không thể quyết định.', hint: 'Tạo lại yêu cầu từ phía agent. Tải lại thẻ để xem trạng thái.', action: 'reload', code };
    return { title: `Gateway từ chối: ${detail || code}.`, hint: 'Có thể yêu cầu đã được quyết định bởi người khác. Tải lại thẻ để xem trạng thái hiện tại.', action: 'reload', code: code || 'CONFLICT' };
  }
  if (status === 400) return { title: detail || 'Dữ liệu gửi lên không hợp lệ (400).', hint: '', action: 'none', code: code || 'BAD_REQUEST' };
  if (status === 429) return { title: 'Quá nhiều kết nối đang mở (429).', hint: 'Đóng bớt tab Control Center rồi thử lại.', action: 'retry', code };
  if (status >= 500) return { title: `Máy chủ gặp lỗi (${status}${code ? ` ${code}` : ''}).`, hint: detail, action: 'retry', code: code || 'SERVER' };
  return { title: `${ctx === 'load' ? 'Không tải được dữ liệu' : 'Thao tác thất bại'}: ${detail || `HTTP ${status}`}`, hint: '', action: 'retry', code };
}

/** Pure reducer: what an approval card looks like after the server accepted a decision. */
export function applyDecision(a, kind, result, nowIso) {
  return { ...a, state: kind === 'approve' ? 'approved' : 'rejected', approvedBy: result.decidedBy, decidedAt: nowIso || a.decidedAt };
}
export function decisionMessage(kind, result) {
  const verb = kind === 'approve' ? 'Đã duyệt' : 'Đã từ chối';
  return `${verb} ${result.id} bởi ${result.decidedBy} (${result.reasonCode}). Đã ghi vào nhật ký kiểm toán${result.auditCorrelationId ? `, correlationId ${result.auditCorrelationId}` : ''}.`;
}
/** Update the pending badge after a decision without waiting for a refetch. */
export function decrementPending(badges) { const n = badges['/approvals']; return { ...badges, '/approvals': Number.isInteger(n) && n > 0 ? n - 1 : n }; }

// ------------------------------------------------------------------ kill switch
export const killConfirmText = (scope, id) => `${scope}:${String(id).trim()}`;
export function validateKill(scope, id, typed, on) {
  const i = String(id ?? '').trim();
  if (!['tenant', 'agent', 'tool'].includes(scope)) return { ok: false, message: 'Chọn phạm vi: tenant, agent hoặc tool.' };
  if (!/^[A-Za-z0-9._:-]{1,100}$/.test(i)) return { ok: false, message: 'Nhập id hợp lệ (chữ, số, . _ : -).' };
  const want = killConfirmText(scope, i);
  if (typed !== want) return { ok: false, message: `Gõ đúng "${want}" để xác nhận ${on ? 'BẬT' : 'TẮT'} công tắc khẩn cấp.`, want };
  return { ok: true, want };
}

// ------------------------------------------------------------------ session
export function idleState(lastActivityMs, nowMs, warnMs = IDLE_WARN_MS) { const idle = nowMs - lastActivityMs; return { idle, warn: idle >= warnMs, minutes: Math.floor(idle / 60000) }; }
