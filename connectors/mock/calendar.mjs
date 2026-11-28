// MockCalendar: SIMULATED appointment calendar for spa/salon/nail. No network, no real calendar/booking system behaviour is claimed.
// Rules enforced by the provider side (never by an LLM): staff + room cannot overlap (duration + buffer), staff skill, room kind,
// working hours, minimum lead time, cancellation window, idempotency by tenant+requestId. Time source = injected clock only.
import { ConnectorError, Mutex, clone, hashPayload } from './common.mjs';

const ACTIVE = 'confirmed';
const START_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00[+-]\d{2}:\d{2}$/;
const hm = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };

export class MockCalendar {
  /** atomic=false is a NEGATIVE CONTROL that deliberately double-books under concurrency. */
  constructor({ data, clock, scheduler = { yield: async () => {} }, atomic = true }) {
    this.clock = clock; this.scheduler = scheduler; this.atomic = atomic; this.policyVersion = data.policyVersion;
    this.faults = []; this.calls = []; this.t = {};
    for (const [tenantId, td] of Object.entries(data.tenants)) {
      this.t[tenantId] = {
        ...clone({ salonId: td.salonId, currency: td.currency, tzOffset: td.tzOffset, slotStepMinutes: td.slotStepMinutes, minLeadMinutes: td.minLeadMinutes, cancellationWindowHours: td.cancellationWindowHours }),
        services: clone(td.services), staff: clone(td.staff), rooms: clone(td.rooms),
        appointments: new Map(td.appointments.map((a) => [a.appointmentId, this._materialize(td, a)])),
        idem: new Map(), seq: { a: td.appointments.length }, lock: new Mutex(), short: tenantId.replace('tenant-', '').toUpperCase(),
      };
    }
  }
  _materialize(td, a) {
    const svc = td.services.find((s) => s.code === a.serviceCode);
    const startMs = Date.parse(a.start);
    return { ...clone(a), currency: td.currency, priceMinor: svc.priceMinor, startMs, endMs: startMs + svc.durationMinutes * 60000, blockedUntilMs: startMs + (svc.durationMinutes + svc.bufferMinutes) * 60000, version: 1 };
  }
  injectFault(tool, mode, times = 1) { this.faults.push({ tool, mode, times }); }
  _fault(tool, mode) { const f = this.faults.find((x) => x.tool === tool && x.mode === mode && x.times > 0); if (!f) return false; f.times -= 1; return true; }
  _tenant(ctx) { const s = this.t[ctx.tenantId]; if (!s) throw new ConnectorError('TENANT_UNKNOWN', 'unknown tenant'); return s; }
  _svc(s, code) { const x = s.services.find((v) => v.code === code); if (!x) throw new ConnectorError('SERVICE_UNKNOWN', `service ${code}`); return x; }
  _guard(tool, phase) {
    if (this._fault(tool, 'unavailable')) throw new ConnectorError('PROVIDER_UNAVAILABLE', 'simulated calendar outage');
    if (phase === 'before' && this._fault(tool, 'timeout_before_write')) throw new ConnectorError('TIMEOUT', 'simulated timeout before write', { wrote: false });
  }
  _conflict(s, { staffId, roomId, startMs, blockedUntilMs }, exceptId) {
    for (const a of s.appointments.values()) {
      if (a.status !== ACTIVE || a.appointmentId === exceptId) continue;
      if (!(startMs < a.blockedUntilMs && a.startMs < blockedUntilMs)) continue; // intervals [start, end+buffer) overlap
      if (a.staffId === staffId) return 'staff';
      if (a.roomId === roomId) return 'room';
    }
    return null;
  }
  _check(s, svc, input) {
    if (!START_RE.test(input.start) || Number.isNaN(Date.parse(input.start))) throw new ConnectorError('INVALID_START', 'start must be YYYY-MM-DDTHH:MM:00+07:00');
    if (!input.start.endsWith(s.tzOffset)) throw new ConnectorError('INVALID_START', `start must use the salon offset ${s.tzOffset}`);
    const staff = s.staff.find((x) => x.staffId === input.staffId); if (!staff) throw new ConnectorError('STAFF_UNKNOWN', 'staff not found');
    const room = s.rooms.find((x) => x.roomId === input.roomId); if (!room) throw new ConnectorError('ROOM_UNKNOWN', 'room not found');
    if (!staff.skills.includes(svc.skill)) throw new ConnectorError('STAFF_NOT_QUALIFIED', 'staff cannot perform this service');
    if (room.kind !== svc.roomKind) throw new ConnectorError('ROOM_KIND_MISMATCH', 'room is not suitable for this service');
    const startMs = Date.parse(input.start); const endMs = startMs + svc.durationMinutes * 60000;
    const startMin = hm(input.start.slice(11, 16)); const endMin = startMin + svc.durationMinutes;
    if (startMin < hm(staff.workStart) || endMin > hm(staff.workEnd)) throw new ConnectorError('OUTSIDE_WORKING_HOURS', 'slot is outside the staff working hours');
    if (startMs < this.clock.now() + s.minLeadMinutes * 60000) throw new ConnectorError('TOO_SOON', 'slot is in the past or inside the minimum lead time');
    return { startMs, endMs, blockedUntilMs: endMs + svc.bufferMinutes * 60000 };
  }

