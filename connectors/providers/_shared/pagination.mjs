// Opaque cursors + page envelope. Canonical page info: { limit, nextCursor|null }.
import { ProviderError } from './errors.mjs';
export const encodeCursor = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
export function decodeCursor(c) {
  if (c === undefined || c === null || c === '') return null;
  try { const o = JSON.parse(Buffer.from(String(c), 'base64url').toString('utf8')); if (o && typeof o === 'object') return o; } catch { /* fallthrough */ }
  throw new ProviderError('VALIDATION', 'BAD_CURSOR', 'cursor is not valid');
}
export const clampLimit = (n, def = 50, max = 200) => Math.max(1, Math.min(max, Number.isInteger(n) ? n : def));
/** Collect all pages (bounded) from fetchPage(cursor) -> {items, nextCursor}. */
export async function collectPages(fetchPage, { maxPages = 20 } = {}) {
  const items = []; let cursor = null;
  for (let i = 0; i < maxPages; i++) {
    const p = await fetchPage(cursor); items.push(...p.items);
    if (!p.nextCursor) return { items, truncated: false };
    cursor = p.nextCursor;
  }
  return { items, truncated: true };
}
