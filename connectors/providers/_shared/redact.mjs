// Secret hygiene: nothing secret may reach logs, errors or audit payloads.
const SECRET_KEY = /(authorization|api[-_]?key|api[-_]?secret|access[-_]?token|refresh[-_]?token|token|secret|password|cookie|signature|credential(?!ref))/i;
const registry = new Set();

/** Register a secret value so redactText() strips it everywhere. */
export function registerSecret(v) { if (typeof v === 'string' && v.length >= 4) registry.add(v); }
export function redactText(s) {
  let out = String(s);
  for (const secret of registry) out = out.split(secret).join('[REDACTED]');
  return out.replace(/(Bearer|token)\s+[A-Za-z0-9._:~+/=-]{8,}/gi, '$1 [REDACTED]');
}
export function redactHeaders(h = {}) {
  const o = {};
  for (const [k, v] of Object.entries(h)) o[k] = SECRET_KEY.test(k) ? '[REDACTED]' : redactText(v);
  return o;
}
export function redactDeep(v) {
  if (v === null || typeof v !== 'object') return typeof v === 'string' ? redactText(v) : v;
  if (Array.isArray(v)) return v.map(redactDeep);
  const o = {};
  for (const [k, x] of Object.entries(v)) o[k] = SECRET_KEY.test(k) ? '[REDACTED]' : redactDeep(x);
  return o;
}
export const nullLogger = { info() {}, warn() {}, error() {} };
export function safeLogger(inner) {
  const wrap = (lvl) => (rec) => inner[lvl]?.(redactDeep(rec));
  return { info: wrap('info'), warn: wrap('warn'), error: wrap('error') };
}
