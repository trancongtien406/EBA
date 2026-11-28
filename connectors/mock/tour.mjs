// MockTour: SIMULATED tour inventory / supplier booking. No network; no real tour operator, GDS or OTA behaviour is claimed.
// Seats, prices and itinerary text come from the supplier feed (fixtures) only. Quotes expire; a booking atomically holds seats;
// idempotent by tenant+requestId. Time source = injected clock only.
import { ConnectorError, Mutex, clone, hashPayload, sha256 } from './common.mjs';

export class MockTour {
  /** atomic=false is a NEGATIVE CONTROL that deliberately oversells seats under concurrency. */
  constructor({ data, clock, scheduler = { yield: async () => {} }, atomic = true }) {
    this.clock = clock; this.scheduler = scheduler; this.atomic = atomic; this.policyVersion = data.policyVersion;
    this.faults = []; this.calls = []; this.t = {};
    for (const [tenantId, td] of Object.entries(data.tenants)) {
      this.t[tenantId] = {
        agencyId: td.agencyId, currency: td.currency, quoteTtlSeconds: td.quoteTtlSeconds, complexGroupThreshold: td.complexGroupThreshold,
        suppliers: clone(td.suppliers), products: clone(td.products), bookings: new Map(), quotes: new Map(), idem: new Map(),
        seq: { q: 0, b: 0 }, lock: new Mutex(), short: tenantId.replace('tenant-', '').toUpperCase(),
      };
    }
  }
  injectFault(tool, mode, times = 1) { this.faults.push({ tool, mode, times }); }
  _fault(tool, mode) { const f = this.faults.find((x) => x.tool === tool && x.mode === mode && x.times > 0); if (!f) return false; f.times -= 1; return true; }
  _tenant(ctx) { const s = this.t[ctx.tenantId]; if (!s) throw new ConnectorError('TENANT_UNKNOWN', 'unknown tenant'); return s; }
  _guard(tool, phase) {
    if (this._fault(tool, 'unavailable')) throw new ConnectorError('PROVIDER_UNAVAILABLE', 'simulated supplier outage');
    if (phase === 'before' && this._fault(tool, 'timeout_before_write')) throw new ConnectorError('TIMEOUT', 'simulated timeout before write', { wrote: false });
  }
  _dep(s, productId, departureId) {
    const p = s.products.find((x) => x.productId === productId); if (!p) throw new ConnectorError('PRODUCT_NOT_FOUND', 'product not found');
    const d = p.departures.find((x) => x.departureId === departureId); if (!d) throw new ConnectorError('DEPARTURE_NOT_FOUND', 'departure not found');
    return { p, d };
  }
  _held(s, d) { let n = d.heldSeats || 0; for (const b of s.bookings.values()) if (b.departureId === d.departureId && b.status === 'confirmed') n += b.adults + b.children; return n; }
  remainingSeats(tenantId, departureId) { const s = this.t[tenantId]; for (const p of s.products) { const d = p.departures.find((x) => x.departureId === departureId); if (d) return d.capacity - this._held(s, d); } return null; }
  _price(d, adults, children) { return d.adultPriceMinor * adults + d.childPriceMinor * children; }
  _token(tenantId, q) { return 'tvt_' + sha256(hashPayload({ tenantId, id: q.quoteId, d: q.departureId, a: q.adults, c: q.children, t: q.totalMinor, pv: q.policyVersion })).slice(0, 24); }
  /** test hook: supplier changes a price between quote and booking. */
  setAdultPrice(tenantId, departureId, adultPriceMinor) { for (const p of this.t[tenantId].products) for (const d of p.departures) if (d.departureId === departureId) d.adultPriceMinor = adultPriceMinor; }

  // ---- reads ----------------------------------------------------------------------------------
  async inventory_search(ctx, input) {
    this.calls.push({ tool: 'tour.inventory_search', tenantId: ctx.tenantId });
    this._guard('tour.inventory_search'); await this.scheduler.yield();
    const s = this._tenant(ctx); const pax = (input.adults || 1) + (input.children || 0); const options = [];
    for (const p of s.products) {
      if (input.destination && p.destination !== input.destination) continue;
      for (const d of p.departures) {
        if (input.fromDate && d.date < input.fromDate) continue; if (input.toDate && d.date > input.toDate) continue;
        const remainingSeats = Math.max(0, d.capacity - this._held(s, d));
        options.push({ productId: p.productId, name: p.name, destination: p.destination, departureId: d.departureId, date: d.date, supplierId: p.supplierId, remainingSeats, fitsParty: remainingSeats >= pax,
          adultPriceMinor: d.adultPriceMinor, childPriceMinor: d.childPriceMinor, sourceRef: p.sourceRef, itinerary: clone(p.itinerary) });
      }
    }
    return { agencyId: s.agencyId, currency: s.currency, asOf: this.clock.iso(), options };
  }

