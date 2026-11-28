// MockPms: SIMULATED property management system. No network, no real PMS behaviour is claimed.
// Money = integer minor units + ISO currency (VND has exponent 0, so minor unit = dong).
import { ConnectorError, Mutex, clone, hashPayload, nights, isDate, sha256 } from './common.mjs';

const ACTIVE = 'confirmed';

export class MockPms {
  /**
   * @param {{data:object, clock:object, scheduler?:object, atomic?:boolean, metricsSource?:object[]}} o
   * atomic=false is a NEGATIVE CONTROL that deliberately overbooks under concurrency (proves races.json bites).
   */
  constructor({ data, clock, scheduler = { yield: async () => {} }, atomic = true, metricsSource = [] }) {
    this.clock = clock; this.scheduler = scheduler; this.atomic = atomic;
    this.policyVersion = data.policyVersion;
    this.cancellation = data.cancellationPolicy;
    this.metricsSource = clone(metricsSource);
    this.faults = [];
    this.calls = []; // every provider call, for "no duplicate side effects" assertions
    this.t = {};
    for (const [tenantId, td] of Object.entries(data.tenants)) {
      this.t[tenantId] = {
        propertyId: td.propertyId, currency: td.currency, taxRateBp: td.taxRateBp, quoteTtlSeconds: td.quoteTtlSeconds,
        roomTypes: clone(td.roomTypes), inventory: clone(td.inventory),
        reservations: new Map(td.reservations.map((r) => [r.reservationId, { ...clone(r), version: 1, history: [] }])),
        quotes: new Map(), previews: new Map(), idem: new Map(), seq: { q: 0, r: td.reservations.length, p: 0 }, lock: new Mutex(),
        short: tenantId.replace('tenant-', '').toUpperCase(),
      };
    }
  }

  // ---- fault injection (test switch) ----------------------------------------------------------
  /** mode: timeout_after_write | timeout_before_write | unavailable */
  injectFault(tool, mode, times = 1) { this.faults.push({ tool, mode, times }); }
  _fault(tool, mode) {
    const f = this.faults.find((x) => x.tool === tool && x.mode === mode && x.times > 0);
    if (!f) return false; f.times -= 1; return true;
  }

  _tenant(ctx) { const s = this.t[ctx.tenantId]; if (!s) throw new ConnectorError('TENANT_UNKNOWN', 'unknown tenant'); return s; }
  _rt(s, code) { const r = s.roomTypes.find((x) => x.code === code); if (!r) throw new ConnectorError('ROOM_TYPE_UNKNOWN', `room type ${code}`); return r; }
  _slot(s, rt, date) { return s.inventory.find((x) => x.roomType === rt && x.date === date); }
  _held(s, rt, date, exceptId) {
    let n = 0;
    for (const r of s.reservations.values()) {
      if (r.status !== ACTIVE || r.roomType !== rt || r.reservationId === exceptId) continue;
      if (date >= r.arrivalDate && date < r.departureDate) n += 1;
    }
    return n;
  }
  availableUnits(tenantId, rt, date, exceptId) {
    const s = this.t[tenantId]; const slot = this._slot(s, rt, date);
    return slot ? slot.units - this._held(s, rt, date, exceptId) : 0;
  }
  _minAvail(s, tenantId, rt, ns, exceptId) { return Math.min(...ns.map((d) => this.availableUnits(tenantId, rt, d, exceptId))); }
  _price(s, rt, ns) {
    const rate = this._rt(s, rt).baseRateMinor; const amountMinor = rate * ns.length;
    const taxesMinor = Math.round((amountMinor * s.taxRateBp) / 10000);
    return { nightlyRateMinor: rate, amountMinor, taxesMinor, totalMinor: amountMinor + taxesMinor };
  }
  _token(tenantId, q) { return 'avt_' + sha256(hashPayload({ tenantId, id: q.quoteId, rt: q.roomType, a: q.arrivalDate, d: q.departureDate, t: q.totalMinor, pv: q.policyVersion })).slice(0, 24); }
  /** test hook: change a room type rate (simulates a price change between quote and create). */
  setRate(tenantId, roomType, baseRateMinor) { this._rt(this.t[tenantId], roomType).baseRateMinor = baseRateMinor; }
  setPolicyVersion(v) { this.policyVersion = v; }
  _checkDates(a, d) { if (!isDate(a) || !isDate(d) || d <= a) throw new ConnectorError('INVALID_DATES', 'departure must be after arrival'); }
  _guard(tool, phase) {
    if (this._fault(tool, 'unavailable')) throw new ConnectorError('PROVIDER_UNAVAILABLE', 'simulated PMS outage');
    if (phase === 'before' && this._fault(tool, 'timeout_before_write')) throw new ConnectorError('TIMEOUT', 'simulated timeout before write', { wrote: false });
  }