  // ---- reads ----------------------------------------------------------------------------------
  async slot_search(ctx, input) {
    this.calls.push({ tool: 'calendar.slot_search', tenantId: ctx.tenantId });
    this._guard('calendar.slot_search'); await this.scheduler.yield();
    const s = this._tenant(ctx); const svc = this._svc(s, input.serviceCode);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new ConnectorError('INVALID_DATES', 'date must be YYYY-MM-DD');
    const slots = [];
    for (const st of s.staff.filter((x) => x.skills.includes(svc.skill) && (!input.staffId || x.staffId === input.staffId))) {
      for (let m = hm(st.workStart); m + svc.durationMinutes <= hm(st.workEnd); m += s.slotStepMinutes) {
        const start = `${input.date}T${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}:00${s.tzOffset}`;
        const startMs = Date.parse(start); if (startMs < this.clock.now() + s.minLeadMinutes * 60000) continue;
        const blockedUntilMs = startMs + (svc.durationMinutes + svc.bufferMinutes) * 60000;
        const room = s.rooms.find((r) => r.kind === svc.roomKind && !this._conflict(s, { staffId: st.staffId, roomId: r.roomId, startMs, blockedUntilMs }));
        if (room && !this._conflict(s, { staffId: st.staffId, roomId: room.roomId, startMs, blockedUntilMs })) slots.push({ start, end: new Date(startMs + svc.durationMinutes * 60000).toISOString(), staffId: st.staffId, roomId: room.roomId });
      }
    }
    slots.sort((a, b) => a.start.localeCompare(b.start) || a.staffId.localeCompare(b.staffId));
    return { salonId: s.salonId, currency: s.currency, service: { code: svc.code, name: svc.name, durationMinutes: svc.durationMinutes, bufferMinutes: svc.bufferMinutes, priceMinor: svc.priceMinor }, date: input.date, cancellationWindowHours: s.cancellationWindowHours, asOf: this.clock.iso(), slots };
  }

  _view(a) { const { startMs, endMs, blockedUntilMs, ...rest } = a; return clone({ ...rest, end: new Date(endMs).toISOString(), blockedUntil: new Date(blockedUntilMs).toISOString() }); }
  async appointment_list(ctx, input) {
    this.calls.push({ tool: 'calendar.appointment_list', tenantId: ctx.tenantId });
    this._guard('calendar.appointment_list'); await this.scheduler.yield();
    const s = this._tenant(ctx);
    const from = Date.parse(input.fromDate + 'T00:00:00' + s.tzOffset); const to = Date.parse(input.toDate + 'T00:00:00' + s.tzOffset) + 86400000;
    const rows = [...s.appointments.values()].filter((a) => a.startMs >= from && a.startMs < to && (!input.status || a.status === input.status) && (!input.customerRef || a.customerRef === input.customerRef));
    rows.sort((a, b) => a.startMs - b.startMs || a.appointmentId.localeCompare(b.appointmentId));
    return { salonId: s.salonId, asOf: this.clock.iso(), appointments: rows.map((a) => this._view(a)) };
  }

