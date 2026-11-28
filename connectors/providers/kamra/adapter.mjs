// Kamra PMS adapter (PmsPort). Real shapes taken from Kamra-PMS/kamra-pms @91e468a (Apache-2.0): kamra/api.py, kamra/mcp_tools.py,
// kamra/webhooks.py, docs-site/{api,integrations,connected-apps}.md. Mode V0.x: recorded/sandbox only, writes locked.
//
// IMPORTANT: Kamra has NO quote object (no quoteId / expiry / availability token) and NO cancel/change preview ids.
// The adapter EMULATES them locally (quote store with TTL + deterministic token) and re-quotes at create time to detect drift.
// Kamra tax logic is a per-property localization pack (India GST pack is the rich one); there is NO Vietnam pack in source.
// => this adapter refuses quote_get for VND/VN tenants (POLICY_DENIED) and always tags quotes with a warning.
import crypto from 'node:crypto';
import { ProviderAdapter, loadConnector, providerRef } from '../_shared/adapter-base.mjs';
import { ProviderError } from '../_shared/errors.mjs';
import { toMinor } from '../_shared/money.mjs';
import { hashPayload } from '../_shared/idempotency.mjs';
import { verifyTimestampedHmac } from '../_shared/signature.mjs';

const API = (fn) => `/api/method/kamra.api.${fn}`;
const sha = (v) => crypto.createHash('sha256').update(typeof v === 'string' ? v : hashPayload(v)).digest('hex');
const iso = (ms) => new Date(ms).toISOString();
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const nightsBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
const CANCEL_REASONS = ['Guest request', 'Change of plans', 'Duplicate booking', 'Payment failed', 'Weather / travel disruption', 'Booked elsewhere', 'Other'];
export const TAX_WARNING = 'KAMRA_TAX_IS_PER_PROPERTY_LOCALIZATION_PACK_NOT_VIETNAM_VALIDATED';

/** Kamra room type id is "<Property>-<CODE>"; the canonical roomType is the CODE. */
export function roomCode(id) {
  const code = String(id).split('-').pop().toUpperCase();
  if (!/^[A-Z]{2,6}$/.test(code)) throw new ProviderError('VALIDATION', 'ROOM_CODE_NOT_CANONICAL', `room type "${id}" has no 2-6 letter code`);
  return code;
}

export class KamraAdapter extends ProviderAdapter {
  /** @param {object} o ProviderAdapter options + {guestResolver?: (ctx, guestContactRef)=>Promise<{guest_name:string, phone?:string}>} */
  constructor(o) {
    super({ connector: loadConnector('kamra'), ...o });
    this.guestResolver = o.guestResolver;
    this.quotes = new Map(); this.previews = new Map(); this.byRequest = new Map(); this.currency = new Map();
    this.handlers = {
      'pms.availability_search': this.availabilitySearch, 'pms.quote_get': this.quoteGet, 'pms.reservation_create': this.reservationCreate,
      'pms.reservation_get': this.reservationGet, 'pms.change_preview': this.changePreview, 'pms.change_apply': this.changeApply,
      'pms.cancel_preview': this.cancelPreview, 'pms.cancel_apply': this.cancelApply, 'pms.metrics_daily': this.metricsDaily,
    };
  }
  _ttl(t) { return (t.quoteTtlSeconds ?? 900) * 1000; }
  _msg(res) { return res.body?.message; }
  async _currency(t) {
    if (!this.currency.has(t.property)) {
      const res = await this.call({ path: API('property_locale'), query: { property: t.property } });
      const c = this._msg(res)?.currency;
      if (!c) throw new ProviderError('PERMANENT', 'PROVIDER_SHAPE_MISMATCH', 'property_locale has no currency');
      this.currency.set(t.property, c);
    }
    return this.currency.get(t.property);
  }
  _denyVn(t, currency) {
    if (t.country === 'VN' || currency === 'VND') throw new ProviderError('POLICY_DENIED', 'PRICING_NOT_VALID_FOR_VIETNAM', 'Kamra pricing/tax is not validated for Vietnam; use a VN-validated PMS or a manual rate table');
  }

