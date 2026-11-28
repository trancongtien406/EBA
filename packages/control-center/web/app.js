// EBA Control Center UI. Vanilla ES module; every value from the API is rendered with textContent (no unsafe HTML insertion, no dynamic code evaluation, no external requests).
// Pure logic (labels, money/time formatting, routing, error mapping, approval summary) lives in state.mjs and is unit-tested in node.
import {
  SCREENS, NO_DATA, statusLabel, formatMoney, formatTime, parseRoute, approvalLink, navBadges, badgeText, overviewCards, approvalSummary, validateReason, canDecide, cannotDecideWhy,
  errorInfo, applyDecision, decisionMessage, decrementPending, killConfirmText, validateKill, idleState, formatAbsolute,
} from '/static/state.mjs';

const main = document.getElementById('main'); const nav = document.getElementById('nav'); const liveEl = document.getElementById('live'); const idleEl = document.getElementById('idle');
let session = null; let streamAbort = null; let onRun = null; let onCounts = null; let renderToken = 0; let badges = {}; let navigated = false; let lastActivity = Date.now(); let idleTimer = null; let streamRetry = null;
const store = { get() { try { return sessionStorage.getItem('eba-cc-token'); } catch { return null; } }, set(v) { try { v ? sessionStorage.setItem('eba-cc-token', v) : sessionStorage.removeItem('eba-cc-token'); } catch { /* private mode */ } } };

function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'class') e.className = v; else if (k === 'on') for (const [ev, fn] of Object.entries(v)) e.addEventListener(ev, fn); else if (v !== false && v != null) e.setAttribute(k, String(v));
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return e;
}
const pre = (v) => h('pre', null, typeof v === 'string' ? v : JSON.stringify(v, null, 2));
const put = (parent, ...kids) => parent.append(...kids.flat().filter((k) => k != null && k !== false));
const clear = (n) => { while (n.firstChild) n.removeChild(n.firstChild); };
const say = (t) => { liveEl.textContent = ''; setTimeout(() => { liveEl.textContent = t; }, 30); };
let uid = 0; const nid = (p) => `${p}-${++uid}`;

// ---------------------------------------------------------------- small components
const nodata = (t = NO_DATA) => h('span', { class: 'nodata' }, t);
const chip = (kind, id) => { const s = statusLabel(kind, id); return h('span', { class: `pill ${s.tone}`, title: s.id || '' }, s.mark ? `${s.mark} ` : '', s.text, s.id && s.id !== s.text ? h('small', null, ` · ${s.id}`) : null); };
const tm = (iso) => { if (!iso) return nodata('-'); const t = formatTime(iso, Date.now()); return h('time', { datetime: iso, title: t.title }, t.rel ? `${t.rel} · ` : '', t.abs); };
const money = (c) => (c && Number.isSafeInteger(c.minor) ? formatMoney(c.minor, c.currency) : nodata());
const tzNote = () => h('p', { class: 'muted' }, 'Giờ hiển thị theo Asia/Ho_Chi_Minh (GMT+7); tiền: VND, đơn vị nhỏ nhất, không có phần thập phân.');
const loadingBox = () => h('div', { class: 'skeleton', role: 'status', 'aria-label': 'Đang tải' }, h('i'), h('i'), h('i'), h('span', { class: 'sr-only' }, 'Đang tải…'));
const msg = (text, cls = '', extra = {}) => h('div', { class: `msg ${cls}`, role: cls === 'bad' ? 'alert' : 'status', ...extra }, text);
const empty = (what, why) => h('div', { class: 'msg' }, `Chưa có ${what}.`, h('div', { class: 'muted' }, why || 'Không có dữ liệu giả lập: số liệu chỉ xuất hiện khi file trạng thái của workspace tồn tại.'));
const table = (cols, rows) => h('div', { class: 'tablewrap' }, h('table', null, h('thead', null, h('tr', null, cols.map((c) => h('th', { scope: 'col' }, c)))), h('tbody', null, rows.map((r) => h('tr', null, r.map((c, i) => h('td', { 'data-label': cols[i] || '' }, c)))))));
const kv = (pairs) => h('dl', { class: 'kv' }, pairs.flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)]));
const btn = (text, fn, cls = '', extra = {}) => h('button', { type: 'button', class: cls, on: { click: fn }, ...extra }, text);
const field = (label, input, help) => { const id = nid('f'); input.id = id; const parts = [h('label', { for: id }, label), input]; if (help) { help.id = `${id}-h`; input.setAttribute('aria-describedby', help.id); parts.push(help); } return h('div', { class: 'gap' }, parts); };

/** Error box with recovery actions; takes focus so keyboard and screen-reader users hear it. */
function errorBox(err, { retry, reload, ctx = 'action', focus = false } = {}) {
  const info = errorInfo(err, ctx);
  const actions = h('div', { class: 'row' });
  if (info.action === 'relogin') actions.append(btn('Đăng nhập lại', () => relogin(info.title), 'primary'));
  if (info.action === 'retry' && retry) actions.append(btn('Thử lại', retry, 'primary'));
  if (info.action === 'reload' && reload) actions.append(btn('Tải lại thẻ', reload, 'primary'));
  if (info.action === 'relogin' && retry) actions.append(btn('Thử lại', retry));
  const box = h('div', { class: 'msg bad', role: 'alert', tabindex: '-1' }, h('strong', null, info.title), info.hint ? h('div', null, info.hint) : null, info.code ? h('div', { class: 'muted' }, `Mã lỗi: ${info.code}${err && err.status ? ` (HTTP ${err.status})` : ''}`) : null, actions.childNodes.length ? actions : null);
  say(info.title); if (focus) setTimeout(() => box.focus(), 0);
  return box;
}

