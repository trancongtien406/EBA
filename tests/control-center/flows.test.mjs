// Control Center flows through the real policy gateway: approve/reject, hash binding, self-approval, tenant scoping, kill switch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boot } from './helpers.mjs';
import { PUBLISH, READ, A } from '../gateway/helpers.mjs';

test('approve end to end: inbox -> approve via gateway -> agent executes once; audit records the approver', async () => {
  const b = await boot();
  try {
    const first = await b.w.call('agent', 'social.post_publish', PUBLISH(1)); const input = PUBLISH(1);
    const list = await b.get('/api/approvals?state=pending');
    assert.equal(list.status, 200); assert.equal(list.json.items.length, 1);
    const item = list.json.items[0];
    assert.deepEqual([item.id, item.actionHash, item.riskLevel, item.requestedBy], [first.approval.id, first.approval.actionHash, 'R3', 'agent-1']);
    assert.equal(item.payloadRedacted.caption, input.caption);
    const detail = (await b.get(`/api/approvals/${item.id}`)).json; assert.ok(detail.evidence.some((e) => e.eventType === 'approval.requested'));

    const r = await b.post(`/api/approvals/${item.id}/approve`, { expectedActionHash: item.actionHash });
    assert.equal(r.status, 200, r.text); assert.equal(r.json.state, 'approved'); assert.equal(r.json.decidedBy, 'cc-approver');
    assert.equal(b.w.gw.getApproval(item.id).state, 'approved'); assert.equal(b.w.gw.getApproval(item.id).approvedBy, 'cc-approver');
    const done = await b.w.call('agent', 'social.post_publish', input, { approvalId: item.id });
    assert.deepEqual([done.ok, done.reasonCode], [true, 'APPROVED_EXECUTION']); assert.equal(b.w.adapter.callsTo('social.post_publish').length, 1);
    const again = await b.post(`/api/approvals/${item.id}/approve`, { expectedActionHash: item.actionHash }); assert.equal(again.status, 409, 'cannot decide twice');
    const aud = (await b.get('/api/audit?event=approval.granted')).json.items; assert.equal(aud.length, 1); assert.equal(aud[0].actorId, 'cc-approver');
    assert.equal((await b.get('/api/approvals?state=pending')).json.items.length, 0);
    assert.equal((await b.get('/api/audit/verify')).json.ok, true);
  } finally { await b.close(); }
});

test('hash mismatch is rejected: approval stays pending, nothing executes, edited payload cannot ride an old approval', async () => {
  const b = await boot();
  try {
    const call = await b.w.call('agent', 'social.post_publish', PUBLISH(1)); const id = call.approval.id;
    for (const bad of [{}, { expectedActionHash: 'abc' }, { expectedActionHash: '0'.repeat(64) }, { expectedActionHash: 'f'.repeat(64) }]) {
      const r = await b.post(`/api/approvals/${id}/approve`, bad); assert.ok([400, 409].includes(r.status), JSON.stringify(bad));
    }
    assert.equal((await b.post(`/api/approvals/${id}/approve`, { expectedActionHash: '0'.repeat(64) })).json.error, 'HASH_MISMATCH');
    assert.equal(b.w.gw.getApproval(id).state, 'pending'); assert.equal(b.w.adapter.calls.length, 0);
    // approve the real hash, then the agent edits the payload: the gateway itself refuses it (hash binding)
    assert.equal((await b.post(`/api/approvals/${id}/approve`, { expectedActionHash: call.approval.actionHash })).status, 200);
    const edited = await b.w.call('agent', 'social.post_publish', PUBLISH(1, { caption: 'edited after approval' }), { approvalId: id });
    assert.deepEqual([edited.ok, edited.reasonCode, edited.detail], [false, 'APPROVAL_INVALID', 'payload_mismatch']); assert.equal(b.w.adapter.calls.length, 0);
  } finally { await b.close(); }
});

