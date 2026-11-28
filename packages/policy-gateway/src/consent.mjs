// Consent / opt-out registry (default consent provider). Opt-out outranks everything; only the guest can opt back in.
export class ConsentRegistry {
  #col;
  constructor({ clock, collection }) { this.clock = clock; this.#col = collection; }
  #k(t, g, purpose = '*') { return `${t}|${g}|${purpose}`; }
  /** @returns {'opted_out'|'granted'|'none'} */
  status(tenantId, guestRef, purpose = '*') {
    if (!tenantId || !guestRef) return 'none';
    if (this.#col.get(this.#k(tenantId, guestRef, '*'))?.state === 'opted_out') return 'opted_out';
    if (purpose !== '*' && this.#col.get(this.#k(tenantId, guestRef, purpose))?.state === 'opted_out') return 'opted_out';
    const g = this.#col.get(this.#k(tenantId, guestRef, purpose)) ?? this.#col.get(this.#k(tenantId, guestRef, '*'));
    return g?.state === 'granted' ? 'granted' : 'none';
  }
  recordOptOut(tenantId, guestRef, purpose = '*') { this.#col.put(this.#k(tenantId, guestRef, purpose), { state: 'opted_out', at: this.clock.iso() }); }
  /** Only `by: 'guest'` can grant consent; a prior opt-out (any purpose) is never overridden by agents or campaigns. */
  recordConsent(tenantId, guestRef, { purpose = '*', by } = {}) {
    if (by !== 'guest') throw new Error('consent can only be recorded as given by the guest');
    this.#col.put(this.#k(tenantId, guestRef, purpose), { state: 'granted', at: this.clock.iso() });
  }
}
