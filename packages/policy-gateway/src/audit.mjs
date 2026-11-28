// Append-only, hash-chained audit log over a store collection. Entries are redacted before hashing and frozen in memory.
import { canonicalJson, sha256, clone, deepFreeze, GatewayError } from './util.mjs';
import { redact } from './redact.mjs';

export class AuditTamperError extends GatewayError { constructor(msg, details) { super('AUDIT_TAMPERED', msg, details); this.name = 'AuditTamperError'; } }

export class AuditLog {
  #entries = []; #col;
  /** @param {{clock:{iso():string}, collection?:object, strict?:boolean}} o */
  constructor({ clock, collection = null, strict = true }) {
    this.clock = clock; this.#col = collection;
    if (collection) for (const e of collection.all()) this.#entries.push(deepFreeze(e));
    if (strict && !this.verifyChain()) throw new AuditTamperError('audit chain verification failed on open', { firstBad: this.firstInvalid() });
  }
  append(e) {
    const last = this.#entries[this.#entries.length - 1];
    const n = this.#entries.length + 1;
    const entry = { seq: n, id: `aud-${String(n).padStart(5, '0')}`, ts: this.clock.iso(), ...redact(e), prevHash: last ? last.hash : 'GENESIS' };
    entry.hash = sha256(canonicalJson(entry));
    if (this.#col) this.#col.append(entry); // persist first: an entry that is not durable is not acknowledged
    this.#entries.push(deepFreeze(entry));
    return entry.seq;
  }
  entries() { return clone(this.#entries); }
  forTenant(t) { return this.entries().filter((e) => e.tenantId === t); }
  get length() { return this.#entries.length; }
  /** {seq, hash} of the newest entry: anchor it externally to detect tail truncation. */
  head() { const l = this.#entries[this.#entries.length - 1]; return l ? { seq: l.seq, hash: l.hash } : { seq: 0, hash: 'GENESIS' }; }
  firstInvalid() {
    let prev = 'GENESIS'; let i = 0;
    for (const e of this.#entries) { i++; const { hash, ...rest } = e; if (e.seq !== i || e.prevHash !== prev || sha256(canonicalJson(rest)) !== hash) return i; prev = hash; }
    return 0;
  }
  verifyChain({ expectedHead = null } = {}) {
    if (this.firstInvalid() !== 0) return false;
    if (expectedHead) { const h = this.head(); const at = this.#entries[expectedHead.seq - 1]; if (h.seq < expectedHead.seq || (expectedHead.seq > 0 && (!at || at.hash !== expectedHead.hash))) return false; }
    return true;
  }
  serialize() { return JSON.stringify(this.#entries); }
}
