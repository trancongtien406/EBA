// Shared helpers for the runtime. Time and randomness are ALWAYS injected (clock, seeded rng): no Date.now()/Math.random() in runtime logic.
export { sha256, canonicalJson, hashPayload, mulberry32, redact, redactString, SystemClock, ConnectorError } from '../../policy-gateway/index.mjs';
import { sha256, redactString } from '../../policy-gateway/index.mjs';

export const clone = (v) => (v === undefined ? v : structuredClone(v));
export const short = (v, n = 16) => sha256(typeof v === 'string' ? v : JSON.stringify(v)).slice(0, n);
/** Value-level scrub (secret/PII shapes in STRING values only; keys are kept so persisted results stay usable, e.g. `availabilityToken`). */
export function scrub(v, depth = 0) {
  if (depth > 40) return '[TRUNCATED]';
  if (typeof v === 'string') return redactString(v);
  if (Array.isArray(v)) return v.map((x) => scrub(x, depth + 1));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scrub(x, depth + 1)]));
  return v;
}
export const pad = (n, w = 4) => String(n).padStart(w, '0');

/** Thrown by fault-injection hooks to emulate the process dying at that exact point. Never caught by the engine. */
export class SimulatedCrash extends Error {
  constructor(point) { super(`simulated crash at ${point}`); this.name = 'SimulatedCrash'; this.point = point; }
}

export const RUN_STATES = Object.freeze(['QUEUED', 'RUNNING', 'WAITING_APPROVAL', 'WAITING_EXTERNAL', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'NEEDS_RECONCILIATION']);
export const TERMINAL = new Set(['SUCCEEDED', 'FAILED', 'CANCELLED']);
