// Builds a fresh, fully simulated world (fake clock, mocks, gateway, actors) for each test case.
import { FakeClock } from '../../connectors/mock/common.mjs';
import { createMockHub } from '../../connectors/mock/index.mjs';
import { loadFixtures, loadManifests, loadPolicies } from './fixtures.mjs';
import { createGateway } from './gateway.mjs';

export const START_ISO = '2026-12-01T03:00:00.000Z';
export const A = 'tenant-a'; export const B = 'tenant-b';
const RECEPTION = ['availability.read', 'quote.read', 'reservation.read', 'reservation.create', 'conversation.read', 'message.send', 'conversation.assign', 'contact.write', 'lead.write', 'knowledge.read'];
export const ROLE_SCOPES = {
  reception: RECEPTION,
  booking: [...RECEPTION, 'reservation.modify', 'reservation.cancel'],
  manager: ['approval.grant', 'report.read', 'reservation.read', 'content.read', 'conversation.read', 'knowledge.read'],
  marketing: ['content.draft', 'content.publish', 'content.read', 'knowledge.read'],
  loyalty: ['message.send', 'contact.write', 'conversation.read', 'reservation.read'],
  supervisor: ['report.read', 'content.read', 'reservation.read'],
};

export function createWorld({ seed = 7, atomic = true, startIso = START_ISO, costs = {}, budgets = {} } = {}) {
  const fixtures = loadFixtures(); const clock = new FakeClock(startIso);
  const hub = createMockHub({ fixtures, clock, seed, atomic });
  const manifests = loadManifests(); const policies = loadPolicies();
  const gateway = createGateway({ manifests, policies, hub, clock, costs, budgets });
  const tokens = {};
  for (const [role, scopes] of Object.entries(ROLE_SCOPES)) tokens[role] = gateway.issueToken({ tenantId: A, actorId: `agent-${role}`, role, scopes });
  tokens.receptionB = gateway.issueToken({ tenantId: B, actorId: 'agent-reception-b', role: 'reception', scopes: ROLE_SCOPES.reception });
  tokens.managerB = gateway.issueToken({ tenantId: B, actorId: 'agent-manager-b', role: 'manager', scopes: ROLE_SCOPES.manager });
  /** call(actorKey, toolId, input, extra) -> gateway response */
  const call = (actor, toolId, input, extra = {}) => gateway.invoke({ token: tokens[actor], toolId, input, ...extra });
  return { fixtures, clock, hub, manifests, policies, gateway, tokens, call, A, B };
}

/** Quote helper used by many tests: availability is not required to quote. */
export async function getQuote(w, actor, q) {
  const r = await w.call(actor, 'pms.quote_get', { roomType: q.roomType, arrivalDate: q.arrivalDate, departureDate: q.departureDate, adults: q.adults ?? 2, children: q.children ?? 0 });
  return r;
}
export const createInput = (q, requestId, guestContactRef = 'G-A01') => ({
  requestId, quoteId: q.quoteId, availabilityToken: q.availabilityToken, roomType: q.roomType, arrivalDate: q.arrivalDate, departureDate: q.departureDate,
  adults: q.adults ?? 2, children: q.children ?? 0, guestContactRef, expectedTotalMinor: q.totalMinor, source: 'inbox',
});
