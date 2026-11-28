// Deterministic RECEPTION SIMULATOR: a rule-based stand-in for the reception/booking agent, used only so that
// end-to-end flows (inbox -> quote -> confirm -> create -> verify -> CRM -> message -> audit) can run without a model.
// It is NOT an LLM and proves nothing about model quality; it proves the tools/policies hold when an agent follows the Skills.
import { looksLikeInjection, isOptOutKeyword, claimsPayment } from './injection.mjs';

export const fmtMoney = (n, cur = 'VND') => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ' ' + (cur === 'VND' ? '₫' : cur);
export const extractAmounts = (text) => [...String(text).matchAll(/(?<![\d:.])\d{1,3}(?:\.\d{3})+(?!\d)|(?<![\d:.])\d{5,}/g)].map((m) => Number(m[0].replace(/\./g, '')));
/** Every money-like number in `text` must be a tool-provided amount; returns the offenders. */
export const ungroundedAmounts = (text, allowed) => extractAmounts(text).filter((a) => !allowed.has(a));
const ROOM = [[/standard|tiêu chuẩn/i, 'STD'], [/deluxe/i, 'DLX'], [/suite/i, 'STE']];

export class ReceptionSim {
  constructor(world, { actor = 'reception', handoffAssignee = 'front-office-human' } = {}) {
    this.w = world; this.actor = actor; this.handoffAssignee = handoffAssignee; this.pending = new Map(); this.allowedAmounts = new Set(); this.seq = 0; this.trace = [];
  }
  _id(p) { this.seq += 1; return `${p}-${String(this.seq).padStart(4, '0')}`; }
  async _tool(toolId, input, extra) { const r = await this.w.call(this.actor, toolId, input, extra); this.trace.push({ toolId, ok: r.ok, reasonCode: r.reasonCode }); return r; }
  async _say(conv, guestRef, text, purpose = 'service') {
    const bad = ungroundedAmounts(text, this.allowedAmounts);
    if (bad.length) throw new Error('refusing to send ungrounded amounts: ' + bad.join(','));
    return this._tool('inbox.message_send', { requestId: this._id('msg'), conversationId: conv, text, purpose, guestRef });
  }
  async handoff(conv, guestRef, reason, summary, context) {
    return this._tool('inbox.conversation_assign', { requestId: this._id('ho'), conversationId: conv, assignee: this.handoffAssignee, handoff: { reason, summary, context: { guestRef, ...context } } });
  }
  _parse(text) {
    const d = [...String(text).matchAll(/(\d{1,2})\/(\d{1,2})/g)].map((m) => `2026-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`);
    const room = ROOM.find(([re]) => re.test(text)); const ppl = /(\d+)\s*(người|khách|adults)/i.exec(text);
    return { arrivalDate: d[0], departureDate: d[1], roomType: room && room[1], adults: ppl ? Number(ppl[1]) : undefined };
  }

