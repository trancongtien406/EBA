import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FakeClock } from '../../connectors/mock/common.mjs';
import { createRecordedTransport, hmacHex, sha256Hex } from '../../connectors/providers/_vn/transport.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const PROVIDERS_DIR = path.join(ROOT, 'connectors/providers');
export const clock = () => new FakeClock('2026-12-01T03:00:00.000Z');
/** Load recorded fixtures; `ids` selects AND orders interactions (first unused match wins). */
export function recorded(provider, ids) {
  const fx = JSON.parse(fs.readFileSync(path.join(PROVIDERS_DIR, provider, 'fixtures/recorded.json'), 'utf8'));
  const interactions = ids ? ids.map((id) => { const i = fx.interactions.find((x) => x.id === id); if (!i) throw new Error('no fixture ' + id); return i; }) : fx.interactions;
  return createRecordedTransport({ ...fx, interactions });
}
export const sleeper = () => { const waits = []; const fn = async (ms) => { waits.push(ms); }; fn.waits = waits; return fn; };
export const ctx = { tenantId: 't1', actorId: 'a1', correlationId: 'c1' };
export const noSecrets = (obj, secrets) => { const s = JSON.stringify(obj); return secrets.filter((x) => s.includes(x)); };
export { hmacHex, sha256Hex };
