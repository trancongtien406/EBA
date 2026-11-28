// Shared world for the V0.3 policy-gateway tests. Real manifests + real policies/*.yaml, scripted connector adapter, fake clock.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGateway, ConnectorRegistry, ConnectorError, TokenAuthenticator, MemoryStore, FileStore } from '../../packages/policy-gateway/index.mjs';
import { FakeClock } from '../../connectors/mock/common.mjs';
import { loadManifests, loadPolicies } from '../harness/fixtures.mjs';

export const A = 'tenant-a'; export const B = 'tenant-b';
export const READ = { arrivalDate: '2026-12-10', departureDate: '2026-12-11' };
export const WRITE = (n = 1, extra = {}) => ({ requestId: `req-w-${String(n).padStart(4, '0')}`, externalRef: `G-${n}`, ...extra });
export const PUBLISH = (n = 1, extra = {}) => ({ requestId: `req-p-${String(n).padStart(4, '0')}`, draftId: 'DR-0001', channel: 'facebook-page-sim', caption: 'Khuyen mai thang 12', ...extra });
export const CANCEL = (n = 1, fee = 100000) => ({ requestId: `req-c-${String(n).padStart(4, '0')}`, reservationId: 'RSV-A-0001', previewId: 'PRV-1', expectedFeeMinor: fee, expectedRefundMinor: 0 });

/** Scripted connector: records every call; behaviour per tool is overridable with `handlers`. */
export class ScriptedAdapter {
  constructor() { this.calls = []; this.handlers = { 'pms.cancel_apply': (ctx, i) => ({ reservationId: i.reservationId, status: 'cancelled' }) }; this.state = new Map(); }
  async invoke(toolId, ctx, input) {
    this.calls.push({ toolId, tenantId: ctx.tenantId, actorId: ctx.actorId, input: structuredClone(input), hasSignal: !!ctx.signal });
    const h = this.handlers[toolId];
    if (h) return h(ctx, input, this);
    return { ok: true, tool: toolId, echo: input.requestId ?? null, n: this.calls.length };
  }
  callsTo(t) { return this.calls.filter((c) => c.toolId === t); }
}

const allScopes = (manifests) => [...new Set([...manifests.values()].flatMap((m) => m.scopes || []))].filter((s) => s !== 'approval.grant');
const made = [];
process.on('exit', () => { for (const d of made) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* best effort */ } } });
export function tmpDir(tag = 'gw') { const d = fs.mkdtempSync(path.join(os.tmpdir(), `eba-${tag}-`)); made.push(d); return d; }

/** world({store, policies, gw:{...createGateway overrides}}) */
export function world(o = {}) {
  const clock = o.clock ?? new FakeClock('2026-12-01T03:00:00.000Z');
  const manifests = o.manifests ?? loadManifests(); const policies = o.policies ?? loadPolicies();
  const adapter = o.adapter ?? new ScriptedAdapter();
  const authenticator = o.authenticator ?? new TokenAuthenticator({ clock, tokenFactory: (p, n) => `eba_tok_${p.tenantId}_${p.actorId}_${n}` });
  const connectors = new ConnectorRegistry().setDefault(adapter);
  const gw = createGateway({ manifests, policies, clock, connectors, authenticator, store: o.store ?? new MemoryStore(), ...(o.gw || {}) });
  const scopes = allScopes(manifests);
  const t = o.tokens ?? {
    agent: authenticator.issueToken({ tenantId: A, actorId: 'agent-1', role: 'reception', scopes }),
    agent2: authenticator.issueToken({ tenantId: A, actorId: 'agent-2', role: 'reception', scopes }),
    mgr: authenticator.issueToken({ tenantId: A, actorId: 'mgr-1', role: 'manager', scopes: ['approval.grant'] }),
    mgr2: authenticator.issueToken({ tenantId: A, actorId: 'mgr-2', role: 'owner', scopes: ['approval.grant'] }),
    viewer: authenticator.issueToken({ tenantId: A, actorId: 'viewer-1', role: 'viewer', scopes: ['approval.grant'] }),
    agentB: authenticator.issueToken({ tenantId: B, actorId: 'agent-b', role: 'reception', scopes }),
    mgrB: authenticator.issueToken({ tenantId: B, actorId: 'mgr-b', role: 'manager', scopes: ['approval.grant'] }),
  };
  const call = (who, toolId, input, extra = {}) => gw.invoke({ token: t[who] ?? who, toolId, input, ...extra });
  /** Request approval for `input` as `who`, approve it as `by`; returns the approval id. */
  const approved = async (who, toolId, input, by = 'mgr') => { const r = await call(who, toolId, input); if (r.decision !== 'REQUIRE_APPROVAL') throw new Error('expected REQUIRE_APPROVAL got ' + JSON.stringify(r)); const a = gw.approve(r.approval.id, t[by]); if (!a.ok) throw new Error('approve failed ' + JSON.stringify(a)); return r.approval.id; };
  return { clock, manifests, policies, adapter, authenticator, connectors, gw, tokens: t, call, approved, scopes };
}
export { ConnectorError, FileStore, MemoryStore, createGateway };