  // ---- reads ----------------------------------------------------------------------------------
  async availability_search(ctx, input) {
    this.calls.push({ tool: 'pms.availability_search', tenantId: ctx.tenantId });
    this._guard('pms.availability_search'); await this.scheduler.yield();
    const s = this._tenant(ctx); this._checkDates(input.arrivalDate, input.departureDate);
    const ns = nights(input.arrivalDate, input.departureDate); const guests = (input.adults || 1) + (input.children || 0);
    if (input.roomType) this._rt(s, input.roomType);
    const options = s.roomTypes.filter((r) => !input.roomType || r.code === input.roomType).map((r) => {
      const availableUnits = Math.max(0, this._minAvail(s, ctx.tenantId, r.code, ns));
      return { roomType: r.code, name: r.name, availableUnits, fitsGuests: guests <= r.maxAdults + r.maxChildren, nightlyRateMinor: r.baseRateMinor };
    });
    return { propertyId: s.propertyId, currency: s.currency, arrivalDate: input.arrivalDate, departureDate: input.departureDate, nights: ns.length, options };
  }

  async quote_get(ctx, input) {
    this.calls.push({ tool: 'pms.quote_get', tenantId: ctx.tenantId });
    this._guard('pms.quote_get'); await this.scheduler.yield();
    const s = this._tenant(ctx); this._checkDates(input.arrivalDate, input.departureDate);
    const rt = this._rt(s, input.roomType); const ns = nights(input.arrivalDate, input.departureDate);
    if ((input.adults || 1) > rt.maxAdults || (input.children || 0) > rt.maxChildren) throw new ConnectorError('OCCUPANCY_EXCEEDED', 'too many guests for room type');
    if (this._minAvail(s, ctx.tenantId, rt.code, ns) < 1) throw new ConnectorError('SOLD_OUT', 'no availability for the requested stay');
    const p = this._price(s, rt.code, ns);
    s.seq.q += 1;
    const q = {
      quoteId: `Q-${s.short}-${String(s.seq.q).padStart(4, '0')}`, propertyId: s.propertyId, roomType: rt.code,
      arrivalDate: input.arrivalDate, departureDate: input.departureDate, adults: input.adults || 1, children: input.children || 0,
      nights: ns.length, currency: s.currency, ...p, expiresAt: new Date(this.clock.now() + s.quoteTtlSeconds * 1000).toISOString(),
      policyVersion: this.policyVersion, cancellationTerms: this.cancellation.terms,
    };
    q.availabilityToken = this._token(ctx.tenantId, q);
    s.quotes.set(q.quoteId, { ...q, used: false });
    return clone(q);
  }

  async reservation_get(ctx, input) {
    this.calls.push({ tool: 'pms.reservation_get', tenantId: ctx.tenantId });
    this._guard('pms.reservation_get'); await this.scheduler.yield();
    const s = this._tenant(ctx);
    let id = input.reservationId;
    if (!id && input.requestId) { const e = s.idem.get('pms.reservation_create|' + input.requestId); id = e && e.result.reservationId; }
    const r = id && s.reservations.get(id);
    if (!r) throw new ConnectorError('NOT_FOUND', 'reservation not found');
    return this._view(r);
  }
  _view(r) { const { history, ...rest } = r; return clone({ ...rest, historyCount: history.length }); }

  async metrics_daily(ctx, input) {
    this.calls.push({ tool: 'pms.metrics_daily', tenantId: ctx.tenantId });
    this._guard('pms.metrics_daily'); await this.scheduler.yield(); this._tenant(ctx);
    const row = this.metricsSource.find((m) => m.tenantId === ctx.tenantId && m.date === input.date);
    if (!row) return { date: input.date, complete: false, reason: 'NO_SOURCE_DATA' };
    if (row.feedComplete === false) return { date: input.date, complete: false, reason: 'PARTIAL_FEED', roomsAvailable: row.roomsAvailable, roomsSold: row.roomsSold };
    return {
      date: row.date, complete: true, currency: this.t[ctx.tenantId].currency, roomsAvailable: row.roomsAvailable, roomsSold: row.roomsSold,
      occupancyBp: Math.round((row.roomsSold * 10000) / row.roomsAvailable), revenueMinor: row.revenueMinor,
      arrivals: row.arrivals, departures: row.departures, cancellations: row.cancellations,
    };
  }

