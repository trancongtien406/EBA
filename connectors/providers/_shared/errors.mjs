// Error taxonomy shared by all provider adapters (master doc M05 error classes).
export const ERROR_CLASSES = Object.freeze(['TRANSIENT', 'RATE_LIMIT', 'AUTH_REVOKED', 'VALIDATION', 'POLICY_DENIED', 'UNKNOWN_OUTCOME', 'PERMANENT']);

export class ProviderError extends Error {
  /** @param {string} errorClass one of ERROR_CLASSES  @param {string} code stable machine code */
  constructor(errorClass, code, message, details = {}) {
    super(message || code);
    if (!ERROR_CLASSES.includes(errorClass)) throw new Error('bad error class ' + errorClass);
    this.name = 'ProviderError';
    this.errorClass = errorClass;
    this.code = code;
    this.details = details;
    this.retryable = errorClass === 'TRANSIENT' || errorClass === 'RATE_LIMIT';
    this.retryAfterMs = details.retryAfterMs ?? null;
  }
}

/** Thrown by transports when no response arrived in time. Outcome of a write is then UNKNOWN. */
export class TransportTimeout extends Error {
  constructor(message = 'transport timeout') { super(message); this.name = 'TransportTimeout'; }
}
/** Thrown by transports on connection-level failure (reset, DNS...). Outcome of a write is UNKNOWN. */
export class TransportNetworkError extends Error {
  constructor(message = 'transport network error') { super(message); this.name = 'TransportNetworkError'; }
}

export function parseRetryAfterMs(headers = {}) {
  const v = headers['retry-after'] ?? headers['Retry-After'];
  if (v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.min(n * 1000, 5 * 60_000) : null;
}

/**
 * Map an HTTP status to the EBA taxonomy.
 * write=true: a 5xx/408 may have happened on the provider side => UNKNOWN_OUTCOME (reconcile), never a blind retry.
 */
export function classifyHttp(status, { write = false, headers = {}, providerMessage = '' } = {}) {
  const msg = `HTTP ${status}${providerMessage ? ': ' + String(providerMessage).slice(0, 200) : ''}`;
  if (status === 401) return new ProviderError('AUTH_REVOKED', 'AUTH_REVOKED', msg);
  if (status === 403) return new ProviderError('POLICY_DENIED', 'PROVIDER_SCOPE_DENIED', msg);
  if (status === 429) return new ProviderError('RATE_LIMIT', 'RATE_LIMITED', msg, { retryAfterMs: parseRetryAfterMs(headers) });
  if (status === 404) return new ProviderError('PERMANENT', 'NOT_FOUND', msg);
  if (status === 409) return new ProviderError('VALIDATION', 'CONFLICT', msg);
  if (status === 400 || status === 417 || status === 422) return new ProviderError('VALIDATION', 'PROVIDER_VALIDATION', msg);
  if (status === 408 || status >= 500) {
    return write ? new ProviderError('UNKNOWN_OUTCOME', 'WRITE_OUTCOME_UNKNOWN', msg, { status })
      : new ProviderError('TRANSIENT', 'PROVIDER_UNAVAILABLE', msg, { status, retryAfterMs: parseRetryAfterMs(headers) });
  }
  return new ProviderError('PERMANENT', 'PROVIDER_REJECTED', msg, { status });
}
