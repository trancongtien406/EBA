// Shared helpers for tests/runtime and tests/demo: deterministic hotel world (fake clock, seeded mocks, real gateway, real runtime).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FakeClock } from '../../connectors/mock/common.mjs';
import { createHotelWorld, DEMO_START, DEMO_TENANT } from '../../packages/runtime/src/world.mjs';
import { Runtime } from '../../packages/runtime/index.mjs';
import { hospitalityBindings, BOOKING_PATH, CANCEL_PATH, HANDOFF_PATH } from '../../packages/runtime/src/hospitality.mjs';

export { DEMO_START, DEMO_TENANT, FakeClock, createHotelWorld };
const made = [];
process.on('exit', () => { for (const d of made) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* best effort */ } } });
export function tmpDir(tag = 'rt') { const d = fs.mkdtempSync(path.join(os.tmpdir(), `eba-${tag}-`)); made.push(d); return d; }

export const world = (o = {}) => createHotelWorld({ fsync: false, ...o });
export const ev = (w, id) => w.fixtures.inbox.events.find((e) => e.eventId === id);
export const guestEvent = (n, o) => ({ provider: 'web-chat-sim', receivedAt: DEMO_START, type: 'message', eventId: `t-${n}`, ...o });
export const BOOK1 = (n = 1) => guestEvent(n, { conversationExternalId: `c-${n}`, from: 'G-A01', text: 'Cho mình đặt phòng Standard cho 2 người từ 10/12 đến 12/12' });
export const YES = (n, conv) => guestEvent(n, { conversationExternalId: conv, from: 'G-A01', text: 'Đồng ý, chốt đặt phòng nhé' });

/** A second worker process over the SAME persisted state / external world. */
export function secondWorker(w, workerId = 'worker-2', extra = {}) {
  const rt = new Runtime({ state: w.runtime.state, clock: w.clock, gateway: w.gateway, tokenFor: w.tokenFor, manifests: w.manifests, seed: 3, workerId, ...extra });
  rt.registerWorkflow({ spec: w.spec, bindings: hospitalityBindings(), paths: { booking: BOOKING_PATH, cancel: CANCEL_PATH, handoff: HANDOFF_PATH }, defaultPath: 'booking' });
  return rt;
}
export const readJsonl = (file) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
export const activeFor = (w, ref) => w.hub.pms.activeReservations(DEMO_TENANT).filter((r) => r.guestContactRef === ref);