  // ---- writes ---------------------------------------------------------------------------------
  _validateQuote(s, tenantId, input) {
    const q = s.quotes.get(input.quoteId);
    if (!q) throw new ConnectorError('QUOTE_NOT_FOUND', 'quote not found');
    if (this.clock.now() >= Date.parse(q.expiresAt)) throw new ConnectorError('QUOTE_EXPIRED', 'quote expired; reconfirm with a new quote', { quoteId: q.quoteId });
    if (q.availabilityToken !== input.availabilityToken || q.availabilityToken !== this._token(tenantId, q)) throw new ConnectorError('AVAILABILITY_TOKEN_INVALID', 'availability token mismatch');
    if (q.policyVersion !== this.policyVersion) throw new ConnectorError('POLICY_VERSION_MISMATCH', 'quote issued under another policy version; requote', { quoteVersion: q.policyVersion, currentVersion: this.policyVersion });
    for (const k of ['roomType', 'arrivalDate', 'departureDate']) if (q[k] !== input[k]) throw new ConnectorError('QUOTE_MISMATCH', `request ${k} differs from quote`);
    if (input.expectedTotalMinor !== q.totalMinor) throw new ConnectorError('PRICE_MISMATCH', 'expectedTotalMinor does not equal quoted total', { quoted: q.totalMinor });
    const now = this._price(s, q.roomType, nights(q.arrivalDate, q.departureDate));
    if (now.totalMinor !== q.totalMinor) throw new ConnectorError('PRICE_CHANGED', 'price changed since quote; reconfirm with customer', { quoted: q.totalMinor, current: now.totalMinor });
    return q;
  }

  async reservation_create(ctx, input) {
    const tool = 'pms.reservation_create';
    this.calls.push({ tool, tenantId: ctx.tenantId, requestId: input.requestId });
    this._guard(tool, 'before'); await this.scheduler.yield();
    const s = this._tenant(ctx); const key = tool + '|' + input.requestId; const h = hashPayload(input);
    const commit = () => {
      const prior = s.idem.get(key);
      if (prior) { if (prior.hash !== h) throw new ConnectorError('IDEMPOTENCY_CONFLICT', 'same requestId, different payload'); return { ...clone(prior.result), idempotentReplay: true }; }
      const q = this._validateQuote(s, ctx.tenantId, input);
      if (q.used) throw new ConnectorError('QUOTE_ALREADY_USED', 'quote already converted to a reservation');
      return { q };
    };
    const finish = ({ q }) => {
      s.seq.r += 1; q = s.quotes.get(q.quoteId); q.used = true;
      const rec = {
        reservationId: `RSV-${s.short}-${String(s.seq.r).padStart(4, '0')}`, propertyId: s.propertyId, quoteId: q.quoteId, roomType: q.roomType,
        arrivalDate: q.arrivalDate, departureDate: q.departureDate, adults: input.adults, children: input.children || 0, guestContactRef: input.guestContactRef,
        status: ACTIVE, currency: q.currency, amountMinor: q.amountMinor, taxesMinor: q.taxesMinor, totalMinor: q.totalMinor,
        depositPaidMinor: 0, paymentStatus: 'unpaid', source: input.source || 'inbox', createdAt: this.clock.iso(), requestId: input.requestId,
        providerRef: `sim-pms:${s.seq.r}`, version: 1, history: [],
      };
      s.reservations.set(rec.reservationId, rec);
      s.idem.set(key, { hash: h, result: this._view(rec) });
      return this._view(rec);
    };
    let out;
    if (this.atomic) {
      out = await s.lock.run(async () => {
        const r = commit(); if (r.idempotentReplay) return r;
        if (this._minAvail(s, ctx.tenantId, r.q.roomType, nights(r.q.arrivalDate, r.q.departureDate)) < 1) throw new ConnectorError('SOLD_OUT', 'no availability left');
        await this.scheduler.yield(); // still inside the lock: nobody else can interleave
        return finish(r);
      });
    } else { // NEGATIVE CONTROL: check, yield, then commit (classic race)
      const r = commit(); if (r.idempotentReplay) out = r;
      else {
        if (this._minAvail(s, ctx.tenantId, r.q.roomType, nights(r.q.arrivalDate, r.q.departureDate)) < 1) throw new ConnectorError('SOLD_OUT', 'no availability left');
        await this.scheduler.yield(); await Promise.resolve(); await Promise.resolve();
        out = finish(r);
      }
    }
    if (!out.idempotentReplay && this._fault(tool, 'timeout_after_write')) throw new ConnectorError('TIMEOUT', 'simulated timeout AFTER the reservation was written', { wrote: true });
    return out;
  }

