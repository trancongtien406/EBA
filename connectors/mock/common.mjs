// Shared helpers for the EBA mock connectors. SIMULATED: no network, no real providers.
import crypto from 'node:crypto';

export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** Canonical JSON: sorted keys, undefined dropped. Used for payload hashes. */
export function canonicalJson(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
  if (Array.isArray(v)) return '[' + v.map((x) => canonicalJson(x)).join(',') + ']';
  const keys = Object.keys(v).filter((k) => v[k] !== undefined).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(v[k])).join(',') + '}';
}
export const hashPayload = (v) => sha256(canonicalJson(v));
export const clone = (v) => (v === undefined ? v : structuredClone(v));

/** Fake clock: the only source of time in mocks and tests. */
export class FakeClock {
  constructor(iso = '2026-12-01T03:00:00.000Z') { this.t = Date.parse(iso); }
  now() { return this.t; }
  iso() { return new Date(this.t).toISOString(); }
  advance(ms) { this.t += ms; return this; }
  advanceSeconds(s) { return this.advance(s * 1000); }
  set(iso) { this.t = Date.parse(iso); return this; }
}

/** Seeded PRNG (mulberry32). No Math.random anywhere. */
export function mulberry32(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic interleaving: yields 0..3 microtask turns chosen by the seeded PRNG. */
export class Scheduler {
  constructor(rng) { this.rng = rng; }
  async yield() { const n = Math.floor(this.rng() * 4); for (let i = 0; i < n; i++) await Promise.resolve(); }
}

export class ConnectorError extends Error {
  constructor(code, message, details = {}) { super(message || code); this.name = 'ConnectorError'; this.code = code; this.details = details; }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const isDate = (s) => typeof s === 'string' && DATE_RE.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
export function addDays(date, n) { return new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10); }
/** Night dates of a stay [arrival, departure). */
export function nights(arrival, departure) {
  if (!isDate(arrival) || !isDate(departure)) throw new ConnectorError('INVALID_DATES', 'dates must be YYYY-MM-DD');
  if (departure <= arrival) throw new ConnectorError('INVALID_DATES', 'departure must be after arrival');
  const out = []; for (let d = arrival; d < departure; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Serialises async critical sections (models the PMS-side atomic hold). */
export class Mutex {
  constructor() { this.p = Promise.resolve(); }
  run(fn) { const r = this.p.then(fn, fn); this.p = r.then(() => undefined, () => undefined); return r; }
}
