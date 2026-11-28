// Composition root for a SIMULATED hotel workspace: mock hub + real policy gateway + runtime, all on one state directory.
// Nothing here talks to a network. Live writes stay locked (every manifest is transport: mock, live_writes_locked: true).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConnectorRegistry, FileStore, MemoryStore, TokenAuthenticator, createGateway, loadManifestsDir, loadYamlDir } from '../../policy-gateway/index.mjs';
import { FakeClock } from '../../../connectors/mock/common.mjs';
import { createMockHub } from '../../../connectors/mock/index.mjs';
import { Runtime } from './engine.mjs';
import { hmacVerifier, signBody } from './inbox.mjs';
import { BOOKING_PATH, CANCEL_PATH, HANDOFF_PATH, WORKFLOW_B, hospitalityBindings, installHotelRouter } from './hospitality.mjs';
import { loadWorkflowFile } from './definitions.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const DEMO_TENANT = 'tenant-a'; // fixtures are keyed tenant-a/tenant-b; workspace hotel-001 maps to tenant-a
export const DEMO_START = '2026-12-01T03:00:00.000Z';
export const DEMO_WEBHOOK_SECRET = 'simulated-webhook-signing-key'; // SIMULATED value for the local demo only
const RECEPTION = ['availability.read', 'quote.read', 'reservation.read', 'reservation.create', 'conversation.read', 'message.send', 'conversation.assign', 'contact.write', 'lead.write', 'knowledge.read'];
export const ROLE_SCOPES = {
  reception: RECEPTION, booking: [...RECEPTION, 'reservation.modify', 'reservation.cancel'], loyalty: ['message.send', 'contact.write', 'conversation.read', 'reservation.read'],
  supervisor: ['report.read', 'content.read', 'reservation.read', 'conversation.read'], manager: ['approval.grant', 'report.read', 'reservation.read', 'content.read', 'conversation.read', 'knowledge.read'],
};
const readJson = (...p) => JSON.parse(fs.readFileSync(path.join(ROOT, ...p), 'utf8'));
export const loadFixtures = () => {
  const d = ['tests', 'fixtures', 'hospitality'];
  return { pms: readJson(...d, 'pms.json'), guests: readJson(...d, 'guests.json'), inbox: readJson(...d, 'inbox-events.json'), socialPosts: readJson(...d, 'social-posts.json'), reportsSource: readJson(...d, 'reports-source.json') };
};

/**
 * `hub` reuses an existing mock hub (the external world survives while the EBA process 'restarts'); `gatewayOptions` are passed to createGateway.
 * @param {{stateDir?:string, clock?:FakeClock, seed?:number, fsync?:boolean, store?:object, faults?:Function, runtimeOptions?:object}} o
 *   stateDir omitted => MemoryStore (tests). The mock PMS is in-memory by nature (an external system), so a new process rebuilds it from fixtures.
 */
export function createHotelWorld({ stateDir = null, clock = new FakeClock(DEMO_START), seed = 7, fsync = true, store = null, faults, runtimeOptions = {}, gatewayOptions = {}, hub: givenHub = null } = {}) {
  const fixtures = loadFixtures(); const hub = givenHub ?? createMockHub({ fixtures, clock, seed });
  const manifests = loadManifestsDir(path.join(ROOT, 'connectors', 'manifests')); const policies = loadYamlDir(path.join(ROOT, 'policies'));
  const st = store ?? (stateDir ? new FileStore({ dir: stateDir, fsync }) : new MemoryStore());
  for (const c of ['runs', 'events', 'rt_tx']) st.collection(c); // open runtime files first so torn-write recovery is audited by the gateway at startup
  const authenticator = new TokenAuthenticator({ clock, tokenFactory: (p, n) => `eba_tok_${p.tenantId}_${p.actorId}_${n}` });
  const gateway = createGateway({ manifests, policies, clock, connectors: ConnectorRegistry.fromHub(hub), store: st, authenticator, ...gatewayOptions });
  const cache = new Map();
  const tokenFor = (tenantId, role, { toolAllowlist = null } = {}) => {
    const k = `${tenantId}|${role}|${toolAllowlist ? toolAllowlist.join(',') : ''}`;
    if (!cache.has(k)) cache.set(k, gateway.issueToken({ tenantId, actorId: `agent-${role}`, role, scopes: ROLE_SCOPES[role] ?? [], toolAllowlist }));
    return cache.get(k);
  };
  /** Trusted local operator (the human at the CLI). Distinct actor id, so separation of duties holds against agent-* requesters. */
  const operatorToken = (tenantId, role = 'owner') => gateway.issueToken({ tenantId, actorId: `operator-${role}`, role, scopes: ['approval.grant'] });
  const runtime = new Runtime({ store: st, clock, gateway, tokenFor, manifests, seed, faults, verify: hmacVerifier({ [DEMO_TENANT]: DEMO_WEBHOOK_SECRET }), currency: 'VND', ...runtimeOptions });
  const spec = loadWorkflowFile(path.join(ROOT, 'workflows', 'hospitality-reception-booking.yaml'));
  const definitionVersion = runtime.registerWorkflow({ spec, bindings: hospitalityBindings(), paths: { booking: BOOKING_PATH, cancel: CANCEL_PATH, handoff: HANDOFF_PATH }, defaultPath: 'booking' });
  installHotelRouter(runtime);
  /** Provider side + webhook delivery: the mock inbox ingests the message, then the provider POSTs a signed webhook to the runtime inbox. */
  function deliver(event, { tenantId = DEMO_TENANT, secret = DEMO_WEBHOOK_SECRET } = {}) {
    const wh = hub.inbox.receiveWebhook(tenantId, event.provider, event);
    const conv = [...hub.inbox.conv.values()].find((c) => c.tenantId === tenantId && c.key === `${tenantId}|${event.provider}|${event.conversationExternalId}`);
    const rawBody = JSON.stringify({ eventId: event.eventId, conversationId: conv.conversationId, from: event.from, text: event.text, receivedAt: event.receivedAt });
    const res = runtime.inbox.receive({ provider: event.provider, tenantId, rawBody, headers: { 'x-eba-signature': signBody(secret, rawBody) } });
    return { ...res, providerDuplicate: wh.duplicate, conversationId: conv.conversationId };
  }
  return { clock, hub, gateway, store: st, runtime, manifests, policies, tokenFor, operatorToken, deliver, definitionVersion, spec, fixtures, tenantId: DEMO_TENANT };
}
