// Local idempotency ledger: emulates idempotency where the provider has none (or to guard quote/preview reuse).
// key = tenantId|toolId|requestId ; same key + different payload => IDEMPOTENCY_CONFLICT.
import crypto from 'node:crypto';
import { ProviderError } from './errors.mjs';

export function canonicalJson(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
  if (Array.isArray(v)) return '[' + v.map(canonicalJson).join(',') + ']';
  return '{' + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + canonicalJson(v[k])).join(',') + '}';
}
export const hashPayload = (v) => crypto.createHash('sha256').update(canonicalJson(v)).digest('hex');

export class IdempotencyLedger {
  constructor() { this.m = new Map(); }
  /**
   * fn({reconcile, previous}) runs at most once to success. After UNKNOWN_OUTCOME the entry is "unknown":
   * the next call re-enters fn with reconcile=true so the adapter can inspect provider state before writing again.
   */
  async run(key, payload, fn) {
    const hash = hashPayload(payload);
    let e = this.m.get(key);
    if (e) {
      if (e.hash !== hash) throw new ProviderError('VALIDATION', 'IDEMPOTENCY_CONFLICT', 'same requestId used with a different payload');
      if (e.state === 'done') return { value: structuredClone(e.value), replayed: true };
      if (e.state === 'pending') { const v = await e.promise; return { value: structuredClone(v), replayed: true }; }
    }
    const reconcile = e?.state === 'unknown';
    e = { hash, state: 'pending', value: undefined, attempts: (e?.attempts || 0) + 1 };
    this.m.set(key, e);
    e.promise = (async () => fn({ reconcile }))();
    try { e.value = await e.promise; e.state = 'done'; return { value: structuredClone(e.value), replayed: false }; }
    catch (err) {
      if (err?.errorClass === 'UNKNOWN_OUTCOME') e.state = 'unknown'; else this.m.delete(key);
      throw err;
    }
  }
  get(key) { return this.m.get(key); }
  get size() { return this.m.size; }
}
