// Event envelope (M05): {eventId,eventType,tenantId,source,occurredAt,correlationId,causationId,schemaVersion,payloadRef}
import { canonicalJson, sha256 } from './util.mjs';

export const ENVELOPE_FIELDS = Object.freeze(['eventId', 'eventType', 'tenantId', 'source', 'occurredAt', 'correlationId', 'causationId', 'schemaVersion', 'payloadRef']);
export const EVENT_TYPES = Object.freeze(['inbox.message.received', 'lead.created', 'quote.created', 'booking.confirmed', 'content.approved', 'content.published', 'payment.reconciled', 'workflow.failed']);

export function makeEnvelope(f) {
  for (const k of ['eventId', 'eventType', 'tenantId', 'source', 'occurredAt', 'correlationId']) if (typeof f[k] !== 'string' || !f[k]) throw new TypeError(`event envelope: ${k} is required`);
  if (Number.isNaN(Date.parse(f.occurredAt))) throw new TypeError('event envelope: occurredAt must be an ISO timestamp');
  return { eventId: f.eventId, eventType: f.eventType, tenantId: f.tenantId, source: f.source, occurredAt: f.occurredAt, correlationId: f.correlationId, causationId: f.causationId ?? null, schemaVersion: f.schemaVersion ?? '1', payloadRef: f.payloadRef ?? null };
}
export const payloadRefOf = (payload) => `payload:${sha256(canonicalJson(payload)).slice(0, 24)}`;
/** Inbox uniqueness key: unique(provider, eventId, tenant). */
export const dedupKey = (provider, eventId, tenantId) => `${provider}|${eventId}|${tenantId}`;
