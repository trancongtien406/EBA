// Mock hub: wires the mock connectors together and routes tool ids to methods.
import { FakeClock, mulberry32, Scheduler, ConnectorError } from './common.mjs';
import { MockPms } from './mock-pms.mjs';
import { MockInbox } from './mock-inbox.mjs';
import { MockCrm } from './mock-crm.mjs';
import { MockSocial } from './mock-social.mjs';
import { MockKnowledge } from './mock-knowledge.mjs';

export * from './common.mjs';
export { MockPms, MockInbox, MockCrm, MockSocial, MockKnowledge };

const ROUTES = {
  'pms.availability_search': ['pms', 'availability_search'], 'pms.quote_get': ['pms', 'quote_get'], 'pms.reservation_create': ['pms', 'reservation_create'],
  'pms.reservation_get': ['pms', 'reservation_get'], 'pms.change_preview': ['pms', 'change_preview'], 'pms.change_apply': ['pms', 'change_apply'],
  'pms.cancel_preview': ['pms', 'cancel_preview'], 'pms.cancel_apply': ['pms', 'cancel_apply'], 'pms.metrics_daily': ['pms', 'metrics_daily'],
  'inbox.conversation_get': ['inbox', 'conversation_get'], 'inbox.message_list': ['inbox', 'message_list'], 'inbox.message_send': ['inbox', 'message_send'],
  'inbox.conversation_assign': ['inbox', 'conversation_assign'], 'crm.contact_upsert': ['crm', 'contact_upsert'], 'crm.lead_create': ['crm', 'lead_create'],
  'crm.lead_update_stage': ['crm', 'lead_update_stage'], 'social.draft_create': ['social', 'draft_create'], 'social.post_publish': ['social', 'post_publish'],
  'social.post_status': ['social', 'post_status'], 'social.metrics_get': ['social', 'metrics_get'], 'knowledge.search': ['knowledge', 'search'],
};
export const MOCK_TOOL_IDS = Object.keys(ROUTES);

/** @param {{fixtures:{pms:object,guests:object,socialPosts:object,reportsSource:object}, clock?:FakeClock, seed?:number, atomic?:boolean}} o */
export function createMockHub({ fixtures, clock = new FakeClock(), seed = 1, atomic = true }) {
  const scheduler = new Scheduler(mulberry32(seed));
  const pms = new MockPms({ data: fixtures.pms, clock, scheduler, atomic, metricsSource: fixtures.reportsSource.days });
  const inbox = new MockInbox({ clock, scheduler });
  const crm = new MockCrm({ clock, scheduler, guests: fixtures.guests.guests });
  const social = new MockSocial({ clock, scheduler, posts: fixtures.socialPosts.metrics });
  const knowledge = new MockKnowledge({ scheduler, docs: fixtures.pms.knowledge });
  inbox.optOutCheck = (tenantId, guestRef, purpose) => crm.isOptedOut(tenantId, guestRef, purpose);
  const parts = { pms, inbox, crm, social, knowledge };
  return {
    clock, ...parts,
    /** Provider-side entrypoint used by the gateway. ctx = {tenantId, actorId, correlationId}. */
    async invoke(toolId, ctx, input) {
      const r = ROUTES[toolId]; if (!r) throw new ConnectorError('UNKNOWN_TOOL', toolId);
      return parts[r[0]][r[1]](ctx, input);
    },
  };
}
