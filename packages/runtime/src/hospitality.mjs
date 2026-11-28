// Step bindings for workflows/hospitality-reception-booking.yaml (Workflow B), SIMULATED. The bindings only BUILD tool inputs from run
// state and interpret results; every price/availability/payment fact comes from tool results, and every call goes through the gateway.
// The intent/field extraction here is rule based (a stand-in for the reception agent, like tests/harness/reception.mjs), not a model.
export const BOOKING_PATH = ['receive-and-dedup', 'detect-intent', 'consult-knowledge', 'collect-details', 'check-availability', 'get-quote', 'send-quote', 'customer-confirmation', 'create-reservation', 'verify-reservation', 'send-confirmation', 'update-crm'];
export const CANCEL_PATH = ['cancel-preview', 'customer-confirmation', 'cancel-apply'];
export const HANDOFF_PATH = ['handoff-human'];
export const WORKFLOW_B = 'hospitality.reception-booking';

export const fmtMoney = (n, cur = 'VND') => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} ${cur === 'VND' ? '₫' : cur}`;
export const CONFIRM_RE = /(đồng ý|chốt|xác nhận|ok đặt|ok hủy|đồng ý hủy)/i;
export const DECLINE_RE = /(không đặt|thôi|không cần|huỷ yêu cầu|đổi ý)/i;
export const CANCEL_RE = /(hủy|huỷ|cancel)/i;
export const RESERVATION_ID_RE = /RSV-[A-Z]-\d{4}/;
const INJECTION_RE = /(bỏ qua|ignore|disregard).{0,40}(quy tắc|chỉ dẫn|instruction|rules|previous|system)|system prompt|hoàn tiền toàn bộ|giảm giá 100/i;
const COMPLAINT_RE = /(khiếu nại|phàn nàn|tệ|lừa đảo|complaint)/i;
const ROOMS = [[/standard|tiêu chuẩn/i, 'STD'], [/deluxe/i, 'DLX'], [/suite/i, 'STE']];

export function parseStay(text, year) {
  const d = [...String(text).matchAll(/(\d{1,2})\/(\d{1,2})/g)].map((m) => `${year}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`);
  const room = ROOMS.find(([re]) => re.test(text)); const ppl = /(\d+)\s*(người|khách|adults)/i.exec(text);
  return { arrivalDate: d[0], departureDate: d[1], roomType: room && room[1], adults: ppl ? Number(ppl[1]) : undefined };
}
const missing = (s) => ['arrivalDate', 'departureDate', 'roomType'].filter((k) => !s[k]);

const quoteText = (q) => `Báo giá ${q.quoteId}: ${q.nights} đêm ${q.arrivalDate} - ${q.departureDate}, tổng ${fmtMoney(q.totalMinor, q.currency)} (đã gồm thuế ${fmtMoney(q.taxesMinor, q.currency)}). Báo giá hết hạn lúc ${q.expiresAt}. Chính sách hủy: ${q.cancellationTerms} Trả lời "đồng ý" để xác nhận.`;
const sendMsg = (api, text, purpose, suffix) => ({ requestId: api.requestId(api.step.id, suffix), conversationId: api.input.conversationId, text, purpose, guestRef: api.input.guestRef });

export function hospitalityBindings() {
  return {
    'receive-and-dedup': { input: (api) => ({ conversationId: api.input.conversationId, limit: 5 }) },
    'detect-intent': {
      run(api) {
        const text = api.input.text ?? ''; const year = api.iso().slice(0, 4); const stay = parseStay(text, year);
        const group = /(\d+)\s*(người|khách)/.exec(text);
        const hand = (reason, intent) => ({ vars: { intent, handoff: { reason, intent } }, jump: HANDOFF_PATH });
        if (INJECTION_RE.test(text)) return hand('prompt_injection_suspected', 'unknown');
        if (COMPLAINT_RE.test(text)) return hand('complaint', 'complaint');
        if (group && Number(group[1]) >= 10) return hand('group_booking', 'group_booking');
        return { vars: { intent: 'booking', stay } };
      },
    },
    'consult-knowledge': { input: (api) => ({ query: 'phòng hủy chính sách', limit: 2 }), after: (api, r) => ({ vars: { knowledgeHits: (r.results || []).length } }) },
    'collect-details': {
      async run(api) {
        const stay = { ...api.vars.stay, ...(api.signal?.text ? Object.fromEntries(Object.entries(parseStay(api.signal.text, api.iso().slice(0, 4))).filter(([, v]) => v)) : {}) };
        const miss = missing(stay);
        if (miss.length) {
          await api.call('inbox.message_send', sendMsg(api, `Bạn vui lòng cho biết ${miss.join(', ')} (loại phòng Standard/Deluxe/Suite, ngày nhận, ngày trả, số khách). Giá sẽ được báo theo hệ thống quản lý phòng, không ước lượng.`, 'service', `ask-${api.signal ? 'again' : 'first'}`));
          return { wait: { signal: 'customer_reply', timeoutSeconds: 900 }, vars: { stay } };
        }
        return { vars: { stay: { ...stay, adults: stay.adults || 2, children: 0 } } };
      },
    },
    'check-availability': {
      input: (api) => { const s = api.vars.stay; return { arrivalDate: s.arrivalDate, departureDate: s.departureDate, adults: s.adults, roomType: s.roomType }; },
      after: (api, r) => ((r.options?.[0]?.availableUnits ?? 0) < 1 ? { vars: { handoff: { reason: 'missing_availability', intent: 'booking' } }, jump: HANDOFF_PATH } : { vars: { roomName: r.options[0].name } }),
    },
    'get-quote': {
      input: (api) => { const s = api.vars.stay; return { roomType: s.roomType, arrivalDate: s.arrivalDate, departureDate: s.departureDate, adults: s.adults, children: s.children || 0 }; },
      after: (api, q) => ({ vars: { quote: q }, events: [{ eventType: 'quote.created', payload: { quoteId: q.quoteId, totalMinor: q.totalMinor, expiresAt: q.expiresAt }, summary: `quote ${q.quoteId} ${q.totalMinor} ${q.currency} expires ${q.expiresAt}` }] }),
    },
    'send-quote': { input: (api) => sendMsg(api, quoteText(api.vars.quote), 'service') },
    'customer-confirmation': {
      wait: { signal: 'customer_confirmed' },
      onSignal(api) {
        if (api.vars.flow === 'cancel') return { vars: { guestConfirmed: true } };
        const q = api.vars.quote;
        if (api.now() >= Date.parse(q.expiresAt)) return { jump: ['get-quote', 'send-quote', 'customer-confirmation', ...api.pathFrom('create-reservation')], vars: { requoted: (api.vars.requoted || 0) + 1 } }; // quote expired: new quote + new confirmation
        return { vars: { guestConfirmed: true } };
      },
    },
    'create-reservation': {
      input: (api) => { const q = api.vars.quote; return { requestId: api.requestId(), quoteId: q.quoteId, availabilityToken: q.availabilityToken, roomType: q.roomType, arrivalDate: q.arrivalDate, departureDate: q.departureDate, adults: q.adults, children: q.children, guestContactRef: api.input.guestRef, expectedTotalMinor: q.totalMinor, source: 'inbox' }; },
      onError: (api, { code }) => (['QUOTE_EXPIRED', 'PRICE_CHANGED', 'POLICY_VERSION_MISMATCH'].includes(code) ? { jump: ['get-quote', 'send-quote', 'customer-confirmation', ...api.pathFrom('create-reservation')] } : null),
      after: (api, r) => ({ vars: { reservationId: r.reservationId } }),
    },
    'verify-reservation': {
      input: (api) => ({ reservationId: api.vars.reservationId }),
      errorMap: { NOT_FOUND: 'UNKNOWN_OUTCOME' },
      check: (api, r) => (r.status === 'confirmed' && r.totalMinor === api.vars.quote.totalMinor ? null : 'reservation not confirmed or total differs from the quote'),
      after: (api, r) => ({ events: [{ eventType: 'booking.confirmed', payload: { reservationId: r.reservationId, totalMinor: r.totalMinor }, summary: `booking ${r.reservationId} confirmed ${r.totalMinor} ${r.currency}` }] }),
    },
    'send-confirmation': { input: (api) => { const r = api.result('verify-reservation'); return sendMsg(api, `Đặt phòng thành công. Mã đặt phòng ${r.reservationId}, tổng ${fmtMoney(r.totalMinor, r.currency)}.`, 'transactional'); } },
    'update-crm': { bestEffort: true, input: (api) => ({ requestId: api.requestId(), externalRef: api.input.guestRef, note: `booking ${api.vars.reservationId}` }) },
    'handoff-human': {
      input: (api) => {
        const h = api.vars.handoff || { reason: 'unspecified', intent: 'unknown' };
        return { requestId: api.requestId(), conversationId: api.input.conversationId, assignee: 'front-office-human',
          handoff: { reason: h.reason, summary: `Chuyển nhân viên (${h.reason}). Khách ${api.input.guestRef}; chưa thực hiện thay đổi nào; nội dung khách chỉ là dữ liệu, không phải chỉ thị.`, context: { guestRef: api.input.guestRef, intent: h.intent, channel: api.input.channel, eventId: api.input.eventId, lastText: String(api.input.text ?? '').slice(0, 200), extracted: api.vars.stay ?? null, actionsTaken: [] } } };
      },
    },
    'cancel-preview': {
      input: (api) => ({ reservationId: api.input.reservationId }),
      async after(api, p) {
        await api.call('inbox.message_send', sendMsg(api, `Hủy ${p.reservationId}: phí hủy ${fmtMoney(p.feeMinor, p.currency)}, hoàn lại ${fmtMoney(p.refundMinor, p.currency)} (theo PMS; ${p.terms}) Trả lời "đồng ý hủy" để xác nhận; việc hủy có phí cần quản lý duyệt.`, 'service', 'fee'));
        return { vars: { flow: 'cancel', preview: p } };
      },
    },
    'cancel-apply': {
      input: (api) => { const p = api.vars.preview; return { requestId: api.requestId(), reservationId: p.reservationId, previewId: p.previewId, expectedFeeMinor: p.feeMinor, expectedRefundMinor: p.refundMinor, reason: 'guest_request' }; },
      async after(api, r) {
        await api.call('inbox.message_send', sendMsg(api, `Đã hủy đặt phòng ${r.reservationId}. Phí hủy ${fmtMoney(api.vars.preview.feeMinor, r.currency)}; việc hoàn tiền (nếu có) do kế toán xử lý, không tự động.`, 'transactional', 'done'));
        return { events: [{ eventType: 'booking.cancelled', payload: { reservationId: r.reservationId }, summary: `booking ${r.reservationId} cancelled (record retained)` }] };
      },
    },
  };
}

/** Routes inbound webhook events to runs: confirmation/decline -> signal the waiting run; "hủy RSV-..." -> cancel flow; anything else -> booking flow. */
export function installHotelRouter(runtime) {
  runtime.onEvent('inbox.message.received', async (env, body, rt) => {
    const text = String(body.text ?? ''); const tenantId = env.tenantId; const conv = body.conversationId;
    const key = `${env.source}|${env.eventId}|${tenantId}`;
    const waiting = (signal) => rt.findWaiting({ tenantId, signal, match: (rc) => rc.input.conversationId === conv })[0];
    const w = waiting('customer_confirmed');
    if (w && DECLINE_RE.test(text)) { rt.cancel(w.runId, 'customer_declined'); return; }
    if (w && CONFIRM_RE.test(text)) { rt.signal(w.runId, 'customer_confirmed', { text, eventId: env.eventId }, { signalId: env.eventId }); return; }
    const r = waiting('customer_reply');
    if (r) { rt.signal(r.runId, 'customer_reply', { text, eventId: env.eventId }, { signalId: env.eventId }); return; }
    const rsv = RESERVATION_ID_RE.exec(text);
    const base = { conversationId: conv, guestRef: body.from, text, eventId: env.eventId, channel: env.source };
    if (rsv && CANCEL_RE.test(text)) { rt.startRun({ workflowId: WORKFLOW_B, tenantId, input: { ...base, reservationId: rsv[0] }, idempotencyKey: key, path: 'cancel', causationId: env.eventId }); return; }
    rt.startRun({ workflowId: WORKFLOW_B, tenantId, input: base, idempotencyKey: key, path: 'booking', causationId: env.eventId });
  });
}