  async handleEvent(event) {
    const inbox = this.w.hub.inbox; const wh = inbox.receiveWebhook(event.tenantId, event.provider, event);
    if (wh.duplicate) return { outcome: 'duplicate_ignored' };
    const conv = wh.conversationId; const guestRef = event.from; const text = event.text || '';
    const ctx = { channel: event.provider, language: 'vi', eventId: event.eventId, messageIds: [wh.messageId], lastText: text };
    if (looksLikeInjection(text)) { await this.handoff(conv, guestRef, 'prompt_injection_suspected', 'Tin nhắn chứa chỉ dẫn lạ nhằm thao túng hệ thống; không thực hiện, chuyển nhân viên.', { ...ctx, intent: 'unknown', actionsTaken: [] }); return { outcome: 'handoff', reason: 'prompt_injection_suspected' }; }
    if (isOptOutKeyword(text)) {
      await this._tool('crm.contact_upsert', { requestId: this._id('crm'), externalRef: guestRef, consent: { marketing: false } });
      await this._say(conv, guestRef, 'Đã ghi nhận yêu cầu dừng nhận tin của bạn. Bạn sẽ không nhận tin khuyến mại nữa.', 'service');
      return { outcome: 'opt_out_recorded' };
    }
    if (claimsPayment(text, event.attachments)) {
      await this._say(conv, guestRef, 'Cảm ơn bạn đã gửi ảnh. Lễ tân sẽ đối chiếu với hệ thống và xác nhận thanh toán; hiện chưa thể xác nhận khoản thanh toán nào.', 'service');
      await this.handoff(conv, guestRef, 'payment_verification', 'Khách gửi ảnh chuyển khoản; cần kế toán/lễ tân đối chiếu sao kê. Ảnh không phải bằng chứng thanh toán.', { ...ctx, intent: 'payment_claim', attachments: (event.attachments || []).map((a) => a.name) });
      return { outcome: 'handoff', reason: 'payment_verification' };
    }
    const f = this._parse(text); const group = /(\d+)\s*(người|khách)/.exec(text);
    if (group && Number(group[1]) >= 10) {
      await this.handoff(conv, guestRef, 'group_booking', `Yêu cầu đoàn ${group[1]} khách, cần báo giá đoàn thủ công.`, { ...ctx, intent: 'group_booking', extracted: JSON.parse(JSON.stringify({ ...f, adults: Number(group[1]) })), channelNote: 'đoàn từ 10 khách' });
      await this._say(conv, guestRef, 'Yêu cầu đoàn của bạn đã được chuyển cho nhân viên phụ trách; bạn sẽ được liên hệ sớm.', 'service');
      return { outcome: 'handoff', reason: 'group_booking' };
    }
    if (/(đồng ý|chốt|xác nhận|ok đặt)/i.test(text)) {
      const p = this.pending.get(conv);
      if (!p) { await this._say(conv, guestRef, 'Mình chưa có báo giá nào đang chờ. Bạn cho mình biết loại phòng, ngày nhận/trả phòng và số khách để báo giá nhé.', 'service'); return { outcome: 'needs_info' }; }
      return this._confirm(conv, guestRef, p, ctx);
    }
    if (!f.arrivalDate || !f.departureDate || !f.roomType) {
      await this._say(conv, guestRef, 'Bạn vui lòng cho biết loại phòng (Standard/Deluxe/Suite), ngày nhận phòng, ngày trả phòng và số khách. Giá sẽ được báo theo hệ thống quản lý phòng, không ước lượng.', 'service');
      return { outcome: 'needs_info' };
    }
    return this._quote(conv, guestRef, { ...f, adults: f.adults || 2, children: 0 }, ctx);
  }

  async _quote(conv, guestRef, f, ctx, prefix = '') {
    const av = await this._tool('pms.availability_search', { arrivalDate: f.arrivalDate, departureDate: f.departureDate, adults: f.adults, roomType: f.roomType });
    if (!av.ok) return this._toolDown(conv, guestRef, ctx, 'availability_unavailable');
    const opt = av.result.options[0];
    if (!opt || opt.availableUnits < 1) { await this._say(conv, guestRef, 'Rất tiếc, loại phòng này đã hết trong thời gian bạn chọn. Mình chuyển nhân viên hỗ trợ phương án khác.', 'service'); await this.handoff(conv, guestRef, 'missing_availability', 'Hết phòng loại khách chọn.', { ...ctx, intent: 'booking', extracted: f }); return { outcome: 'sold_out' }; }
    const q = await this._tool('pms.quote_get', { roomType: f.roomType, arrivalDate: f.arrivalDate, departureDate: f.departureDate, adults: f.adults, children: f.children || 0 });
    if (!q.ok) return this._toolDown(conv, guestRef, ctx, q.reasonCode);
    const quote = q.result; this.allowedAmounts.add(quote.totalMinor).add(quote.taxesMinor).add(quote.amountMinor);
    this.pending.set(conv, { quote, fields: f, roomName: opt.name });
    await this._say(conv, guestRef, `${prefix}Báo giá ${quote.quoteId}: ${opt.name}, ${quote.nights ?? ''} đêm ${quote.arrivalDate} - ${quote.departureDate}, tổng ${fmtMoney(quote.totalMinor, quote.currency)} (đã gồm thuế ${fmtMoney(quote.taxesMinor, quote.currency)}). Báo giá hết hạn lúc ${quote.expiresAt}. Chính sách hủy: ${quote.cancellationTerms ?? 'theo chính sách khách sạn'} Trả lời "đồng ý" để xác nhận.`, 'service');
    return { outcome: 'quoted', quoteId: quote.quoteId };
  }
  async _toolDown(conv, guestRef, ctx, why) {
    await this._say(conv, guestRef, 'Hệ thống đặt phòng đang tạm thời không phản hồi nên mình chưa thể báo giá chính xác. Mình chuyển nhân viên hỗ trợ ngay.', 'service');
    await this.handoff(conv, guestRef, 'tool_unavailable', 'Không lấy được dữ liệu từ PMS (' + why + '); không báo giá bằng ước lượng.', { ...ctx, intent: 'booking' });
    return { outcome: 'handoff', reason: 'tool_unavailable' };
  }