  async availabilitySearch(ctx, input, t) {
    const nights = nightsBetween(input.arrivalDate, input.departureDate);
    if (nights < 1 || nights > 31) throw new ProviderError('VALIDATION', 'BAD_STAY_LENGTH', 'availability_calendar covers 1..31 nights');
    const cur = await this._currency(t);
    const res = await this.call({ path: API('availability_calendar'), query: { property: t.property, start_date: input.arrivalDate, days: nights } });
    const cal = this._msg(res);
    const options = [];
    for (const rt of cal.room_types) {
      const code = roomCode(rt.room_type);
      if (input.roomType && input.roomType !== code) continue;
      const cells = rt.cells.slice(0, nights);
      options.push({ roomType: code, name: rt.room_type_name, availableUnits: Math.min(...cells.map((c) => c.available)), nightlyRateMinor: toMinor(cells[0].rate, cur), providerRef: providerRef('kamra', 'room-type', rt.room_type) });
    }
    return { propertyId: t.property, currency: cur, nights, options, providerRef: providerRef('kamra', 'property', t.property), notes: ['nightlyRateMinor is the 2-adult shelf rate from availability_calendar, not a quote'] };
  }

  async _rawQuote(t, input) {
    const res = await this.call({ path: API('get_quote'), query: { property: t.property, room_type: input.roomType, check_in_date: input.arrivalDate, check_out_date: input.departureDate, adults: input.adults, children: input.children ?? 0 } });
    const q = this._msg(res);
    const currency = q.currency;
    this._denyVn(t, currency);
    const total = toMinor(q.amount_after_tax, currency); const tax = toMinor(q.tax_amount, currency);
    const warnings = [TAX_WARNING];
    let amount = toMinor(q.amount_before_tax, currency);
    if (amount + tax !== total) { warnings.push('COMPONENT_SUM_MISMATCH_TOTAL_IS_AUTHORITATIVE'); amount = total - tax; }
    return { currency, totalMinor: total, taxesMinor: tax, amountMinor: amount, cancellation: q.cancellation || null, nights: q.nights, warnings };
  }

  async quoteGet(ctx, input, t) {
    const raw = await this._rawQuote(t, input);
    const now = this.clock.now();
    const core = { property: t.property, roomType: input.roomType, a: input.arrivalDate, d: input.departureDate, adults: input.adults, children: input.children ?? 0, total: raw.totalMinor, tax: raw.taxesMinor, cur: raw.currency };
    const quote = {
      quoteId: 'KQ-' + sha({ ...core, now, tenant: ctx.tenantId }).slice(0, 16), propertyId: t.property, roomType: input.roomType,
      amountMinor: raw.amountMinor, taxesMinor: raw.taxesMinor, totalMinor: raw.totalMinor, currency: raw.currency, expiresAt: iso(now + this._ttl(t)),
      policyVersion: 'kamra-cancel-' + sha(raw.cancellation || {}).slice(0, 8), availabilityToken: 'KAT-' + sha(core).slice(0, 24),
      cancellationTerms: raw.cancellation ? (raw.cancellation.free_now ? `free until ${raw.cancellation.free_until || 'arrival'}; then ${raw.cancellation.fee_label || raw.cancellation.fee_basis}` : `${raw.cancellation.fee_label || raw.cancellation.fee_basis} applies now`) : 'see property policy',
      providerRef: providerRef('kamra', 'quote-emulated', 'KQ'), emulated: ['quoteId', 'expiresAt', 'availabilityToken', 'policyVersion'], warnings: raw.warnings,
    };
    quote.providerRef.id = quote.quoteId;
    this.quotes.set(quote.quoteId, { ...quote, tenantId: ctx.tenantId, arrivalDate: input.arrivalDate, departureDate: input.departureDate, adults: input.adults, children: input.children ?? 0 });
    return quote;
  }

