// Error classes (master doc M05), classification of gateway responses, bounded exponential backoff with seeded jitter.
export const ERROR_CLASSES = Object.freeze(['TRANSIENT', 'RATE_LIMIT', 'AUTH_REVOKED', 'VALIDATION', 'POLICY_DENIED', 'UNKNOWN_OUTCOME', 'PERMANENT']);

const BY_CODE = {
  TRANSIENT: ['PROVIDER_UNAVAILABLE', 'UNAVAILABLE', 'CONNECTOR_ERROR', 'NETWORK_ERROR', 'SERVICE_UNAVAILABLE'],
  RATE_LIMIT: ['RATE_LIMITED', 'RATE_LIMIT', 'TOO_MANY_REQUESTS'],
  UNKNOWN_OUTCOME: ['CONNECTOR_TIMEOUT', 'TIMEOUT', 'RECONCILE_FAILED', 'UNKNOWN_OUTCOME'],
  AUTH_REVOKED: ['CREDENTIAL_REVOKED'],
  VALIDATION: ['SCHEMA_INVALID', 'INVALID_DATES', 'OCCUPANCY_EXCEEDED', 'QUOTE_EXPIRED', 'PRICE_CHANGED', 'PRICE_MISMATCH', 'QUOTE_MISMATCH', 'AVAILABILITY_TOKEN_INVALID',
    'POLICY_VERSION_MISMATCH', 'ROOM_TYPE_UNKNOWN', 'PREVIEW_EXPIRED', 'STALE_PREVIEW', 'QUOTE_NOT_FOUND', 'QUOTE_ALREADY_USED', 'IDEMPOTENCY_CONFLICT'],
};
const CODE_TO_CLASS = new Map(Object.entries(BY_CODE).flatMap(([cls, codes]) => codes.map((c) => [c, cls])));

/**
 * Map a gateway response (or a thrown error) to an error class. `errorMap` lets a step binding override per code
 * (e.g. {NOT_FOUND: 'UNKNOWN_OUTCOME'} for a verify step: "not found -> NEEDS_RECONCILIATION, do not send confirmation").
 * @returns {{cls:string, code:string, retryAfterMs:number|null, detail:string|null}}
 */
export function classify(resp, errorMap = {}) {
  const code = String((resp && (resp.error?.code || resp.reasonCode || resp.code)) || 'CONNECTOR_ERROR');
  const detail = resp?.detail ? String(resp.detail) : (resp?.error?.message ? String(resp.error.message) : null);
  const ra = resp?.error?.details?.retryAfterMs ?? (resp?.error?.details?.retryAfter != null ? Number(resp.error.details.retryAfter) * 1000 : null);
  let cls = errorMap[code] || CODE_TO_CLASS.get(code);
  if (!cls && code === 'BUDGET_EXCEEDED') cls = resp?.detail === 'rate_limit' ? 'RATE_LIMIT' : 'POLICY_DENIED';
  if (!cls && resp?.decision === 'DENY') cls = 'POLICY_DENIED';
  if (!cls && resp?.decision === 'DRY_RUN_ONLY') cls = 'POLICY_DENIED';
  if (!cls && resp?.error?.outcomeUnknown) cls = 'UNKNOWN_OUTCOME';
  return { cls: cls || 'PERMANENT', code, retryAfterMs: ra == null || Number.isNaN(ra) ? null : ra, detail };
}

export const DEFAULT_RETRY = Object.freeze({
  backoff: { baseMs: 2000, maxMs: 60000, jitter: true },
  byClass: {
    TRANSIENT: { action: 'retry', maxAttempts: 3 }, RATE_LIMIT: { action: 'retry_after', maxAttempts: 3 }, AUTH_REVOKED: { action: 'pause' },
    VALIDATION: { action: 'no_retry' }, POLICY_DENIED: { action: 'stop' }, UNKNOWN_OUTCOME: { action: 'reconcile', maxAttempts: 2 }, PERMANENT: { action: 'handoff' },
  },
});

/** Derive the retry policy from a workflow spec's `retry:` block (workflows/*.yaml); missing pieces use DEFAULT_RETRY. */
export function retryPolicyOf(spec) {
  const r = spec?.retry || {}; const b = r.backoff || {};
  const byClass = { ...DEFAULT_RETRY.byClass };
  for (const [cls, v] of Object.entries(r.by_error_class || {})) byClass[cls] = { action: v.action, maxAttempts: v.max_attempts ?? byClass[cls]?.maxAttempts };
  return {
    backoff: { baseMs: (b.base_seconds ?? 2) * 1000, maxMs: (b.max_seconds ?? 60) * 1000, jitter: b.jitter !== false },
    byClass,
  };
}

/**
 * Delay before attempt `attempt+1` (attempt is 1-based = the attempt that just failed).
 * exp = min(maxMs, baseMs * 2^(attempt-1)); with jitter ("equal jitter") the delay is uniform in [exp/2, exp], so it is
 * never above maxMs and never below half the exponential step. `retryAfterMs` (RATE_LIMIT) is honoured but capped at maxMs.
 */
export function backoffMs(attempt, { baseMs, maxMs, jitter = true }, rng, retryAfterMs = null) {
  const exp = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt - 1));
  let d = jitter ? Math.floor(exp / 2 + rng() * (exp / 2)) : exp;
  if (retryAfterMs != null) d = Math.max(d, Math.min(retryAfterMs, maxMs));
  return d;
}