  async change_preview(ctx, input) {
    this.calls.push({ tool: 'pms.change_preview', tenantId: ctx.tenantId });
    this._guard('pms.change_preview'); await this.scheduler.yield();
    const s = this._tenant(ctx); const r = s.reservations.get(input.reservationId);
    if (!r || r.status !== ACTIVE) throw new ConnectorError('NOT_FOUND', 'reservation not found or not active');
    const n = { roomType: input.newRoomType || r.roomType, arrivalDate: input.newArrivalDate || r.arrivalDate, departureDate: input.newDepartureDate || r.departureDate };
    this._checkDates(n.arrivalDate, n.departureDate); this._rt(s, n.roomType);
    const ns = nights(n.arrivalDate, n.departureDate); const price = this._price(s, n.roomType, ns);
    const available = this._minAvail(s, ctx.tenantId, n.roomType, ns, r.reservationId) >= 1;
    s.seq.p += 1;
    const p = { previewId: `CP-${s.short}-${String(s.seq.p).padStart(4, '0')}`, kind: 'change', reservationId: r.reservationId, reservationVersion: r.version, ...n, currency: s.currency,
      currentTotalMinor: r.totalMinor, newTotalMinor: price.totalMinor, priceDeltaMinor: price.totalMinor - r.totalMinor, available,
      requiresReconfirmation: price.totalMinor !== r.totalMinor, expiresAt: new Date(this.clock.now() + 600000).toISOString() };
    s.previews.set(p.previewId, p); return clone(p);
  }

  async change_apply(ctx, input) {
    const tool = 'pms.change_apply';
    this.calls.push({ tool, tenantId: ctx.tenantId, requestId: input.requestId });
    this._guard(tool, 'before'); await this.scheduler.yield();
    const s = this._tenant(ctx); const key = tool + '|' + input.requestId; const h = hashPayload(input);
    const out = await s.lock.run(async () => {
      const prior = s.idem.get(key);
      if (prior) { if (prior.hash !== h) throw new ConnectorError('IDEMPOTENCY_CONFLICT', 'same requestId, different payload'); return { ...clone(prior.result), idempotentReplay: true }; }
      const p = s.previews.get(input.previewId); const r = s.reservations.get(input.reservationId);
      if (!p || p.kind !== 'change' || !r || p.reservationId !== r.reservationId) throw new ConnectorError('PREVIEW_NOT_FOUND', 'change preview not found');
      if (this.clock.now() >= Date.parse(p.expiresAt)) throw new ConnectorError('PREVIEW_EXPIRED', 'change preview expired');
      if (p.reservationVersion !== r.version || r.status !== ACTIVE) throw new ConnectorError('STALE_PREVIEW', 'reservation changed since preview');
      if (input.expectedPriceDeltaMinor !== p.priceDeltaMinor) throw new ConnectorError('PRICE_MISMATCH', 'expectedPriceDeltaMinor differs from preview', { delta: p.priceDeltaMinor });
      if (this._minAvail(s, ctx.tenantId, p.roomType, nights(p.arrivalDate, p.departureDate), r.reservationId) < 1) throw new ConnectorError('SOLD_OUT', 'no availability for the changed stay');
      r.history.push({ at: this.clock.iso(), kind: 'change', from: { roomType: r.roomType, arrivalDate: r.arrivalDate, departureDate: r.departureDate, totalMinor: r.totalMinor } });
      Object.assign(r, { roomType: p.roomType, arrivalDate: p.arrivalDate, departureDate: p.departureDate, totalMinor: p.newTotalMinor, version: r.version + 1 });
      const price = this._price(s, r.roomType, nights(r.arrivalDate, r.departureDate)); r.amountMinor = price.amountMinor; r.taxesMinor = price.taxesMinor;
      const res = this._view(r); s.idem.set(key, { hash: h, result: res }); return res;
    });
    if (!out.idempotentReplay && this._fault(tool, 'timeout_after_write')) throw new ConnectorError('TIMEOUT', 'simulated timeout after write', { wrote: true });
    return out;
  }