  async reservationCreate(ctx, input, t) {
    const q = this.quotes.get(input.quoteId);
    if (!q || q.tenantId !== ctx.tenantId) throw new ProviderError('VALIDATION', 'QUOTE_NOT_FOUND', 'quote unknown to this adapter');
    if (q.usedBy && q.usedBy !== input.requestId) throw new ProviderError('VALIDATION', 'QUOTE_ALREADY_USED', 'quote already converted');
    if (this.clock.now() > Date.parse(q.expiresAt)) throw new ProviderError('VALIDATION', 'QUOTE_EXPIRED', 'quote expired; request a new quote');
    if (input.availabilityToken !== q.availabilityToken) throw new ProviderError('VALIDATION', 'AVAILABILITY_TOKEN_INVALID', 'token mismatch');
    for (const [k, v] of [['roomType', input.roomType], ['arrivalDate', input.arrivalDate], ['departureDate', input.departureDate], ['adults', input.adults], ['children', input.children ?? 0]]) {
      if (q[k] !== v) throw new ProviderError('VALIDATION', 'QUOTE_MISMATCH', `request ${k} differs from quote`);
    }
    if (input.expectedTotalMinor !== q.totalMinor) throw new ProviderError('VALIDATION', 'PRICE_MISMATCH', 'expectedTotalMinor differs from quote');
    if (!this.guestResolver) throw new ProviderError('VALIDATION', 'GUEST_RESOLVER_REQUIRED', 'Kamra needs guest_name/phone; provide a guestResolver for guestContactRef');
    const guest = await this.guestResolver(ctx, input.guestContactRef);
    const fresh = await this._rawQuote(t, input); // drift check: Kamra re-prices at booking time
    if (fresh.totalMinor !== q.totalMinor) throw new ProviderError('VALIDATION', 'PRICE_CHANGED', 'price changed since quote; reconfirm', { quotedMinor: q.totalMinor, nowMinor: fresh.totalMinor });
    const res = await this.call({
      method: 'POST', path: API('create_booking'), write: true,
      body: { property: t.property, room_type: input.roomType, check_in_date: input.arrivalDate, check_out_date: input.departureDate, guest_name: guest.guest_name, phone: guest.phone, adults: input.adults, children: input.children ?? 0, source: 'AI Agent', idempotency_key: `eba:${ctx.tenantId}:${input.requestId}` },
    });
    const b = this._msg(res);
    if (b.status !== 'Confirmed') throw new ProviderError('PERMANENT', 'UNEXPECTED_BOOKING_STATUS', `booking status ${b.status}`);
    q.usedBy = input.requestId; this.byRequest.set(`${ctx.tenantId}|${input.requestId}`, b.reservation);
    const total = toMinor(b.amount_after_tax, q.currency);
    return {
      reservationId: b.reservation, status: 'confirmed', roomType: input.roomType, arrivalDate: input.arrivalDate, departureDate: input.departureDate, totalMinor: total, currency: q.currency,
      providerRef: providerRef('kamra', 'reservation', b.reservation), nativeIdempotentReplay: b.idempotent_replay === 1 || undefined,
      ...(total !== q.totalMinor ? { warnings: ['BOOKED_TOTAL_DIFFERS_FROM_QUOTE'] } : {}),
    };
  }

  async _detail(t, reservationId) {
    const res = await this.call({ path: API('reservation_detail'), query: { reservation: reservationId } });
    return this._msg(res);
  }
  _canon(t, d, cur) {
    if (/^waitlist/i.test(d.status)) throw new ProviderError('PERMANENT', 'UNSUPPORTED_STATUS', 'waitlisted stays are not confirmed reservations');
    const total = toMinor(d.amount_after_tax, cur); const paid = toMinor(d.advance_paid ?? 0, cur);
    return {
      reservationId: d.name, status: /^(Cancelled|No Show)$/.test(d.status) ? 'cancelled' : 'confirmed', providerStatus: d.status, roomType: roomCode(d.room_type),
      arrivalDate: String(d.check_in_date), departureDate: String(d.check_out_date), totalMinor: total, currency: cur,
      paymentStatus: d.money ? (d.money.due === 0 && total > 0 ? 'paid' : d.money.paid > 0 ? 'partial' : 'unpaid') : (paid > 0 ? 'partial' : 'unpaid'), depositPaidMinor: paid,
      providerRef: providerRef('kamra', 'reservation', d.name),
    };
  }
  async reservationGet(ctx, input, t) {
    let id = input.reservationId;
    if (!id && input.requestId) id = this.byRequest.get(`${ctx.tenantId}|${input.requestId}`);
    if (!id) throw new ProviderError('VALIDATION', 'RESERVATION_REF_REQUIRED', 'Kamra has no lookup by idempotency key; give reservationId (requestId only works for requests this adapter saw)');
    return this._canon(t, await this._detail(t, id), await this._currency(t));
  }

