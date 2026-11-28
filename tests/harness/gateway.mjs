// Test-harness gateway = thin wrapper over the product package `packages/policy-gateway` (V0.3, master doc ch.17 M03).
// It only adapts the V0.1 harness world (mock hub, sim tokens, synchronous approve) to the package API; no policy logic lives here.
import { createGateway as createProductGateway, ConnectorRegistry, redact, redactString } from '../../packages/policy-gateway/index.mjs';

export { redact, redactString };

/** @param {{manifests:Map, policies:object, hub:object, clock:object, costs?:object, budgets?:object}} o */
export function createGateway({ manifests, policies, hub, clock, costs = {}, budgets = {} }) {
  if (!policies || !policies['default-deny']) throw new Error('default-deny policy missing: gateway fails closed');
  return createProductGateway({
    manifests, policies, clock, costs, budgets,
    connectors: ConnectorRegistry.fromHub(hub), // hub.invoke is looked up lazily on every call
    consent: { status: (tenantId, guestRef) => hub.crm.consentStatus(tenantId, guestRef) },
    tokenFactory: ({ tenantId, actorId }, n) => `sim-token-${tenantId}-${actorId}-${n}`,
    rateLimit: 'off', enforceTimeout: false, // V0.1 harness semantics; the package defaults are stricter
  });
}
