// Small shared helpers: canonical JSON, hashing, cloning, PRNG. No Math.random, no Date.now outside SystemClock.
import crypto from 'node:crypto';

export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** Canonical JSON: keys sorted, undefined dropped. Basis of every payload hash. */
export function canonicalJson(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
  if (Array.isArray(v)) return '[' + v.map((x) => canonicalJson(x)).join(',') + ']';
  const keys = Object.keys(v).filter((k) => v[k] !== undefined).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(v[k])).join(',') + '}';
}
export const hashPayload = (v) => sha256(canonicalJson(v));
export const clone = (v) => (v === undefined ? v : structuredClone(v));
export const isThenable = (x) => !!x && typeof x.then === 'function';
export const deepFreeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); } return o; };

export class SystemClock {
  now() { return Date.now(); }
  iso() { return new Date(Date.now()).toISOString(); }
}

/** Seeded PRNG (mulberry32) for deterministic tests. */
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

export class GatewayError extends Error {
  constructor(code, message, details = {}) { super(message || code); this.name = 'GatewayError'; this.code = code; this.details = details; }
}
/** Thrown by connectors/adapters; `code` becomes the reasonCode (TIMEOUT => outcome unknown, CREDENTIAL_REVOKED => suspend). */
export class ConnectorError extends Error {
  constructor(code, message, details = {}) { super(message || code); this.name = 'ConnectorError'; this.code = code; this.details = details; }
}
