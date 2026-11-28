// MockCrm: SIMULATED CRM with idempotent upsert and consent (opt-out) state.
import { ConnectorError, clone } from './common.mjs';

export class MockCrm {
  constructor({ clock, scheduler = { yield: async () => {} }, guests = [] }) {
    this.clock = clock; this.scheduler = scheduler; this.contacts = new Map(); this.leads = new Map(); this.idem = new Map(); this.seq = { c: 0, l: 0 }; this.calls = [];
    for (const g of guests) this._seed(g);
  }
  _seed(g) {
    this.seq.c += 1;
    const id = `CT-${String(this.seq.c).padStart(4, '0')}`;
    this.contacts.set(id, { contactId: id, tenantId: g.tenantId, externalRef: g.guestRef, displayName: g.displayName, phone: g.phone, email: g.email, language: g.language, consent: { marketing: g.consent.marketing }, tags: g.tags || [], version: 1 });
  }
  _byRef(tenantId, ref) { return [...this.contacts.values()].find((c) => c.tenantId === tenantId && c.externalRef === ref); }
  async contact_upsert(ctx, input) {
    this.calls.push({ tool: 'crm.contact_upsert', tenantId: ctx.tenantId, requestId: input.requestId }); await this.scheduler.yield();
    const key = `${ctx.tenantId}+${input.requestId}`;
    if (this.idem.has(key)) return { ...clone(this.idem.get(key)), idempotentReplay: true };
    let c = this._byRef(ctx.tenantId, input.externalRef); let created = false;
    if (!c) { this.seq.c += 1; created = true; c = { contactId: `CT-${String(this.seq.c).padStart(4, '0')}`, tenantId: ctx.tenantId, externalRef: input.externalRef, consent: { marketing: null }, tags: [], version: 0 }; this.contacts.set(c.contactId, c); }
    for (const k of ['displayName', 'phone', 'email', 'language']) if (input[k] !== undefined) c[k] = input[k];
    if (input.consent && typeof input.consent.marketing === 'boolean') c.consent.marketing = input.consent.marketing;
    if (input.tags) c.tags = [...new Set([...c.tags, ...input.tags])].sort();
    if (input.note !== undefined) c.note = input.note;
    c.version += 1; c.updatedAt = this.clock.iso();
    const res = { contactId: c.contactId, created, version: c.version }; this.idem.set(key, res); return clone(res);
  }
  async lead_create(ctx, input) {
    this.calls.push({ tool: 'crm.lead_create', tenantId: ctx.tenantId, requestId: input.requestId }); await this.scheduler.yield();
    const key = `${ctx.tenantId}+lead+${input.requestId}`;
    if (this.idem.has(key)) return { ...clone(this.idem.get(key)), idempotentReplay: true };
    const c = this.contacts.get(input.contactId);
    if (!c || c.tenantId !== ctx.tenantId) throw new ConnectorError('NOT_FOUND', 'contact not found');
    this.seq.l += 1; const l = { leadId: `LD-${String(this.seq.l).padStart(4, '0')}`, tenantId: ctx.tenantId, contactId: c.contactId, source: input.source, interest: input.interest, stage: 'new', createdAt: this.clock.iso() };
    this.leads.set(l.leadId, l); const res = { leadId: l.leadId, stage: l.stage }; this.idem.set(key, res); return clone(res);
  }
  async lead_update_stage(ctx, input) {
    this.calls.push({ tool: 'crm.lead_update_stage', tenantId: ctx.tenantId, requestId: input.requestId }); await this.scheduler.yield();
    const l = this.leads.get(input.leadId);
    if (!l || l.tenantId !== ctx.tenantId) throw new ConnectorError('NOT_FOUND', 'lead not found');
    l.stage = input.stage; l.updatedAt = this.clock.iso(); return { leadId: l.leadId, stage: l.stage };
  }
  /** Consent lookup used by the opt-out hook and the gateway. true = blocked. */
  isOptedOut(tenantId, guestRef, purpose) {
    if (purpose === 'transactional' || purpose === 'service') return false;
    const c = this._byRef(tenantId, guestRef);
    return !c || c.consent.marketing !== true; // default-deny: opted out OR no recorded consent
  }
  /** 'granted' | 'opted_out' | 'unknown' (no contact or no consent record). */
  consentStatus(tenantId, guestRef) {
    const c = this._byRef(tenantId, guestRef);
    if (!c || c.consent.marketing === null || c.consent.marketing === undefined) return 'unknown';
    return c.consent.marketing ? 'granted' : 'opted_out';
  }
  hasContact(tenantId, ref) { return !!this._byRef(tenantId, ref); }
  contactsFor(tenantId) { return clone([...this.contacts.values()].filter((c) => c.tenantId === tenantId)); }
  leadsFor(tenantId) { return clone([...this.leads.values()].filter((l) => l.tenantId === tenantId)); }
  getByRef(tenantId, ref) { return clone(this._byRef(tenantId, ref)); }
}
