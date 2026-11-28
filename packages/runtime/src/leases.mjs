// Lease + fencing token manager (M05: "Worker claim với lease/fencing").
// claim() hands out a lease with a strictly increasing fence per key. Every write made on behalf of the lease must call assert():
// once another holder claimed the key (after expiry) the old holder's fence is stale and its writes are rejected (FencedError),
// so a paused/zombie worker cannot overwrite what its successor did.
export class FencedError extends Error {
  constructor(key, fence, current) { super(`stale fence for ${key}: held ${fence}, current ${current}`); this.name = 'FencedError'; this.key = key; this.fence = fence; }
}

export class LeaseManager {
  constructor({ tx, clock, table = 'leases' }) { this.tx = tx; this.clock = clock; this.table = table; }
  /** @returns {{key,holder,fence,expiresAt}|null} null when another holder still owns an unexpired lease */
  claim(key, holder, ttlMs) {
    return this.tx.tx((t) => {
      const cur = t.get(this.table, key); const now = this.clock.now();
      if (cur && cur.holder !== holder && now < cur.expiresAt) return null;
      const fence = cur ? (cur.holder === holder && now < cur.expiresAt ? cur.fence : cur.fence + 1) : 1;
      const lease = { key, holder, fence, expiresAt: now + ttlMs };
      t.put(this.table, key, lease); return lease;
    });
  }
  current(key) { return this.tx.get(this.table, key); }
  isHeld(key) { const c = this.current(key); return !!c && this.clock.now() < c.expiresAt; }
  /** Throws FencedError unless `lease` is still the newest claim for its key. */
  assert(lease) {
    const c = this.current(lease.key);
    if (!c || c.fence !== lease.fence || c.holder !== lease.holder) throw new FencedError(lease.key, lease.fence, c ? c.fence : 0);
  }
  renew(lease, ttlMs) {
    return this.tx.tx((t) => {
      const c = t.get(this.table, lease.key);
      if (!c || c.fence !== lease.fence || c.holder !== lease.holder) throw new FencedError(lease.key, lease.fence, c ? c.fence : 0);
      const next = { ...c, expiresAt: this.clock.now() + ttlMs }; t.put(this.table, lease.key, next); return next;
    });
  }
  /** Releases ownership but keeps the fence counter (monotonic forever). Silent no-op if already superseded. */
  release(lease) {
    this.tx.tx((t) => { const c = t.get(this.table, lease.key); if (c && c.fence === lease.fence && c.holder === lease.holder) t.put(this.table, lease.key, { ...c, expiresAt: 0 }); });
  }
}
