// SIMULATED demo state for the Control Center (tests and manual viewing). Nothing here is real business data.
// Writes <workspace>/.eba/state/: gateway FileStore (audit, approvals, invocations, controls, budget) produced by running the REAL gateway
// against a scripted mock connector, plus runs.jsonl / events.jsonl in the runtime record shape, eval-results.json and a SIMULATION marker.
//   node packages/control-center/seed-demo.mjs <workspace-dir>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGateway, FileStore, ConnectorRegistry } from '../policy-gateway/index.mjs';
import { loadManifests, loadPolicies } from './src/server.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TENANT = 'hotel-demo';
const mockAdapter = { async invoke(toolId, _ctx, input) {
  if (toolId === 'pms.reservation_create') return { reservationId: 'RSV-DEMO-0001', status: 'confirmed', totalMinor: input.expectedTotalMinor, currency: 'VND' };
  if (toolId === 'social.post_publish') return { postId: 'POST-DEMO-1', status: 'published', publishedAt: '2026-12-01T03:00:00.000Z' };
  return { ok: true, tool: toolId, simulated: true };
} };

/** @returns {Promise<{workspace:string, stateDir:string, approvals:{pending:string[], rejected:string}, correlationId:string}>} */
export async function seedDemo({ workspace, root = ROOT } = {}) {
  if (!workspace) throw new Error('seedDemo needs a workspace directory');
  const stateDir = path.join(path.resolve(workspace), '.eba', 'state');
  fs.mkdirSync(stateDir, { recursive: true });
  const existing = fs.readdirSync(stateDir);
  if (existing.length && !existing.includes('SIMULATION')) throw new Error(`refusing to seed ${stateDir}: it holds state that is not a previous simulated demo (no SIMULATION marker)`);
  for (const f of existing) fs.rmSync(path.join(stateDir, f), { force: true }); // reseed a previous demo from scratch
  const manifests = loadManifests(root);
  const scopes = [...new Set([...manifests.values()].flatMap((m) => m.scopes || []))].filter((s) => s !== 'approval.grant');
  const store = new FileStore({ dir: stateDir, fsync: false });
  const gw = createGateway({ manifests, policies: loadPolicies(root), connectors: new ConnectorRegistry().setDefault(mockAdapter), store, budgets: { [TENANT]: 100000 }, costs: { 'social.post_publish': 30 } });
  const tok = (actorId, role, sc = scopes) => gw.issueToken({ tenantId: TENANT, actorId, role, scopes: sc });
  const booking = tok('booking', 'reception'); const marketing = tok('marketing', 'marketing'); const loyalty = tok('loyalty', 'reception'); const mgr = tok('mgr-demo', 'manager', ['approval.grant']);
  const corr = 'corr-demo-lead-001';
  const approveAndRun = async (token, toolId, input, extra = {}) => { const r = await gw.invoke({ token, toolId, input, ...extra }); if (r.decision !== 'REQUIRE_APPROVAL') return r; gw.approve(r.approval.id, mgr); return gw.invoke({ token, toolId, input, approvalId: r.approval.id, ...extra }); };

  await gw.invoke({ token: marketing, toolId: 'crm.contact_upsert', input: { requestId: 'req-demo-lead-1', externalRef: 'LEAD-DEMO-1' }, correlationId: corr });
  await gw.invoke({ token: booking, toolId: 'pms.availability_search', input: { arrivalDate: '2026-12-10', departureDate: '2026-12-11' }, correlationId: corr });
  await approveAndRun(booking, 'pms.reservation_create', { requestId: 'req-demo-book-1', quoteId: 'Q-DEMO-1', availabilityToken: 'AT-DEMO-1', roomType: 'DLX', arrivalDate: '2026-12-10', departureDate: '2026-12-11', adults: 2, guestContactRef: 'contact-demo-1', expectedTotalMinor: 1500000 }, { correlationId: corr });
  await approveAndRun(marketing, 'social.post_publish', { requestId: 'req-demo-pub-1', draftId: 'DR-0001', channel: 'facebook-page-sim', caption: 'Khuyen mai thang 12 (demo)' }, { correlationId: 'corr-demo-campaign-001' });
  const p2 = await gw.invoke({ token: marketing, toolId: 'social.post_publish', input: { requestId: 'req-demo-pub-2', draftId: 'DR-0002', channel: 'zalo-oa-sim', caption: 'Uu dai cuoi tuan (demo)' }, correlationId: 'corr-demo-campaign-002' });
  const rej = await gw.invoke({ token: marketing, toolId: 'social.post_publish', input: { requestId: 'req-demo-pub-3', draftId: 'DR-0003', channel: 'facebook-page-sim', caption: 'Noi dung can sua (demo)' } });
  gw.reject(rej.approval.id, mgr, 'caption needs legal wording (simulated)');
  const c1 = await gw.invoke({ token: booking, toolId: 'pms.cancel_apply', input: { requestId: 'req-demo-cxl-1', reservationId: 'RSV-DEMO-0001', previewId: 'PRV-1', expectedFeeMinor: 100000, expectedRefundMinor: 0 }, correlationId: corr });
  await gw.invoke({ token: booking, toolId: 'pms.availability_search', input: { arrivalDate: '2026-12-10', departureDate: '2026-12-11' }, origin: 'untrusted_content' });
  gw.pauseAgent('loyalty');
  await gw.invoke({ token: loyalty, toolId: 'crm.contact_upsert', input: { requestId: 'req-demo-loy-1', externalRef: 'GUEST-DEMO' } });
  gw.close();

  const t = (m) => `2026-12-01T03:${String(m).padStart(2, '0')}:00.000Z`;
  const step = (stepId, status, attempt, m, extra = {}) => ({ stepId, status, idempotencyKey: extra.key ?? null, resultRef: extra.ref ?? null, errorCode: extra.err ?? null, attempt, startedAt: t(m), endedAt: status === 'RUNNING' ? null : t(m + 1) });
  const runs = [
    { runId: 'run-d001', tenantId: TENANT, workflowId: 'hospitality.reception-booking', definitionVersion: '0.1.0', state: 'RUNNING', currentStep: 'quote', steps: [step('capture-lead', 'SUCCEEDED', 1, 1, { key: 'req-demo-lead-1' })], correlationId: corr, updatedAt: t(2), cost: { minor: 0, currency: 'VND' }, usage: { estimated: true, tokensIn: 900, tokensOut: 120 } },
    { runId: 'run-d001', tenantId: TENANT, workflowId: 'hospitality.reception-booking', definitionVersion: '0.1.0', state: 'SUCCEEDED', currentStep: null, steps: [step('capture-lead', 'SUCCEEDED', 1, 1, { key: 'req-demo-lead-1' }), step('availability', 'SUCCEEDED', 1, 2), step('reserve', 'SUCCEEDED', 2, 3, { key: 'req-demo-book-1', ref: 'RSV-DEMO-0001' })], correlationId: corr, updatedAt: t(6), cost: { minor: 4200, currency: 'VND' }, usage: { estimated: true, tokensIn: 3100, tokensOut: 540 } },
    { runId: 'run-d002', tenantId: TENANT, workflowId: 'hospitality.marketing-revenue', definitionVersion: '0.1.0', state: 'WAITING_APPROVAL', currentStep: 'publish', steps: [step('draft', 'SUCCEEDED', 1, 4), step('publish', 'WAITING_APPROVAL', 1, 5, { key: 'req-demo-pub-2' })], correlationId: 'corr-demo-campaign-002', updatedAt: t(7), cost: { minor: 1800, currency: 'VND' }, usage: { estimated: true, tokensIn: 1500, tokensOut: 300 } },
    { runId: 'run-d003', tenantId: TENANT, workflowId: 'hospitality.marketing-revenue', definitionVersion: '0.1.0', state: 'SUCCEEDED', currentStep: null, steps: [step('draft', 'SUCCEEDED', 1, 8), step('publish', 'SUCCEEDED', 1, 9, { key: 'req-demo-pub-1', ref: 'POST-DEMO-1' })], correlationId: 'corr-demo-campaign-001', updatedAt: t(10), cost: { minor: 2100, currency: 'VND' }, usage: { estimated: true, tokensIn: 1700, tokensOut: 280 } },
    { runId: 'run-d004', tenantId: TENANT, workflowId: 'hospitality.manager-daily', definitionVersion: '0.1.0', state: 'FAILED', currentStep: 'metrics', steps: [step('metrics', 'FAILED', 3, 11, { err: 'CONNECTOR_TIMEOUT' })], correlationId: 'corr-demo-daily-001', updatedAt: t(14), cost: { minor: 900, currency: 'VND' }, usage: { estimated: true, tokensIn: 400, tokensOut: 20 } },
    { runId: 'run-d005', tenantId: TENANT, workflowId: 'hospitality.reception-booking', definitionVersion: '0.1.0', state: 'NEEDS_RECONCILIATION', currentStep: 'cancel', steps: [step('cancel', 'WAITING_APPROVAL', 1, 12, { key: 'req-demo-cxl-1' })], correlationId: corr, updatedAt: t(15), cost: null, usage: { estimated: true, tokensIn: 500, tokensOut: 60 } },
  ];
  const ev = (runId, m, type, stepId, data) => ({ runId, ts: t(m), type, stepId, correlationId: runs.find((r) => r.runId === runId).correlationId, data });
  const events = [ev('run-d001', 1, 'step.succeeded', 'capture-lead', { tool: 'crm.contact_upsert' }), ev('run-d001', 3, 'step.retry', 'reserve', { attempt: 2, reason: 'simulated transient error' }), ev('run-d001', 4, 'step.succeeded', 'reserve', { tool: 'pms.reservation_create', reservationRef: 'RSV-DEMO-0001' }), ev('run-d004', 12, 'step.retry', 'metrics', { attempt: 2, errorCode: 'CONNECTOR_TIMEOUT' }), ev('run-d004', 14, 'run.failed', 'metrics', { errorCode: 'CONNECTOR_TIMEOUT' }), ev('run-d002', 7, 'run.waiting_approval', 'publish', { approvalId: p2.approval.id })];
  fs.writeFileSync(path.join(stateDir, 'runs.jsonl'), runs.map((r) => JSON.stringify(r)).join('\n') + '\n');
  fs.writeFileSync(path.join(stateDir, 'events.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  fs.writeFileSync(path.join(stateDir, 'eval-results.json'), JSON.stringify({ simulated: true, pack: 'hospitality', fixture: 'v1', at: t(30), results: [{ id: 'T01', title: 'demo critical case', critical: true, passed: true }, { id: 'T14', title: 'demo non-critical case', critical: false, passed: false }] }, null, 2));
  fs.writeFileSync(path.join(stateDir, 'SIMULATION'), 'SIMULATED demo state generated by packages/control-center/seed-demo.mjs. Not real business data.\n');
  return { workspace: path.resolve(workspace), stateDir, approvals: { pending: [p2.approval.id, c1.approval?.id].filter(Boolean), rejected: rej.approval.id }, correlationId: corr };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const ws = process.argv[2]; if (!ws) { process.stderr.write('usage: node packages/control-center/seed-demo.mjs <workspace-dir>\n'); process.exit(1); }
  const r = await seedDemo({ workspace: ws }); process.stdout.write(`SIMULATED demo state written to ${r.stateDir}\n`);
}