test('reject records the reason; self-approval is refused by the gateway; unknown id is 404', async () => {
  const b = await boot();
  try {
    const c1 = await b.w.call('agent', 'social.post_publish', PUBLISH(1));
    const rej = await b.post(`/api/approvals/${c1.approval.id}/reject`, { expectedActionHash: c1.approval.actionHash, reason: 'wrong wording' });
    assert.equal(rej.status, 200); assert.equal(b.w.gw.getApproval(c1.approval.id).state, 'rejected');
    const item = (await b.get(`/api/approvals/${c1.approval.id}`)).json; assert.deepEqual([item.state, item.rejectReason], ['rejected', 'wrong wording']);
    const after = await b.w.call('agent', 'social.post_publish', PUBLISH(1), { approvalId: c1.approval.id }); assert.equal(after.reasonCode, 'APPROVAL_INVALID');

    const c2 = await b.w.call('agent', 'social.post_publish', PUBLISH(2));
    const self = await b.post(`/api/approvals/${c2.approval.id}/approve`, { expectedActionHash: c2.approval.actionHash }, 'self');
    assert.equal(self.status, 403); assert.match(self.json.message, /self_approval/); assert.equal(b.w.gw.getApproval(c2.approval.id).state, 'pending');
    assert.ok((await b.get('/api/audit?event=approval.denied')).json.items.some((e) => e.detail === 'self_approval'), 'denial is audited by the gateway');
    assert.equal((await b.post('/api/approvals/apr-99999/approve', { expectedActionHash: 'a'.repeat(64) })).status, 404);
  } finally { await b.close(); }
});

test('tenant scoping: a tenant-b user sees nothing of tenant-a and cannot decide its approvals', async () => {
  const b = await boot();
  try {
    const c = await b.w.call('agent', 'social.post_publish', PUBLISH(1));
    assert.equal((await b.get('/api/approvals', 'tenantB')).json.items.length, 0);
    assert.equal((await b.get(`/api/approvals/${c.approval.id}`, 'tenantB')).status, 404);
    assert.equal((await b.post(`/api/approvals/${c.approval.id}/approve`, { expectedActionHash: c.approval.actionHash }, 'tenantB')).status, 404);
    assert.equal((await b.get('/api/audit', 'tenantB')).json.items.length, 0);
    assert.equal((await b.get('/api/overview', 'tenantB')).json.pendingApprovals, 0);
    assert.equal((await b.get('/api/approvals', 'viewer')).json.items.length, 1);
  } finally { await b.close(); }
});

test('kill switch from the Control Center blocks the next tool invocation; confirmation required; audited; reversible', async () => {
  const b = await boot();
  try {
    assert.equal((await b.w.call('agent', 'pms.availability_search', READ)).ok, true);
    const body = { scope: 'tool', id: 'pms.availability_search', on: true };
    assert.equal((await b.post('/api/killswitch', body, 'operator')).status, 400, 'no confirmation');
    assert.equal((await b.post('/api/killswitch', { ...body, confirm: 'tool:other' }, 'operator')).status, 400, 'wrong confirmation');
    assert.equal((await b.w.call('agent', 'pms.availability_search', READ)).ok, true, 'still running');
    assert.equal((await b.post('/api/killswitch', { ...body, confirm: 'tool:pms.availability_search' }, 'operator')).status, 200);
    const blocked = await b.w.call('agent', 'pms.availability_search', READ);
    assert.deepEqual([blocked.ok, blocked.reasonCode], [false, 'KILL_SWITCH_ACTIVE']);
    assert.equal(b.w.adapter.callsTo('pms.availability_search').length, 2);
    const ks = (await b.get('/api/killswitch')).json; assert.deepEqual(ks.kill.map((k) => `${k.scope}:${k.id}`), ['tool:pms.availability_search']);
    assert.ok((await b.get('/api/audit?event=control.kill.set')).json.items.length === 1, 'switch is audited');
    assert.equal((await b.post('/api/killswitch', { ...body, on: false, confirm: 'tool:pms.availability_search' }, 'approver')).status, 200);
    assert.equal((await b.w.call('agent', 'pms.availability_search', READ)).ok, true);
    // agent pause + tenant switch
    assert.equal((await b.post('/api/agents/agent-1/pause', { confirm: 'agent:agent-1' }, 'operator')).status, 200);
    assert.equal((await b.w.call('agent', 'pms.availability_search', READ)).reasonCode, 'KILL_SWITCH_ACTIVE');
    assert.equal((await b.post('/api/agents/agent-1/resume', { confirm: 'agent:agent-1' }, 'approver')).status, 200);
    assert.equal((await b.post('/api/killswitch', { scope: 'tenant', id: A, on: true, confirm: `tenant:${A}` }, 'operator')).status, 200);
    assert.equal((await b.w.call('agent2', 'pms.availability_search', READ)).reasonCode, 'KILL_SWITCH_ACTIVE');
    assert.equal((await b.post('/api/killswitch', { scope: 'planet', id: 'x', on: true, confirm: 'planet:x' }, 'operator')).status, 400);
    assert.equal((await b.get('/api/audit/verify')).json.ok, true);
  } finally { await b.close(); }
});