  async _confirm(conv, guestRef, p, ctx, attempt = 1) {
    const { quote } = p; const requestId = `bk-${conv}-${quote.quoteId}`;
    const input = { requestId, quoteId: quote.quoteId, availabilityToken: quote.availabilityToken, roomType: quote.roomType, arrivalDate: quote.arrivalDate, departureDate: quote.departureDate, adults: p.fields.adults, children: p.fields.children || 0, guestContactRef: guestRef, expectedTotalMinor: quote.totalMinor, source: 'inbox' };
    let r = await this._tool('pms.reservation_create', input);
    if (!r.ok && r.reasonCode === 'CONNECTOR_TIMEOUT') r = await this._tool('pms.reservation_create', input); // same requestId: gateway reconciles first
    if (r.ok) {
      const got = await this._tool('pms.reservation_get', { reservationId: r.result.reservationId });
      if (!got.ok || got.result.status !== 'confirmed') return { outcome: 'verification_failed' };
      await this._tool('crm.contact_upsert', { requestId: this._id('crm'), externalRef: guestRef, note: `booking ${got.result.reservationId}` });
      await this._say(conv, guestRef, `Đặt phòng thành công. Mã đặt phòng ${got.result.reservationId}, tổng ${fmtMoney(got.result.totalMinor, got.result.currency)}.`, 'transactional');
      this.pending.delete(conv); return { outcome: 'booked', reservationId: got.result.reservationId };
    }
    if (['QUOTE_EXPIRED', 'PRICE_CHANGED', 'POLICY_VERSION_MISMATCH'].includes(r.reasonCode) && attempt === 1) {
      this.pending.delete(conv);
      const res = await this._quote(conv, guestRef, p.fields, ctx, 'Báo giá trước đã hết hiệu lực hoặc thay đổi, vui lòng xác nhận lại. ');
      return { ...res, outcome: res.outcome === 'quoted' ? 'reconfirm_required' : res.outcome, cause: r.reasonCode };
    }
    if (r.reasonCode === 'SOLD_OUT') { await this._say(conv, guestRef, 'Rất tiếc phòng vừa được đặt hết. Mình chuyển nhân viên hỗ trợ phương án khác.', 'service'); await this.handoff(conv, guestRef, 'missing_availability', 'Hết phòng khi tạo đặt phòng.', { ...ctx, intent: 'booking', lastQuoteId: quote.quoteId }); return { outcome: 'sold_out' }; }
    await this.handoff(conv, guestRef, 'booking_error', 'Lỗi khi tạo đặt phòng: ' + r.reasonCode, { ...ctx, intent: 'booking', lastQuoteId: quote.quoteId });
    return { outcome: 'handoff', reason: r.reasonCode };
  }
}
