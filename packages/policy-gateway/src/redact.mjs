// Secret + PII redaction applied to everything that reaches the audit log, gateway logs and stored approval payloads.
const SECRET_KEY_RE = /(secret|token|password|passwd|authorization|api[-_]?key|credential|cookie|bearer|private[-_]?key)/i;
export function redactString(s) {
  return String(s)
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/FAKE-SECRET-[A-Za-z0-9-]+/g, '[REDACTED]')
    .replace(/(?:sim-token|eba_tok)[-_][A-Za-z0-9_-]+/g, '[REDACTED]')
    .replace(/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, '[REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]{20,}/g, '[REDACTED]')
    .replace(/\bgh[pousr]_[A-Za-z0-9]{30,}/g, '[REDACTED]')
    .replace(/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, '[REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g, '[REDACTED]')
    .replace(/\b(api[_-]?key|secret|password|passwd)\b\s*[:=]\s*\S+/gi, '$1=[REDACTED]')
    .replace(/([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+)/g, '$1***@$2')
    .replace(/(?<![A-Za-z0-9])\d{9,}(?![A-Za-z0-9])/g, (m) => '***' + m.slice(-3)); // standalone digit runs only: never corrupts hex digests
}
export function redact(v, depth = 0) {
  if (depth > 40) return '[TRUNCATED]';
  if (typeof v === 'string') return redactString(v);
  if (Array.isArray(v)) return v.map((x) => redact(x, depth + 1));
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) o[k] = typeof x === 'string' && /(digest|hash)$/i.test(k) && /^[0-9a-f]{64}$/.test(x) ? x : SECRET_KEY_RE.test(k) && x !== null && x !== undefined ? '[REDACTED]' : redact(x, depth + 1);
    return o;
  }
  return v;
}