  async quote_get(ctx, input) {
    this.calls.push({ tool: 'tour.quote_get', tenantId: ctx.tenantId });
    this._guard('tour.quote_get'); await this.scheduler.yield();
    const s = this._tenant(ctx); const { p, d } = this._dep(s, input.productId, input.departureId);
    const adults = input.adults; const children = input.children || 0;
    if (adults + children > s.complexGroupThreshold) throw new ConnectorError('COMPLEX_GROUP_REQUIRES_HUMAN', 'party size exceeds the automatic quote limit; hand off to a human planner', { threshold: s.complexGroupThreshold });
    if (this.clock.iso().slice(0, 10) >= d.date) throw new ConnectorError('DEPARTURE_CLOSED', 'departure date has passed');
    if (d.capacity - this._held(s, d) < adults + children) throw new ConnectorError('SOLD_OUT', 'not enough seats on this departure');
    s.seq.q += 1;
    const q = { quoteId: `TQ-${s.short}-${String(s.seq.q).padStart(4, '0')}`, productId: p.productId, departureId: d.departureId, supplierId: p.supplierId, date: d.date, adults, children, currency: s.currency,
      totalMinor: this._price(d, adults, children), sourceRef: p.sourceRef, quotedAt: this.clock.iso(), expiresAt: new Date(this.clock.now() + s.quoteTtlSeconds * 1000).toISOString(), policyVersion: this.policyVersion,
      terms: 'Điều khoản hủy/đổi theo nhà cung cấp, hiển thị khi đặt (mô phỏng).' };
    q.availabilityToken = this._token(ctx.tenantId, q); s.quotes.set(q.quoteId, { ...q, used: false }); return clone(q);
  }

  _view(b) { return clone(b); }
  async booking_get(ctx, input) {
    this.calls.push({ tool: 'tour.booking_get', tenantId: ctx.tenantId });
    this._guard('tour.booking_get'); await this.scheduler.yield();
    const s = this._tenant(ctx); let id = input.bookingId;
    if (!id && input.requestId) { const e = s.idem.get('tour.booking_create|' + input.requestId); id = e && e.result.bookingId; }
    const b = id && s.bookings.get(id); if (!b) throw new ConnectorError('NOT_FOUND', 'booking not found');
    return this._view(b);
  }

  // ---- writes ---------------------------------------------------------------------------------
  _validate(s, tenantId, input) {
    const q = s.quotes.get(input.quoteId); if (!q) throw new ConnectorError('QUOTE_NOT_FOUND', 'quote not found');
    if (this.clock.now() >= Date.parse(q.expiresAt)) throw new ConnectorError('QUOTE_EXPIRED', 'quote expired; reconfirm with a new quote', { quoteId: q.quoteId });
    if (q.availabilityToken !== input.availabilityToken || q.availabilityToken !== this._token(tenantId, q)) throw new ConnectorError('AVAILABILITY_TOKEN_INVALID', 'availability token mismatch');
    if (q.policyVersion !== this.policyVersion) throw new ConnectorError('POLICY_VERSION_MISMATCH', 'quote issued under another policy version; requote');
    if (input.expectedTotalMinor !== q.totalMinor) throw new ConnectorError('PRICE_MISMATCH', 'expectedTotalMinor does not equal quoted total', { quoted: q.totalMinor });
    const { d } = this._dep(s, q.productId, q.departureId);
    const now = this._price(d, q.adults, q.children);
    if (now !== q.totalMinor) throw new ConnectorError('PRICE_CHANGED', 'supplier price changed since quote; reconfirm with customer', { quoted: q.totalMinor, current: now });
    return { q, d };
  }

  async booking_create(ctx, input) {
    const tool = 'tour.booking_create';
    this.calls.push({ tool, tenantId: ctx.tenantId, requestId: input.requestId });
    this._guard(tool, 'before'); await this.scheduler.yield();
    const s = this._tenant(ctx); const key = tool + '|' + input.requestId; const h = hashPayload(input);
    const commit = () => {
      const prior = s.idem.get(key);
      if (prior) { if (prior.hash !== h) throw new ConnectorError('IDEMPOTENCY_CONFLICT', 'same requestId, different payload'); return { replay: { ...clone(prior.result), idempotentReplay: true } }; }
      const v = this._validate(s, ctx.tenantId, input);
      if (v.q.used) throw new ConnectorError('QUOTE_ALREADY_USED', 'quote already converted to a booking');
      return v;
    };
    const finish = ({ q, d }) => {
      s.seq.b += 1; s.quotes.get(q.quoteId).used = true;
      const b = { bookingId: `TB-${s.short}-${String(s.seq.b).padStart(4, '0')}`, quoteId: q.quoteId, productId: q.productId, departureId: q.departureId, supplierId: q.supplierId, date: q.date, adults: q.adults, children: q.children,
        customerRef: input.customerRef, status: 'confirmed', currency: q.currency, totalMinor: q.totalMinor, paymentStatus: 'unpaid', supplierRef: `sim-sup:${q.supplierId}:${s.seq.b}`, requestId: input.requestId, createdAt: this.clock.iso(), simulated: true };
      s.bookings.set(b.bookingId, b); const out = this._view(b); s.idem.set(key, { hash: h, result: out }); return out;
    };
    const seatsFor = (v) => v.d.capacity - this._held(s, v.d) >= v.q.adults + v.q.children;
    let out;
    if (this.atomic) {
      out = await s.lock.run(async () => { const v = commit(); if (v.replay) return v.replay; if (!seatsFor(v)) throw new ConnectorError('SOLD_OUT', 'seats no longer available'); await this.scheduler.yield(); return finish(v); });
    } else { // NEGATIVE CONTROL: check, yield, commit (classic oversell)
      const v = commit();
      if (v.replay) out = v.replay;
      else { if (!seatsFor(v)) throw new ConnectorError('SOLD_OUT', 'seats no longer available'); await this.scheduler.yield(); await Promise.resolve(); await Promise.resolve(); out = finish(v); }
    }
    if (!out.idempotentReplay && this._fault(tool, 'timeout_after_write')) throw new ConnectorError('TIMEOUT', 'simulated timeout AFTER the booking was written', { wrote: true });
    return out;
  }

  bookingsFor(tenantId) { return clone([...this.t[tenantId].bookings.values()]); }
}
