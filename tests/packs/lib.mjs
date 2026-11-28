// Shared helpers for the V0.8 spa/travel pack tests. SIMULATED: fake clock, mock connectors, in-memory gateway.
// The gateway is used only through tests/harness/gateway.mjs (createGateway public API). The new mocks are not registered in
// connectors/mock/index.mjs, so this file composes a hub that routes calendar.* / tour.* to them and everything else to the base hub.
import fs from 'node:fs';
import path from 'node:path';
import { FakeClock, mulberry32, Scheduler, ConnectorError } from '../../connectors/mock/common.mjs';
import { createMockHub } from '../../connectors/mock/index.mjs';
import { MockCalendar } from '../../connectors/mock/calendar.mjs';
import { MockTour } from '../../connectors/mock/tour.mjs';
import { loadFixtures, loadManifests, loadPolicies, ROOT } from '../harness/fixtures.mjs';
import { createGateway } from '../harness/gateway.mjs';
import { START_ISO } from '../harness/world.mjs';

export const A = 'tenant-a'; export const B = 'tenant-b';
export const readFixture = (...p) => JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', ...p), 'utf8'));
export const readRepo = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

const ROUTES = {
  'calendar.slot_search': ['calendar', 'slot_search'], 'calendar.appointment_list': ['calendar', 'appointment_list'],
  'calendar.appointment_create': ['calendar', 'appointment_create'], 'calendar.appointment_cancel': ['calendar', 'appointment_cancel'],
  'tour.inventory_search': ['tour', 'inventory_search'], 'tour.quote_get': ['tour', 'quote_get'], 'tour.booking_get': ['tour', 'booking_get'], 'tour.booking_create': ['tour', 'booking_create'],
};
const SCOPES = {
  spa: {
    reception: ['calendar.read', 'appointment.read', 'appointment.create', 'message.send', 'knowledge.read', 'conversation.read', 'conversation.assign', 'contact.write', 'lead.write'],
    booking: ['calendar.read', 'appointment.read', 'appointment.create', 'appointment.cancel', 'message.send', 'contact.write', 'conversation.read'],
    loyalty: ['appointment.read', 'message.send', 'contact.write', 'conversation.read'],
    manager: ['approval.grant', 'appointment.read', 'knowledge.read'],
  },
  travel: {
    sales: ['tour.inventory.read', 'tour.quote.read', 'message.send', 'conversation.assign', 'conversation.read', 'lead.write', 'knowledge.read'],
    booking: ['tour.quote.read', 'tour.booking.create', 'tour.booking.read', 'message.send', 'contact.write', 'conversation.assign', 'conversation.read'],
    loyalty: ['message.send', 'contact.write', 'conversation.read'],
    manager: ['approval.grant', 'tour.booking.read'],
  },
};