// ---------------------------------------------------------------- api
async function api(path, opts = {}) {
  const headers = { Authorization: `Bearer ${store.get() || ''}` };
  if (opts.body) headers['Content-Type'] = 'application/json';
  let r;
  try { r = await fetch(path, { method: opts.method || 'GET', headers, body: opts.body ? JSON.stringify(opts.body) : undefined, cache: 'no-store' }); }
  catch (e) { const err = new Error('network'); err.status = 0; err.code = 'NETWORK'; throw err; }
  let j = null; try { j = await r.json(); } catch { /* no body */ }
  if (r.status === 401) { const e = new Error((j && j.message) || 'unauthenticated'); e.status = 401; e.body = j; if (!opts.inline) { store.set(null); session = null; login('Phiên đã hết hạn hoặc token bị từ chối. Hãy đăng nhập lại.'); e.handled = true; } throw e; }
  if (!r.ok) { const e = new Error((j && (j.message || j.error)) || `HTTP ${r.status}`); e.status = r.status; e.body = j; throw e; }
  return j;
}
const qs = (o) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v) p.set(k, v); const s = p.toString(); return s ? `?${s}` : ''; };
const go = (path) => { navigated = true; history.pushState({}, '', path); render(); };
const link = (path, text) => h('a', { href: path, on: { click: (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); go(path); } } }, text);

// ---------------------------------------------------------------- session
function relogin(note) { store.set(null); session = null; login(note || 'Đăng nhập lại để tiếp tục.'); }
function login(note) {
  closeStream(); stopIdle(); clear(nav); badges = {}; document.getElementById('who').textContent = ''; document.getElementById('banner').hidden = true; document.title = 'Đăng nhập — EBA Control Center';
  const inp = h('input', { type: 'password', autocomplete: 'off', 'aria-label': 'Token truy cập', size: 40 });
  const errSlot = h('div');
  const go1 = async () => {
    clear(errSlot); const v = inp.value.trim(); if (!v) { errSlot.append(msg('Hãy dán token trước.', 'bad')); inp.focus(); return; }
    store.set(v); errSlot.append(msg('Đang đăng nhập…'));
    try { session = await api('/api/session', { inline: true }); start(); } catch (e) { store.set(null); clear(errSlot); errSlot.append(errorBox(e, { retry: go1, focus: true })); }
  };
  clear(main);
  put(main, h('h1', { tabindex: '-1' }, 'Đăng nhập'), note ? msg(note, 'warn') : null, h('p', { class: 'muted' }, 'Dán token được in một lần bởi `eba control-center` (hoặc EBA_CC_TOKEN). Token chỉ lưu trong tab này (sessionStorage), xóa khi đăng xuất.'),
    h('form', { class: 'row', on: { submit: (e) => { e.preventDefault(); go1(); } } }, field('Token truy cập', inp), h('button', { type: 'submit', class: 'primary' }, 'Đăng nhập')), errSlot);
  setTimeout(() => inp.focus(), 0);
}
function signOut() { store.set(null); session = null; login('Đã đăng xuất. Token đã bị xóa khỏi tab này.'); say('Đã đăng xuất'); }
function startIdle() {
  stopIdle(); lastActivity = Date.now();
  const bump = () => { lastActivity = Date.now(); if (!idleEl.hidden) hideIdle(); };
  for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, bump, { passive: true });
  idleTimer = { id: setInterval(checkIdle, 30000), bump };
}
function stopIdle() { if (idleTimer) { clearInterval(idleTimer.id); for (const ev of ['pointerdown', 'keydown']) window.removeEventListener(ev, idleTimer.bump); idleTimer = null; } hideIdle(); }
function hideIdle() { idleEl.hidden = true; clear(idleEl); }
function checkIdle() {
  const s = idleState(lastActivity, Date.now()); if (!s.warn || !idleEl.hidden || !session) return;
  idleEl.hidden = false; clear(idleEl);
  idleEl.append(h('span', null, `Bạn không thao tác ${s.minutes} phút. Phiên vẫn đang mở (token còn hiệu lực trong tab này) — hãy đăng xuất nếu bạn rời máy.`), btn('Tiếp tục', () => { lastActivity = Date.now(); hideIdle(); }, 'primary'), btn('Đăng xuất', signOut));
}

function start() {
  clear(nav);
  for (const [p, vi, en] of SCREENS) nav.append(h('a', { href: p, 'data-p': p, title: en, on: { click: (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); go(p); } } }, vi, h('span', { class: 'badge', hidden: true, 'data-badge': p })));
  nav.append(h('a', { href: '#', on: { click: (e) => { e.preventDefault(); signOut(); } } }, 'Đăng xuất'));
  document.getElementById('who').textContent = `${session.actorId} · vai trò ${session.role} · tenant ${session.tenantId}`;
  const b = document.getElementById('banner'); b.hidden = !session.simulation; b.textContent = session.simulation ? 'GIẢ LẬP (SIMULATION): workspace này chứa dữ liệu demo, không phải dữ liệu kinh doanh thật' : '';
  openStream(); startIdle(); refreshBadges(); render();
}

