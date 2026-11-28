// TxStore: tiny transactional key/value tables over ONE append-only JSONL collection.
// A transaction is exactly one JSONL line ({tx, ops:[...]}), so a multi-row change is atomic: a torn (unterminated) last line is
// dropped by the gateway FileStore on open, which means either all ops of a transaction exist after a crash or none do.
// This is how the "transactional outbox" is emulated without a database: inbox row + outbox row + payload commit together.
import { clone } from './util.mjs';

export class TxStore {
  /** @param {{append(rec):void, all():object[]}} collection  FileStore/MemoryStore collection */
  constructor(collection) {
    this.col = collection; this.tables = new Map(); this.n = 0; this.hooks = {};
    for (const rec of collection.all()) this.#apply(rec);
  }
  #table(t) { let m = this.tables.get(t); if (!m) { m = new Map(); this.tables.set(t, m); } return m; }
  #apply(rec) {
    for (const op of rec.ops) { const t = this.#table(op.t); if (op.op === 'put') t.set(op.k, op.v); else t.delete(op.k); }
    this.n = Math.max(this.n, rec.tx);
  }
  get(t, k) { const m = this.tables.get(t); return m && m.has(k) ? clone(m.get(k)) : undefined; }
  has(t, k) { return !!this.tables.get(t)?.has(k); }
  entries(t) { return [...(this.tables.get(t) || new Map()).entries()].map(([k, v]) => [k, clone(v)]); }
  values(t) { return this.entries(t).map(([, v]) => v); }
  /** Synchronous (hence atomic in a single-threaded process): reads inside `fn` see committed state; ops apply on return. */
  tx(fn) {
    const ops = [];
    const api = {
      get: (t, k) => this.get(t, k), has: (t, k) => this.has(t, k),
      put: (t, k, v) => ops.push({ t, k, op: 'put', v: clone(v) }), del: (t, k) => ops.push({ t, k, op: 'del' }),
    };
    const ret = fn(api);
    if (!ops.length) return ret;
    const rec = { tx: this.n + 1, ops };
    if (this.hooks.beforeCommit) this.hooks.beforeCommit(rec);
    this.col.append(rec); this.#apply(rec);
    if (this.hooks.afterCommit) this.hooks.afterCommit(rec);
    return ret;
  }
}