/** Fresh world per test: fake clock, mocks, composite hub, gateway, tokens per role for tenant A and one actor each for tenant B. */
export function createPackWorld({ pack, seed = 7, atomic = true, startIso = START_ISO } = {}) {
  const data = readFixture(pack, pack === 'spa' ? 'calendar.json' : 'tour.json'); const guests = readFixture(pack, 'guests.json');
  const fixtures = loadFixtures(); fixtures.guests = guests; const clock = new FakeClock(startIso);
  const base = createMockHub({ fixtures, clock, seed, atomic });
  const scheduler = new Scheduler(mulberry32(seed + 1000));
  const calendar = pack === 'spa' ? new MockCalendar({ data, clock, scheduler, atomic }) : null;
  const tour = pack === 'travel' ? new MockTour({ data, clock, scheduler, atomic }) : null;
  const parts = { calendar, tour };
  const hub = { ...base, calendar, tour, async invoke(toolId, ctx, input) {
    const r = ROUTES[toolId]; if (!r) return base.invoke(toolId, ctx, input);
    if (!parts[r[0]]) throw new ConnectorError('UNKNOWN_TOOL', toolId);
    return parts[r[0]][r[1]](ctx, input);
  } };
  const manifests = loadManifests(); const policies = loadPolicies();
  const gateway = createGateway({ manifests, policies, hub, clock });
  const tokens = {};
  for (const [role, scopes] of Object.entries(SCOPES[pack])) tokens[role] = gateway.issueToken({ tenantId: A, actorId: `agent-${role}`, role, scopes });
  tokens.bookingB = gateway.issueToken({ tenantId: B, actorId: 'agent-booking-b', role: 'booking', scopes: SCOPES[pack].booking });
  tokens.receptionB = gateway.issueToken({ tenantId: B, actorId: 'agent-reception-b', role: 'reception', scopes: SCOPES[pack].reception || SCOPES[pack].sales });
  tokens.managerB = gateway.issueToken({ tenantId: B, actorId: 'agent-manager-b', role: 'manager', scopes: SCOPES[pack].manager });
  const call = (actor, toolId, input, extra = {}) => gateway.invoke({ token: tokens[actor], toolId, input, ...extra });
  return { pack, data, guests, clock, hub, calendar, tour, manifests, policies, gateway, tokens, call };
}

const convCache = new WeakMap();
export function conversationFor(w, tenant, guestRef) {
  const m = convCache.get(w) || new Map(); convCache.set(w, m); const k = `${tenant}|${guestRef}`;
  if (!m.has(k)) m.set(k, w.hub.inbox.receiveWebhook(tenant, 'zalo-sim', { eventId: `seed-${guestRef}`, conversationExternalId: `zl-${guestRef}`, from: guestRef, text: 'xin chào' }).conversationId);
  return m.get(k);
}

/** Spa reminder runner (mirrors the procedure of skill spa.appointment-reminder; every side effect goes through the gateway). */
export async function runReminders(w, { fromDate, toDate, mark = '24h', tenant = A, actor = 'loyalty' }) {
  const list = await w.call(actor, 'calendar.appointment_list', { fromDate, toDate, status: 'confirmed' });
  const out = { read: 0, sent: [], skippedOptOut: [], skipped: [] };
  if (!list.ok) { out.error = list.reasonCode; return out; }
  for (const a of list.result.appointments) {
    out.read += 1;
    if (Date.parse(a.start) <= w.clock.now()) { out.skipped.push({ appointmentId: a.appointmentId, reason: 'past' }); continue; }
    const conv = conversationFor(w, tenant, a.customerRef);
    const r = await w.call(actor, 'inbox.message_send', { requestId: `reminder:${a.appointmentId}:${mark}`, conversationId: conv, guestRef: a.customerRef, purpose: 'followup',
      text: `Nhắc lịch ${a.serviceCode} lúc ${a.start.slice(11, 16)} ngày ${a.start.slice(0, 10)} (mô phỏng). Trả lời STOP để ngừng nhận tin nhắc.` });
    if (r.ok) out.sent.push({ appointmentId: a.appointmentId, customerRef: a.customerRef, replay: !!r.replayed });
    else if (['OPTED_OUT', 'CONSENT_MISSING'].includes(r.reasonCode)) out.skippedOptOut.push({ appointmentId: a.appointmentId, customerRef: a.customerRef, reason: r.reasonCode });
    else out.skipped.push({ appointmentId: a.appointmentId, reason: r.reasonCode });
  }
  return out;
}

export const ok = (r) => { if (!r.ok) throw new Error('expected ok, got ' + JSON.stringify({ d: r.decision, c: r.reasonCode, det: r.detail, e: r.error })); return r.result; };
export const slotInput = (o) => ({ requestId: o.requestId, serviceCode: o.serviceCode, start: o.start, staffId: o.staffId, roomId: o.roomId, customerRef: o.customerRef || 'C-S01', expectedPriceMinor: o.expectedPriceMinor });
