// Webhook signature verification helpers (constant-time).
import crypto from 'node:crypto';
import { ProviderError } from './errors.mjs';

export const hmacHex = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('hex');
export function safeEqual(a, b) {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
/**
 * Verify `prefix + HMAC_SHA256(secret, "{timestamp}.{rawBody}")` with a replay window.
 * Used by Kamra (X-Kamra-*) and Chatwoot (X-Chatwoot-*). rawBody MUST be the unparsed bytes/string.
 * Returns {ok:true} or {ok:false, reason}.  Fails closed on any missing input.
 */
export function verifyTimestampedHmac({ secret, timestamp, rawBody, signature, toleranceSec = 300, nowMs = Date.now(), prefix = 'sha256=' }) {
  if (!secret || timestamp === undefined || rawBody === undefined || !signature) return { ok: false, reason: 'missing_input' };
  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return { ok: false, reason: 'bad_timestamp' };
  if (Math.abs(nowMs / 1000 - ts) > toleranceSec) return { ok: false, reason: 'timestamp_outside_tolerance' };
  const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody));
  const expected = prefix + hmacHex(secret, Buffer.concat([Buffer.from(`${String(timestamp)}.`), body]));
  return safeEqual(expected, signature) ? { ok: true } : { ok: false, reason: 'signature_mismatch' };
}
export const signTimestampedHmac = ({ secret, timestamp, rawBody, prefix = 'sha256=' }) =>
  prefix + hmacHex(secret, Buffer.concat([Buffer.from(`${timestamp}.`), Buffer.from(String(rawBody))]));
export function noSignatureScheme(provider) {
  return { ok: false, reason: 'no_signature_scheme_defined_by_provider', provider };
}
export function requireVerified(r) { if (!r.ok) throw new ProviderError('POLICY_DENIED', 'WEBHOOK_SIGNATURE_INVALID', r.reason); return true; }