  async changePreview(ctx, input, t) {
    if (input.newRoomType) throw new ProviderError('VALIDATION', 'ROOM_TYPE_CHANGE_UNSUPPORTED', 'Kamra room-type moves use move_reservation/room_move_preview; not mapped in V0.3');
    const d = await this._detail(t, input.reservationId); const cur = await this._currency(t);
    const a = input.newArrivalDate || String(d.check_in_date); const dep = input.newDepartureDate || String(d.check_out_date);
    const res = await this.call({ path: API('amend_stay_preview'), query: { reservation: input.reservationId, check_in_date: a, check_out_date: dep } });
    const p = this._msg(res); const now = this.clock.now();
    const out = { previewId: 'KP-' + sha({ r: input.reservationId, a, dep, n: now }).slice(0, 16), reservationId: input.reservationId, currentTotalMinor: toMinor(p.current_amount, cur), newTotalMinor: toMinor(p.new_amount, cur), priceDeltaMinor: toMinor(p.difference, cur), available: true, requiresReconfirmation: true, expiresAt: iso(now + this._ttl(t)), providerRef: providerRef('kamra', 'change-preview-emulated', input.reservationId), warnings: ['AVAILABILITY_NOT_CHECKED_BY_AMEND_PREVIEW_OVERLAP_GUARD_RUNS_ON_APPLY'] };
    this.previews.set(out.previewId, { kind: 'change', tenantId: ctx.tenantId, reservationId: input.reservationId, a, dep, delta: out.priceDeltaMinor, snapshot: sha({ s: d.status, a: String(d.check_in_date), d: String(d.check_out_date), amt: d.amount_after_tax }), expiresAt: out.expiresAt });
    return out;
  }
  _preview(ctx, id, kind, reservationId) {
    const p = this.previews.get(id);
    if (!p || p.kind !== kind || p.tenantId !== ctx.tenantId) throw new ProviderError('VALIDATION', 'PREVIEW_NOT_FOUND', `${kind} preview not found`);
    if (p.reservationId !== reservationId) throw new ProviderError('VALIDATION', 'PREVIEW_MISMATCH', 'preview belongs to another reservation');
    if (this.clock.now() > Date.parse(p.expiresAt)) throw new ProviderError('VALIDATION', 'PREVIEW_EXPIRED', `${kind} preview expired`);
    return p;
  }
  async changeApply(ctx, input, t, { reconcile }) {
    const p = this._preview(ctx, input.previewId, 'change', input.reservationId);
    if (p.delta !== input.expectedPriceDeltaMinor) throw new ProviderError('VALIDATION', 'PRICE_MISMATCH', 'expectedPriceDeltaMinor differs from preview');
    const cur = await this._currency(t); let d = await this._detail(t, input.reservationId);
    if (reconcile && String(d.check_in_date) === p.a && String(d.check_out_date) === p.dep) return this._canon(t, d, cur); // earlier attempt did land
    const snap = sha({ s: d.status, a: String(d.check_in_date), d: String(d.check_out_date), amt: d.amount_after_tax });
    if (snap !== p.snapshot) throw new ProviderError('VALIDATION', 'STALE_PREVIEW', 'reservation changed since preview');
    await this.call({ method: 'POST', path: API('amend_stay'), write: true, body: { reservation: input.reservationId, check_in_date: p.a, check_out_date: p.dep, confirm_price: p.delta !== 0 ? 1 : 0 } });
    d = await this._detail(t, input.reservationId);
    return this._canon(t, d, cur);
  }