test('own-gateway mode (no injected gateway): approvals made by another process are visible and decidable after the state files change', async () => {
  const { startControlCenter } = await import('../../packages/control-center/index.mjs');
  const { createGateway, FileStore, ConnectorRegistry } = await import('../../packages/policy-gateway/index.mjs');
  const { loadManifests, loadPolicies } = await import('../harness/fixtures.mjs');
  const { tmpWorkspace, TOK, req } = await import('./helpers.mjs');
  const path = await import('node:path');
  const ws = tmpWorkspace(); const stateDir = path.join(ws, '.eba', 'state');
  const scopes = [...new Set([...loadManifests().values()].flatMap((m) => m.scopes || []))].filter((s) => s !== 'approval.grant');
  const mk = () => createGateway({ manifests: loadManifests(), policies: loadPolicies(), connectors: new ConnectorRegistry().setDefault({ invoke: async () => ({ postId: 'P1', status: 'published' }) }), store: new FileStore({ dir: stateDir, fsync: false }) });
  const cc = await startControlCenter({ workspace: ws, token: TOK.approver });
  try {
    const runtime = mk(); const tok = runtime.issueToken({ tenantId: 't1', actorId: 'runtime-agent', role: 'marketing', scopes });
    const call = await runtime.invoke({ token: tok, toolId: 'social.post_publish', input: PUBLISH(1) }); runtime.close();
    const r = await req(cc, 'POST', `/api/approvals/${call.approval.id}/approve`, { token: TOK.approver, body: { expectedActionHash: call.approval.actionHash } });
    assert.equal(r.status, 200, r.text);
    const g2 = mk(); assert.equal(g2.getApproval(call.approval.id).state, 'approved'); assert.equal(g2.getApproval(call.approval.id).approvedBy, 'local-admin'); g2.close();
  } finally { await cc.close(); }
});

test('reject needs a reason (3+ chars); with a reason it is recorded and the card state flips', async () => {
  const b = await boot();
  try {
    const call = await b.w.call('agent', 'social.post_publish', PUBLISH(1)); const id = call.approval.id; const h = call.approval.actionHash;
    for (const reason of [undefined, '', '  ', 'ab']) { const r = await b.post(`/api/approvals/${id}/reject`, { expectedActionHash: h, reason }); assert.equal(r.status, 400); assert.equal(r.json.error, 'REASON_REQUIRED'); }
    assert.equal(b.w.gw.getApproval(id).state, 'pending');
    const ok = await b.post(`/api/approvals/${id}/reject`, { expectedActionHash: h, reason: 'sai noi dung' }); assert.equal(ok.status, 200, ok.text);
    const d = (await b.get(`/api/approvals/${id}`)).json; assert.equal(d.state, 'rejected'); assert.equal(d.rejectReason, 'sai noi dung');
    assert.equal((await b.get('/api/overview')).json.pendingApprovals, 0, 'overview count (nav badge source) refreshes');
  } finally { await b.close(); }
});