  // ---- writes ---------------------------------------------------------------------------------
  async appointment_create(ctx, input) {
    const tool = 'calendar.appointment_create';
    this.calls.push({ tool, tenantId: ctx.tenantId, requestId: input.requestId });
    this._guard(tool, 'before'); await this.scheduler.yield();
    const s = this._tenant(ctx); const key = tool + '|' + input.requestId; const h = hashPayload(input);
    const prepare = () => {
      const prior = s.idem.get(key);
      if (prior) { if (prior.hash !== h) throw new ConnectorError('IDEMPOTENCY_CONFLICT', 'same requestId, different payload'); return { replay: { ...clone(prior.result), idempotentReplay: true } }; }
      const svc = this._svc(s, input.serviceCode);
      if (input.expectedPriceMinor !== svc.priceMinor) throw new ConnectorError('PRICE_MISMATCH', 'expectedPriceMinor does not equal the service price from the calendar', { current: svc.priceMinor });
      return { svc, times: this._check(s, svc, input) };
    };
    const finish = ({ svc, times }) => {
      if (this._conflict(s, { staffId: input.staffId, roomId: input.roomId, ...times })) throw new ConnectorError('SLOT_UNAVAILABLE', 'staff or room already booked for this time (including buffer)', { with: this._conflict(s, { staffId: input.staffId, roomId: input.roomId, ...times }) });
      s.seq.a += 1;
      const rec = { appointmentId: `APT-${s.short}-${String(s.seq.a).padStart(4, '0')}`, serviceCode: svc.code, staffId: input.staffId, roomId: input.roomId, start: input.start, customerRef: input.customerRef,
        status: ACTIVE, currency: s.currency, priceMinor: svc.priceMinor, ...times, source: input.source || 'inbox', requestId: input.requestId, createdAt: this.clock.iso(),
        cancellationDeadline: new Date(times.startMs - s.cancellationWindowHours * 3600000).toISOString(), providerRef: `sim-cal:${s.seq.a}`, version: 1 };
      s.appointments.set(rec.appointmentId, rec); const out = this._view(rec); s.idem.set(key, { hash: h, result: out }); return out;
    };
    let out;
    if (this.atomic) {
      out = await s.lock.run(async () => { const p = prepare(); if (p.replay) return p.replay; await this.scheduler.yield(); return finish(p); });
    } else { // NEGATIVE CONTROL: validate, yield, then commit without re-checking conflicts
      const p = prepare(); if (p.replay) out = p.replay;
      else {
        if (this._conflict(s, { staffId: input.staffId, roomId: input.roomId, ...p.times })) throw new ConnectorError('SLOT_UNAVAILABLE', 'staff or room already booked');
        await this.scheduler.yield(); await Promise.resolve(); await Promise.resolve();
        s.seq.a += 1; const rec = { appointmentId: `APT-${s.short}-${String(s.seq.a).padStart(4, '0')}`, serviceCode: p.svc.code, staffId: input.staffId, roomId: input.roomId, start: input.start, customerRef: input.customerRef, status: ACTIVE, currency: s.currency, priceMinor: p.svc.priceMinor, ...p.times, requestId: input.requestId, createdAt: this.clock.iso(), version: 1 };
        s.appointments.set(rec.appointmentId, rec); out = this._view(rec); s.idem.set(key, { hash: h, result: out });
      }
    }
    if (!out.idempotentReplay && this._fault(tool, 'timeout_after_write')) throw new ConnectorError('TIMEOUT', 'simulated timeout AFTER the appointment was written', { wrote: true });
    return out;
  }

  async appointment_cancel(ctx, input) {
    const tool = 'calendar.appointment_cancel';
    this.calls.push({ tool, tenantId: ctx.tenantId, requestId: input.requestId });
    this._guard(tool, 'before'); await this.scheduler.yield();
    const s = this._tenant(ctx); const key = tool + '|' + input.requestId; const h = hashPayload(input);
    return s.lock.run(async () => {
      const prior = s.idem.get(key);
      if (prior) { if (prior.hash !== h) throw new ConnectorError('IDEMPOTENCY_CONFLICT', 'same requestId, different payload'); return { ...clone(prior.result), idempotentReplay: true }; }
      const a = s.appointments.get(input.appointmentId);
      if (!a) throw new ConnectorError('NOT_FOUND', 'appointment not found');
      if (a.status !== ACTIVE) throw new ConnectorError('NOT_ACTIVE', 'appointment is not active');
      const late = this.clock.now() >= a.startMs - s.cancellationWindowHours * 3600000;
      if (this.clock.now() >= a.startMs) throw new ConnectorError('ALREADY_STARTED', 'appointment time has passed');
      if (late && input.acknowledgeLateCancel !== true) throw new ConnectorError('LATE_CANCEL_ACK_REQUIRED', 'inside the cancellation window: staff must acknowledge a late cancellation; any fee is decided by a human', { deadline: new Date(a.startMs - s.cancellationWindowHours * 3600000).toISOString() });
      a.status = 'cancelled'; a.cancelledAt = this.clock.iso(); a.lateCancel = late; a.version += 1;
      const out = { appointmentId: a.appointmentId, status: 'cancelled', lateCancel: late, feeHandling: late ? 'human_review' : 'none', cancelledAt: a.cancelledAt };
      s.idem.set(key, { hash: h, result: out });
      if (this._fault(tool, 'timeout_after_write')) throw new ConnectorError('TIMEOUT', 'simulated timeout AFTER the cancellation was written', { wrote: true });
      return clone(out);
    });
  }

  // ---- test hooks (not tools) ---------------------------------------------------------------
  appointmentsFor(tenantId, status = ACTIVE) { return clone([...this.t[tenantId].appointments.values()].filter((a) => !status || a.status === status).map((a) => this._view(a))); }
  getAppointment(tenantId, id) { const a = this.t[tenantId].appointments.get(id); return a ? this._view(a) : null; }
}