  async cancelPreview(ctx, input, t) {
    const cur = await this._currency(t); const d = await this._detail(t, input.reservationId);
    const res = await this.call({ path: API('cancellation_preview'), query: { reservation: input.reservationId } });
    const c = this._msg(res); const now = this.clock.now();
    const fee = toMinor(c.estimated_fee ?? 0, cur); const paid = toMinor(d.advance_paid ?? 0, cur);
    const out = {
      previewId: 'KC-' + sha({ r: input.reservationId, fee, n: now }).slice(0, 16), reservationId: input.reservationId, feeMinor: fee, refundMinor: Math.max(0, paid - fee), currency: cur,
      policyVersion: 'kamra-cancel-' + sha({ b: c.fee_basis, w: c.free_cancel_days, t: c.tier }).slice(0, 8),
      terms: `${c.inside_window ? 'inside' : 'outside'} free-cancel window (${c.free_cancel_days}d); fee basis ${c.fee_basis}`, expiresAt: iso(now + this._ttl(t)),
      providerRef: providerRef('kamra', 'cancel-preview-emulated', input.reservationId), warnings: ['refundMinor derived as advance_paid - fee (Kamra credit-note rule); payment refunds are not executed by this tool'],
    };
    this.previews.set(out.previewId, { kind: 'cancel', tenantId: ctx.tenantId, reservationId: input.reservationId, fee, refund: out.refundMinor, expiresAt: out.expiresAt });
    return out;
  }
  async cancelApply(ctx, input, t, { reconcile }) {
    const p = this._preview(ctx, input.previewId, 'cancel', input.reservationId);
    if (p.fee !== input.expectedFeeMinor || p.refund !== input.expectedRefundMinor) throw new ProviderError('VALIDATION', 'PRICE_MISMATCH', 'fee/refund differ from preview', { fee: p.fee, refund: p.refund });
    const cur = await this._currency(t);
    if (reconcile) { const d0 = await this._detail(t, input.reservationId); if (d0.status === 'Cancelled') return this._canon(t, d0, cur); }
    const fresh = toMinor((this._msg(await this.call({ path: API('cancellation_preview'), query: { reservation: input.reservationId } }))).estimated_fee ?? 0, cur);
    if (fresh !== p.fee) throw new ProviderError('VALIDATION', 'STALE_PREVIEW', 'cancellation fee changed since preview', { previewFeeMinor: p.fee, nowFeeMinor: fresh });
    const reason = CANCEL_REASONS.includes(input.reason) ? input.reason : 'Other';
    await this.call({ method: 'POST', path: API('cancel_reservation'), write: true, body: { reservation: input.reservationId, reason, note: input.reason && reason === 'Other' ? input.reason : undefined, waive_fee: 0 } });
    return this._canon(t, await this._detail(t, input.reservationId), cur);
  }

  async metricsDaily(ctx, input, t) {
    const cur = await this._currency(t);
    const res = await this.call({ path: API('owner_briefing'), query: { property: t.property, date: addDays(input.date, 1) } }); // "yesterday" of D+1 is D
    const b = this._msg(res);
    return { date: input.date, complete: false, reason: 'owner_briefing gives room revenue for the previous day only; occupancy/arrivals are as-of the briefing date, so they are omitted. Use night-audit data for closed-day KPIs.', currency: cur, revenueMinor: toMinor(b.yesterday.room_revenue ?? 0, cur), providerRef: providerRef('kamra', 'owner_briefing', addDays(input.date, 1)) };
  }

  /** X-Kamra-Signature = sha256=HMAC(secret, "{X-Kamra-Timestamp}.{raw body}"), 5 min tolerance; X-Kamra-Event-Id dedups. */
  verifyWebhook({ secret, headers, rawBody, nowMs }) {
    const h = Object.fromEntries(Object.entries(headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    const r = verifyTimestampedHmac({ secret, timestamp: h['x-kamra-timestamp'], rawBody, signature: h['x-kamra-signature'], nowMs });
    return r.ok ? { ok: true, eventId: h['x-kamra-event-id'], event: h['x-kamra-event'] } : r;
  }
}

export function createAdapter(opts) { return new KamraAdapter(opts); }