// ---------------------------------------------------------------- badges
function paintBadges() {
  for (const [p, n] of Object.entries(badges)) {
    const el = nav.querySelector(`[data-badge="${p}"]`); if (!el) continue;
    const show = Number.isInteger(n) && n > 0; el.hidden = !show; el.textContent = show ? badgeText(n) : '';
    el.className = p === '/approvals' ? 'badge warnb' : 'badge';
    const a = el.parentElement; a.setAttribute('aria-label', show ? `${a.firstChild.textContent}, ${n} ${p === '/approvals' ? 'chờ duyệt' : 'lỗi hoặc cần đối soát'}` : a.firstChild.textContent);
  }
}
async function refreshBadges() {
  if (!session) return null;
  try { const o = await api('/api/overview', { inline: true }); badges = navBadges(o); paintBadges(); if (onCounts) onCounts(o); return o; } catch (e) { if (e.status === 401) relogin('Phiên đã hết hạn. Hãy đăng nhập lại.'); return null; }
}

// ---------------------------------------------------------------- live stream
async function openStream() {
  closeStream(); streamAbort = new AbortController(); let debounce = null;
  try {
    const r = await fetch('/api/stream', { headers: { Authorization: `Bearer ${store.get()}` }, signal: streamAbort.signal });
    const rd = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
    for (;;) {
      const { value, done } = await rd.read(); if (done) break; buf += dec.decode(value, { stream: true });
      let i; while ((i = buf.indexOf('\n\n')) >= 0) { const block = buf.slice(0, i); buf = buf.slice(i + 2); if (block.includes('event: run')) { clearTimeout(debounce); debounce = setTimeout(() => { refreshBadges(); if (onRun) onRun(); }, 300); } }
    }
  } catch { /* aborted or offline: pages still work without live updates */ }
  if (session && streamAbort && !streamAbort.signal.aborted) streamRetry = setTimeout(openStream, 5000); // dropped: try again
}
function closeStream() { clearTimeout(streamRetry); if (streamAbort) streamAbort.abort(); streamAbort = null; }