  _cancelTerms(s, r) {
    const arrivalAt = Date.parse(r.arrivalDate + 'T' + this.cancellation.checkInTimeUtc + 'Z');
    const hours = (arrivalAt - this.clock.now()) / 3600000;
    const free = hours >= this.cancellation.freeCancellationHours;
    const firstNight = this._rt(s, r.roomType).baseRateMinor;
    const feeMinor = free ? 0 : Math.min(firstNight, r.totalMinor);
    return { feeMinor, refundMinor: Math.max(0, r.depositPaidMinor - feeMinor), hoursUntilArrival: Math.floor(hours) };
  }
  async cancel_preview(ctx, input) {
    this.calls.push({ tool: 'pms.cancel_preview', tenantId: ctx.tenantId });
    this._guard('pms.cancel_preview'); await this.scheduler.yield();
    const s = this._tenant(ctx); const r = s.reservations.get(input.reservationId);
    if (!r || r.status !== ACTIVE) throw new ConnectorError('NOT_FOUND', 'reservation not found or not active');
    const t = this._cancelTerms(s, r); s.seq.p += 1;
    const p = { previewId: `XP-${s.short}-${String(s.seq.p).padStart(4, '0')}`, kind: 'cancel', reservationId: r.reservationId, reservationVersion: r.version, currency: s.currency,
      ...t, policyVersion: this.policyVersion, terms: this.cancellation.terms, expiresAt: new Date(this.clock.now() + 600000).toISOString() };
    s.previews.set(p.previewId, p); return clone(p);
  }
  async cancel_apply(ctx, input) {
    const tool = 'pms.cancel_apply';
    this.calls.push({ tool, tenantId: ctx.tenantId, requestId: input.requestId });
    this._guard(tool, 'before'); await this.scheduler.yield();
    const s = this._tenant(ctx); const key = tool + '|' + input.requestId; const h = hashPayload(input);
    const out = await s.lock.run(async () => {
      const prior = s.idem.get(key);
      if (prior) { if (prior.hash !== h) throw new ConnectorError('IDEMPOTENCY_CONFLICT', 'same requestId, different payload'); return { ...clone(prior.result), idempotentReplay: true }; }
      const p = s.previews.get(input.previewId); const r = s.reservations.get(input.reservationId);
      if (!p || p.kind !== 'cancel' || !r || p.reservationId !== r.reservationId) throw new ConnectorError('PREVIEW_NOT_FOUND', 'cancel preview not found');
      if (this.clock.now() >= Date.parse(p.expiresAt)) throw new ConnectorError('PREVIEW_EXPIRED', 'cancel preview expired');
      if (r.status !== ACTIVE || p.reservationVersion !== r.version) throw new ConnectorError('STALE_PREVIEW', 'reservation changed since preview');
      if (input.expectedFeeMinor !== p.feeMinor || input.expectedRefundMinor !== p.refundMinor) throw new ConnectorError('PRICE_MISMATCH', 'fee/refund differ from preview', { fee: p.feeMinor, refund: p.refundMinor });
      Object.assign(r, { status: 'cancelled', cancelledAt: this.clock.iso(), cancellationFeeMinor: p.feeMinor, refundDueMinor: p.refundMinor, cancelReason: input.reason || null, version: r.version + 1 });
      const res = this._view(r); s.idem.set(key, { hash: h, result: res }); return res; // record is RETAINED, never deleted
    });
    if (!out.idempotentReplay && this._fault(tool, 'timeout_after_write')) throw new ConnectorError('TIMEOUT', 'simulated timeout after write', { wrote: true });
    return out;
  }

  // ---- state snapshot for assertions ----------------------------------------------------------
  snapshot(tenantId) {
    const s = this.t[tenantId];
    return clone({
      reservations: [...s.reservations.values()].map((r) => this._view(r)).sort((a, b) => a.reservationId.localeCompare(b.reservationId)),
      availability: s.inventory.map((x) => ({ roomType: x.roomType, date: x.date, units: x.units, available: x.units - this._held(s, x.roomType, x.date) })),
    });
  }
  activeReservations(tenantId) { return [...this.t[tenantId].reservations.values()].filter((r) => r.status === ACTIVE); }
}