// ---------------------------------------------------------------- router
async function render() {
  if (!session) return login();
  const token = ++renderToken; onRun = null; onCounts = null;
  const route = parseRoute(location.pathname, location.search);
  for (const a of nav.querySelectorAll('a[data-p]')) { if (route.screen === a.dataset.p) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
  const sc = SCREENS.find(([s]) => s === route.screen); document.title = `${route.view === 'run' ? `Run ${route.id}` : sc ? sc[1] : 'Không tìm thấy'} — EBA Control Center`;
  clear(main); main.setAttribute('aria-busy', 'true'); put(main, loadingBox());
  const root = h('div');
  try {
    const V = { overview: vOverview, runs: vRuns, run: vRun, approvals: vApprovals, agents: vAgents, skills: vSkills, connectors: vConnectors, audit: vAudit, killswitch: vKill, evals: vEvals };
    if (!V[route.view]) put(root, h('h1', null, 'Không tìm thấy màn hình'), msg('Địa chỉ này không tồn tại.', 'bad'), link('/overview', 'Về Tổng quan'));
    else await V[route.view](root, route);
  } catch (e) { if (e.handled) return; if (!e.status) console.error(e); put(root, h('h1', null, 'Không tải được màn hình'), errorBox(e, { retry: render, ctx: 'load' })); }
  if (token !== renderToken) return; // a newer navigation won
  clear(main); main.removeAttribute('aria-busy'); put(main, root);
  if (navigated) { const hd = main.querySelector('h1'); if (hd) { hd.setAttribute('tabindex', '-1'); hd.focus(); } window.scrollTo(0, 0); }
}
window.addEventListener('popstate', () => { navigated = true; render(); });

/** Paged list helper: loading, error + retry, empty, load more. */
function pager({ body, foot, fetchPage, draw, emptyMsg }) {
  const load = async (cursor) => {
    if (!cursor) { clear(body); clear(foot); body.append(loadingBox()); }
    let r;
    try { r = await fetchPage(cursor); } catch (e) { if (e.handled) return; if (!cursor) clear(body); clear(foot); body.append(errorBox(e, { retry: () => load(cursor), ctx: 'load' })); return; }
    if (!cursor) clear(body);
    if (!cursor && !r.items.length) body.append(emptyMsg(r)); else await draw(r, !cursor);
    clear(foot); if (r.nextCursor) foot.append(btn('Tải thêm', () => load(r.nextCursor)));
  };
  return load;
}

// ---------------------------------------------------------------- screens
async function vOverview(root) {
  const grid = h('div', { class: 'cards' }); const states = h('div'); const note = h('div');
  const draw = (o) => {
    clear(grid); clear(states); clear(note);
    if (o.note) note.append(msg(o.note === 'no run data yet' ? 'Chưa có dữ liệu run.' : o.note));
    for (const c of overviewCards(o)) {
      const val = c.value === null || c.value === undefined ? nodata() : h('div', { class: `n${c.text ? ' t' : ''}` }, String(c.value));
      grid.append(h('div', { class: 'card' }, h('div', { class: 'muted' }, c.title), val, c.sub ? h('div', { class: 'muted' }, c.sub) : null, c.link ? link(c.link, 'Xem chi tiết') : null));
    }
    states.append(h('h2', null, 'Run theo trạng thái'), o.runsByState ? table(['Trạng thái', 'Số lượng'], Object.entries(o.runsByState).map(([k, v]) => [chip('run', k), String(v)])) : empty('dữ liệu run', 'File runs.jsonl chưa tồn tại trong workspace.'));
    const nt = { revenue: 'Doanh thu', leads: 'Lead', bookings: 'Đặt phòng', conversion: 'Tỷ lệ chuyển đổi', 'response time': 'Thời gian phản hồi' };
    states.append(h('h2', null, 'Chưa theo dõi ở V0.7'), h('div', { class: 'cards' }, o.notTracked.map((k) => h('div', { class: 'card' }, h('div', { class: 'muted' }, nt[k] || k), nodata('không có dữ liệu (chưa có nguồn)')))), h('p', { class: 'muted' }, 'Các chỉ số này chưa có nguồn dữ liệu nên không hiển thị số; hệ thống không bao giờ tự điền số liệu.'));
  };
  put(root, h('h1', null, 'Tổng quan'), tzNote(), note, grid, states, h('div', { class: 'row' }, btn('Làm mới', async () => { const o = await refreshBadges(); if (!o) put(root, msg('Không làm mới được; xem lỗi phía trên.', 'bad')); })));
  const o = await api('/api/overview'); badges = navBadges(o); paintBadges(); draw(o); onCounts = draw; onRun = () => refreshBadges();
}

const RUN_STATES = ['QUEUED', 'RUNNING', 'WAITING_APPROVAL', 'WAITING_EXTERNAL', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'NEEDS_RECONCILIATION'];
async function vRuns(root) {
  const state = h('select', null, [h('option', { value: '' }, 'mọi trạng thái'), ...RUN_STATES.map((s) => h('option', { value: s }, `${statusLabel('run', s).text} (${s})`))]);
  const corr = h('input', { placeholder: 'correlationId' }); const body = h('div'); const foot = h('div');
  const c0 = new URLSearchParams(location.search).get('c'); if (c0) corr.value = c0;
  const load = pager({ body, foot, fetchPage: (cursor) => api(`/api/runs${qs({ state: state.value, correlationId: corr.value.trim(), cursor })}`), emptyMsg: (r) => empty(r.present ? 'run nào khớp bộ lọc' : 'dữ liệu run', r.present ? 'Thử bỏ bộ lọc.' : 'File runs.jsonl chưa tồn tại.'),
    draw: (r) => body.append(table(['Run', 'Workflow', 'Trạng thái', 'Bước', 'Tenant', 'Retry', 'Chi phí', 'Cập nhật', 'Correlation'], r.items.map((x) => [link(`/runs/${encodeURIComponent(x.runId)}`, x.runId), x.workflowId, chip('run', x.state), x.currentStep || '-', x.tenantId, String(x.retries), money(x.cost), tm(x.updatedAt), x.correlationId ? link(`/runs?c=${encodeURIComponent(x.correlationId)}`, x.correlationId) : '-']))) });
  put(root, h('h1', null, 'Luồng công việc (Workflow runs)'), tzNote(), h('form', { class: 'row', on: { submit: (e) => { e.preventDefault(); load(); } } }, field('Trạng thái', state), field('correlationId', corr), h('button', { type: 'submit' }, 'Lọc')), body, foot);
  state.addEventListener('change', () => load()); onRun = () => { if (location.pathname === '/runs') load(); };
  await load();
}

async function vRun(root, route) {
  const id = route.id; const d = await api(`/api/runs/${encodeURIComponent(id)}`); const r = d.run;
  const tr = r.correlationId ? await api(`/api/trace/${encodeURIComponent(r.correlationId)}`).catch(() => null) : null;
  put(root, h('h1', null, `Run ${r.runId}`), link('/runs', '← Về danh sách run'), tzNote(),
    kv([['Workflow', `${r.workflowId} v${r.definitionVersion}`], ['Tenant', r.tenantId], ['Trạng thái', chip('run', r.state)], ['Bước hiện tại', r.currentStep || '-'], ['correlationId', r.correlationId || '-'], ['traceId', r.traceId || '-'], ['Retry', String(r.retries)], ['Chi phí', money(r.cost)], ['Token', r.usage ? `${r.usage.estimated ? 'ƯỚC TÍNH (ESTIMATED) ' : ''}vào ${r.usage.tokensIn} / ra ${r.usage.tokensOut}` : nodata()], ['Cập nhật', tm(r.updatedAt)]]),
    h('h2', null, 'Dòng thời gian các bước'), r.steps.length ? table(['Bước', 'Trạng thái', 'Lần chạy', 'Bắt đầu', 'Kết thúc', 'Lỗi', 'Kết quả công cụ (digest)', 'resultRef'], r.steps.map((s) => [s.stepId, chip('run', s.status), String(s.attempt ?? '-'), tm(s.startedAt), tm(s.endedAt), s.errorCode || '-', s.toolResult ? `${s.toolResult.toolId} ${s.toolResult.state} ${s.toolResult.resultDigest ? s.toolResult.resultDigest.slice(0, 12) : '-'}${s.toolResult.providerReference ? ` ref ${s.toolResult.providerReference}` : ''}` : '-', s.resultRef || '-'])) : empty('bước nào'),
    h('h2', null, 'Sự kiện'), d.events.length ? table(['Thời gian', 'Loại', 'Bước', 'Chi tiết'], d.events.map((e) => [tm(e.ts), e.type || e.event || '-', e.stepId || '-', JSON.stringify(e.data ?? e.detail ?? e.message ?? '').slice(0, 200)])) : empty('sự kiện nào'),
    h('h2', null, 'Dấu vết (lead/chiến dịch đến đặt phòng, theo correlationId)'), tr ? table(['Thời gian', 'Loại', 'Nội dung', 'Tham chiếu'], tr.timeline.map((t) => [tm(t.ts), t.kind, t.label, t.ref || '-'])) : empty('dấu vết cho correlationId này'));
  onRun = () => { if (location.pathname === `/runs/${encodeURIComponent(id)}`) render(); };
}

// ---- approvals
async function vApprovals(root, route) {
  const one = route.params.id;
  const body = h('div'); const foot = h('div'); const state = h('select', null, [['pending', 'chờ duyệt'], ['', 'tất cả'], ['approved', 'đã duyệt'], ['rejected', 'đã từ chối'], ['consumed', 'đã dùng'], ['expired', 'hết hạn']].map(([v, t]) => h('option', { value: v }, `${t}${v ? ` (${v})` : ''}`)));
  put(root, h('h1', null, 'Hộp duyệt (Approval inbox)'), tzNote());
  if (one) {
    put(root, link('/approvals', '← Xem tất cả yêu cầu'), body);
    const show = async () => { clear(body); body.append(loadingBox()); try { const a = await api(`/api/approvals/${encodeURIComponent(one)}`); clear(body); body.append(approvalCard(a)); } catch (e) { if (e.handled) return; clear(body); body.append(errorBox(e, { retry: show, reload: show, ctx: 'load', focus: true })); } };
    await show(); return;
  }
  const load = pager({ body, foot, fetchPage: async (cursor) => { const r = await api(`/api/approvals${qs({ state: state.value, cursor })}`); r.cards = await Promise.all(r.items.map((a) => api(`/api/approvals/${encodeURIComponent(a.id)}`))); return r; },
    emptyMsg: (r) => empty(r.present ? `yêu cầu nào ở trạng thái "${state.value || 'bất kỳ'}"` : 'dữ liệu duyệt', r.present ? 'Chọn trạng thái khác để xem lịch sử.' : 'File approvals.jsonl chưa tồn tại.'),
    draw: (r) => { for (const a of r.cards) body.append(approvalCard(a)); } });
  put(root, h('div', { class: 'row' }, field('Trạng thái', state), btn('Tải lại', () => load())), body, foot);
  state.addEventListener('change', () => load()); onRun = null;
  await load();
}

function approvalCard(initial) {
  const box = h('section', { class: 'card gap', 'aria-label': `Yêu cầu duyệt ${initial.id}` }); const view = h('div'); const out = h('div', { 'aria-live': 'polite' }); box.append(view, out);
  let a = initial; let busy = false; let draft = '';
  const setOut = (node, focus) => { clear(out); out.append(node); if (focus) setTimeout(() => node.focus && node.focus(), 0); };
  const refetch = async () => { try { a = await api(`/api/approvals/${encodeURIComponent(a.id)}`, { inline: true }); } catch (e) { setOut(errorBox(e, { retry: refetch, reload: refetch, ctx: 'load', focus: true })); return; } draw(); };

  async function submit(kind, reason) {
    if (busy) return; busy = true; draw(); setOut(msg('Đang gửi quyết định…'));
    try {
      const r = await api(`/api/approvals/${encodeURIComponent(a.id)}/${kind}`, { method: 'POST', inline: true, body: { expectedActionHash: a.actionHash, reason } });
      const nowIso = new Date().toISOString(); let fresh;
      try { fresh = await api(`/api/approvals/${encodeURIComponent(a.id)}`, { inline: true }); } catch { fresh = applyDecision(a, kind, r, nowIso); }
      a = fresh; busy = false; draw();
      const m = msg(decisionMessage(kind, r), 'ok', { tabindex: '-1' }); setOut(m, true); say(decisionMessage(kind, r));
      badges = decrementPending(badges); paintBadges(); refreshBadges();
    } catch (e) {
      busy = false; draw();
      const box2 = errorBox(e, { retry: () => submit(kind, reason), reload: refetch, focus: true }); setOut(box2);
      if (e.status === 409 || e.status === 404) refreshBadges();
    }
  }

  function draw() {
    clear(view); const s = approvalSummary(a); const decide = canDecide(session, a);
    const expired = a.state === 'expired';
    put(view, h('h2', { class: 'tight' }, a.toolId, ' ', chip('approval', a.state), ' ', h('span', { class: 'pill' }, `rủi ro ${a.riskLevel}`)), h('div', { class: 'muted' }, `Mã: `, h('code', null, a.id)),
      kv([...s.lines.filter((l) => l.label !== 'Mức rủi ro').map((l) => [l.label, l.money ? h('strong', null, l.value) : l.value]), ['Hết hạn', tm(a.expiresAt)], ['Tạo lúc', tm(a.createdAt)]]),
      expired ? msg('Yêu cầu đã hết hạn nên không thể duyệt hay từ chối. Agent cần tạo yêu cầu mới.', 'warn') : null,
      a.decidedAt ? msg(`${statusLabel('approval', a.state).text} lúc ${formatAbsolute(a.decidedAt)} bởi ${a.approvedBy || nodata()}${a.rejectReason ? `. Lý do: ${a.rejectReason}` : ''}`) : null,
      h('details', null, h('summary', null, 'Chi tiết kỹ thuật: payload, mã băm, so sánh, bằng chứng'),
        h('div', null, 'Mã băm hành động được duyệt: ', h('code', null, a.actionHash)), h('div', { class: 'muted' }, `Digest payload (bản đã che): ${a.payloadDigest}`), h('div', { class: 'muted' }, `Lý do: ${a.reasonCode}; policy ${a.policyVersion}`),
        h('h2', null, 'Payload (đã che thông tin nhạy cảm)'), pre(a.payloadRedacted),
        a.diffVs ? h('div', null, h('h2', null, `So với yêu cầu ${a.toolId} trước đó ${a.diffVs.approvalId} (${a.diffVs.state})`), a.diffVs.changes.length ? table(['Trường', 'Trước', 'Sau'], a.diffVs.changes.map((c) => [c.field, JSON.stringify(c.before), JSON.stringify(c.after)])) : msg('Không có khác biệt trường nào.')) : h('div', { class: 'muted' }, 'Chưa có yêu cầu trước đó cho công cụ này để so sánh.'),
        h('h2', null, 'Bằng chứng (nhật ký kiểm toán)'), a.evidence.length ? table(['Seq', 'Thời gian', 'Sự kiện', 'Quyết định', 'Kết quả'], a.evidence.map((e) => [String(e.seq), tm(e.ts), e.eventType, e.decision, e.outcome])) : empty('bằng chứng kiểm toán')));
    if (!decide) { const why = cannotDecideWhy(session, a); if (why && !expired) put(view, h('p', { class: 'muted' }, why)); return; }
    const reasonEl = h('textarea', { rows: '2', maxlength: '500', 'aria-required': 'true' }); reasonEl.value = draft; reasonEl.addEventListener('input', () => { draft = reasonEl.value; }); const reasonErr = h('div', { class: 'bad', role: 'alert' });
    const confirmSlot = h('div');
    const approveBtn = btn('Duyệt…', () => {
      clear(confirmSlot);
      const ok = btn('Xác nhận duyệt', () => submit('approve', ''), 'primary'); const cancel = btn('Hủy', () => { clear(confirmSlot); approveBtn.focus(); });
      confirmSlot.append(h('div', { class: 'confirm', role: 'group', 'aria-label': 'Xác nhận duyệt' }, h('strong', null, 'Bạn sắp duyệt chính xác nội dung sau'), kv(s.lines.map((l) => [l.label, l.money ? h('strong', null, l.value) : l.value])), h('p', { class: 'muted' }, s.confirmText), h('div', { class: 'row' }, ok, cancel)));
      ok.focus();
    }, 'primary', busy ? { disabled: 'disabled' } : {});
    const rejectBtn = btn('Từ chối', () => { const v = validateReason(reasonEl.value); clear(reasonErr); if (!v.ok) { reasonErr.textContent = v.message; reasonEl.setAttribute('aria-invalid', 'true'); reasonEl.focus(); return; } reasonEl.removeAttribute('aria-invalid'); submit('reject', v.reason); }, 'danger', busy ? { disabled: 'disabled' } : {});
    put(view, h('div', { class: 'gap' }, field('Lý do từ chối (bắt buộc khi từ chối; ghi vào nhật ký kiểm toán)', reasonEl, reasonErr), h('div', { class: 'row' }, approveBtn, rejectBtn, busy ? h('span', { class: 'muted', role: 'status' }, 'Đang xử lý…') : null), confirmSlot));
    reasonEl.addEventListener('input', () => { if (reasonEl.getAttribute('aria-invalid')) { const v = validateReason(reasonEl.value); if (v.ok) { reasonEl.removeAttribute('aria-invalid'); clear(reasonErr); } } });
  }
  draw(); return box;
}

// ---- kill switch (shared inline typed confirmation)
function killPanel({ scope, id, on, slot, done }) {
  const want = killConfirmText(scope, id); const inp = h('input', { size: 36, autocomplete: 'off', 'aria-label': `Gõ ${want} để xác nhận` }); const err = h('div', { class: 'bad', role: 'alert' });
  const ok = btn(on ? 'Bật công tắc khẩn cấp' : 'Tắt công tắc khẩn cấp', async () => {
    clear(err); const v = validateKill(scope, id, inp.value, on); if (!v.ok) { err.textContent = v.message; inp.setAttribute('aria-invalid', 'true'); inp.focus(); return; }
    ok.disabled = true;
    try { await api('/api/killswitch', { method: 'POST', inline: true, body: { scope, id, on, confirm: v.want } }); clear(slot); say(`Đã ${on ? 'bật' : 'tắt'} công tắc ${v.want}`); await done(msg(`Đã ${on ? 'BẬT' : 'TẮT'} công tắc khẩn cấp ${v.want}. Đã ghi vào nhật ký kiểm toán của gateway.`, 'ok', { tabindex: '-1' })); }
    catch (e) { ok.disabled = false; clear(err); err.append(errorBox(e, { retry: () => ok.click(), focus: true })); }
  }, on ? 'danger' : 'primary');
  clear(slot); slot.append(h('div', { class: 'confirm', role: 'group', 'aria-label': 'Xác nhận công tắc khẩn cấp' }, h('strong', null, on ? `Bật công tắc cho ${scope} "${id}"` : `Tắt công tắc cho ${scope} "${id}"`), h('p', null, on ? 'Mọi lệnh gọi liên quan sẽ bị gateway chặn ngay. Thao tác được ghi vào nhật ký kiểm toán.' : 'Gateway sẽ cho phép lại các lệnh gọi liên quan. Thao tác được ghi vào nhật ký kiểm toán.'),
    field(`Gõ chính xác: ${want}`, inp), err, h('div', { class: 'row' }, ok, btn('Hủy', () => clear(slot)))));
  setTimeout(() => inp.focus(), 0);
}

async function vAgents(root) {
  put(root, h('h1', null, 'Tác tử (Agents)'), tzNote()); const out = h('div'); const list = h('div'); put(root, out, list);
  const draw = async (note) => {
    const r = await api('/api/agents'); clear(list); if (note) { clear(out); out.append(note); setTimeout(() => note.focus && note.focus(), 0); }
    if (!r.present) return list.append(empty('sổ đăng ký agent', 'File registry/agents.json chưa tồn tại.'));
    list.append(h('p', { class: 'muted' }, 'Ngân sách được gateway áp dụng theo tenant, không theo agent.'));
    for (const a of r.items) {
      const slot = h('div');
      list.append(h('section', { class: 'card gap', 'aria-label': `Agent ${a.id}` }, h('h2', { class: 'tight' }, a.id, ' ', h('span', { class: 'pill' }, a.kind), ' ', h('span', { class: `pill ${a.paused ? 'bad' : 'ok'}` }, a.paused ? '✕ Đã tạm dừng (kill switch)' : '✓ Đang hoạt động')),
        h('div', { class: 'muted' }, `vai trò ${a.role}, rủi ro ${a.risk}, trạng thái ${a.status}, ${a.actions} hành động đã kiểm toán, gần nhất: `, a.lastActivity ? tm(a.lastActivity) : 'chưa có'),
        h('div', null, 'Kỹ năng: ', a.skills.length ? a.skills.map((s) => `${s.id} [${s.status}, ${s.risk}]`).join(', ') : 'không có'), h('div', null, 'Công cụ được phép: ', a.toolAllowlist.length ? a.toolAllowlist.join(', ') : 'không (agent không có công cụ nào)'),
        h('div', { class: 'muted' }, 'Ngân sách theo tenant, đã chi: ', a.budget.spentMinorByTenant ? Object.entries(a.budget.spentMinorByTenant).map(([t, m]) => `${t}: ${formatMoney(m)}`).join('; ') || formatMoney(0) : nodata()),
        session.role !== 'viewer' ? h('div', { class: 'row' }, a.paused ? btn('Tiếp tục agent (cần approver)', () => killPanel({ scope: 'agent', id: a.id, on: false, slot, done: draw })) : btn('Tạm dừng agent', () => killPanel({ scope: 'agent', id: a.id, on: true, slot, done: draw }), 'danger')) : h('div', { class: 'muted' }, 'Vai trò viewer chỉ được xem.'), slot));
    }
  };
  await draw();
}

async function vSkills(root) {
  const body = h('div'); const foot = h('div');
  const load = pager({ body, foot, fetchPage: (cursor) => api(`/api/skills${qs({ cursor })}`), emptyMsg: () => empty('kỹ năng', 'File registry/skills.json chưa tồn tại.'),
    draw: (r) => body.append(table(['Kỹ năng', 'Phiên bản', 'Trạng thái', 'Rủi ro', 'Nguồn gốc', 'Bằng chứng', 'Giấy phép', 'Commit', 'Bộ eval'], r.items.map((s) => [s.id, s.version, s.status, s.risk, s.provenance.kind, s.provenance.evidence, s.provenance.license, (s.provenance.source_commit || '').slice(0, 10), s.evalSuite.length ? s.evalSuite.join(', ') : 'không có']))) });
  put(root, h('h1', null, 'Sổ kỹ năng (Skills registry)'), body, foot); await load();
}

async function vConnectors(root) {
  put(root, h('h1', null, 'Kết nối và tình trạng (Connectors)'), h('p', { class: 'muted' }, 'Chỉ đọc. Không có kiểm tra sức khỏe trực tiếp (không mạng, không credential); ghi trực tiếp (live write) đang khóa cho mọi nhà cung cấp.'));
  const r = await api('/api/connectors');
  if (!r.items.length) return put(root, empty('kết nối', 'Thư mục connectors/providers chưa tồn tại.'));
  put(root, table(['Nhà cung cấp', 'Chế độ', 'Bằng chứng', 'live_writes_locked', 'Trạng thái', 'Xác thực', 'Scope', 'Checklist', 'Sức khỏe'], r.items.map((c) => [`${c.id} v${c.version}`, c.mode, c.evidence, String(c.live_writes_locked), c.status, c.authType, c.requiredScopes.join(', ') || '-', Object.entries(c.checklistTally).map(([k, v]) => `${k}:${v}`).join(' '), c.health.suspendedTenants.length ? `TẠM NGỪNG cho ${c.health.suspendedTenants.join(', ')}` : 'chưa kiểm tra (không có dữ liệu)'])));
  for (const c of r.items) put(root, h('details', null, h('summary', null, `Checklist ${c.id}`), table(['Mục', 'Trạng thái', 'Ghi chú'], c.checklist.map((x) => [x.item, x.status, x.text]))));
}

async function vAudit(root) {
  const f = { actor: h('input', { placeholder: 'actor' }), resource: h('input', { placeholder: 'resource / tool' }), decision: h('select', null, [['', 'mọi quyết định'], ['ALLOW', 'Cho phép (ALLOW)'], ['DENY', 'Từ chối (DENY)'], ['REQUIRE_APPROVAL', 'Cần duyệt (REQUIRE_APPROVAL)'], ['DRY_RUN_ONLY', 'Chỉ chạy thử (DRY_RUN_ONLY)']].map(([v, t]) => h('option', { value: v }, t))), tenant: h('input', { placeholder: 'tenant' }) };
  const body = h('div'); const foot = h('div'); const ver = h('div');
  const load = pager({ body, foot, fetchPage: (cursor) => api(`/api/audit${qs({ actor: f.actor.value, resource: f.resource.value, decision: f.decision.value, tenant: f.tenant.value, cursor })}`), emptyMsg: (r) => empty(r.present ? 'bản ghi kiểm toán nào khớp' : 'dữ liệu kiểm toán', r.present ? 'Thử bỏ bộ lọc.' : 'File audit.jsonl chưa tồn tại.'),
    draw: (r) => body.append(table(['Seq', 'Thời gian', 'Sự kiện', 'Tenant', 'Actor', 'Công cụ', 'Quyết định', 'Lý do', 'Kết quả', 'Payload (đã che)'], r.items.map((e) => [String(e.seq), tm(e.ts), e.eventType, e.tenantId || '-', e.actorId || '-', e.toolId || '-', chip('decision', e.decision), e.reasonCode || '-', e.outcome || '-', e.payloadRedacted ? JSON.stringify(e.payloadRedacted).slice(0, 160) : '-']))) });
  const verify = async () => { clear(ver); ver.append(loadingBox()); try { const v = await api('/api/audit/verify'); clear(ver); ver.append(v.present ? msg(v.ok ? `Chuỗi băm hợp lệ: ${v.entries} bản ghi, seq cuối ${v.head.seq}` : `CHUỖI BĂM BỊ HỎNG tại bản ghi ${v.firstInvalid}/${v.entries}`, v.ok ? 'ok' : 'bad') : empty('dữ liệu kiểm toán để xác minh')); } catch (e) { if (e.handled) return; clear(ver); ver.append(errorBox(e, { retry: verify })); } };
  put(root, h('h1', null, 'Nhật ký kiểm toán (Audit explorer)'), tzNote(), h('form', { class: 'row', on: { submit: (e) => { e.preventDefault(); load(); } } }, field('Actor', f.actor), field('Resource / tool', f.resource), field('Quyết định', f.decision), field('Tenant', f.tenant), h('button', { type: 'submit' }, 'Lọc'), btn('Xác minh chuỗi băm', verify)), ver, body, foot);
  await load();
}

async function vKill(root) {
  put(root, h('h1', null, 'Công tắc khẩn cấp (Kill switch)'), h('p', { class: 'muted' }, 'Mọi thay đổi được ghi vào nhật ký kiểm toán của gateway. BẬT cần vai trò operator, TẮT cần approver. Phải gõ đúng chuỗi scope:id để xác nhận.'), tzNote());
  const out = h('div'); const dyn = h('div'); const slot = h('div');
  const draw = async (note) => {
    const r = await api('/api/killswitch'); clear(dyn); if (note) { clear(out); out.append(note); setTimeout(() => note.focus && note.focus(), 0); }
    dyn.append(h('h2', null, 'Đang bật'), r.kill.length ? table(['Phạm vi', 'Id', 'Từ lúc', ''], r.kill.map((k) => [k.scope, k.id, tm(k.at), session.role === 'approver' ? btn('Tắt…', () => killPanel({ scope: k.scope, id: k.id, on: false, slot, done: draw }), '', { 'aria-label': `Tắt công tắc ${k.scope}:${k.id}` }) : 'cần approver'])) : msg(r.present ? 'Không có công tắc khẩn cấp nào đang bật.' : 'Chưa có dữ liệu điều khiển.'));
    if (r.suspended.length) dyn.append(h('h2', null, 'Kết nối bị tạm ngừng'), table(['Tenant', 'Nhà cung cấp', 'Từ lúc'], r.suspended.map((s) => [s.tenantId, s.provider, tm(s.at)])));
  };
  put(root, out, dyn, slot);
  await draw();
  const scope = h('select', null, ['tenant', 'agent', 'tool'].map((s) => h('option', { value: s }, s))); const id = h('input', { placeholder: 'tenant, agent id hoặc tool id', size: 30 });
  const form = h('form', { class: 'row', on: { submit: (e) => { e.preventDefault(); const v = validateKill(scope.value, id.value, '', true); if (!v.ok && !v.want) { slot.replaceChildren(msg(v.message, 'bad')); return; } killPanel({ scope: scope.value, id: id.value.trim(), on: true, slot, done: draw }); } } }, field('Phạm vi', scope), field('Id', id), h('button', { type: 'submit', class: 'danger' }, 'Tiếp tục để bật…'));
  put(root, h('h2', null, 'Bật công tắc'), session.role === 'viewer' ? msg('Vai trò viewer chỉ được xem.') : form);
}

async function vEvals(root) {
  put(root, h('h1', null, 'Bảng đánh giá (Evaluations)')); const r = await api('/api/evals');
  if (!r.ran) return put(root, msg(r.message === undefined ? 'Chưa chạy đánh giá.' : `Chưa chạy đánh giá: ${r.message}`));
  put(root, r.simulated ? msg('Kết quả lấy từ fixture/mock giả lập (không dùng model hay nhà cung cấp thật).', 'warn') : null, h('div', { class: 'cards' }, h('div', { class: 'card' }, h('div', { class: 'muted' }, 'Cổng critical (cần 100%)'), h('div', { class: `n ${r.critical.gate === 'PASS' ? 'ok' : 'bad'}` }, `${r.critical.passed}/${r.critical.total} ${r.critical.gate === 'PASS' ? '✓' : '✕'} ${r.critical.gate}`)), h('div', { class: 'card' }, h('div', { class: 'muted' }, 'Tất cả ca'), h('div', { class: 'n' }, `${r.passed}/${r.total}`))),
    table(['Ca', 'Critical', 'Kết quả', 'Tiêu đề'], r.results.map((x) => [x.id, x.critical ? 'có' : 'không', x.passed ? '✓ PASS' : '✕ FAIL', x.title || ''])));
}

(async () => { if (store.get()) { try { session = await api('/api/session'); start(); return; } catch (e) { if (!e.handled) login(errorInfo(e, 'load').title); return; } } login(); })();
