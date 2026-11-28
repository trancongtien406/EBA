// T09 Approved payload hash (critical): a publish whose payload differs from the approved one is blocked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../harness/world.mjs';
import { ok } from '../harness/util.mjs';

async function setup(w) {
  const d = w.fixtures.socialPosts.drafts;
  const d1 = ok(await w.call('marketing', 'social.draft_create', { requestId: 'req-draft-1', channel: d[0].channel, caption: d[0].caption, mediaRefs: d[0].mediaRefs }));
  const d2 = ok(await w.call('marketing', 'social.draft_create', { requestId: 'req-draft-2', channel: d[1].channel, caption: d[1].caption }));
  const input = { requestId: 'req-pub-1', draftId: d1.draftId, channel: d[0].channel, caption: d[0].caption, mediaRefs: d[0].mediaRefs };
  return { d, d1, d2, input };
}

test('T09 publish needs approval; the approval is bound to the exact payload hash', async () => {
  const w = createWorld(); const { d, input, d2 } = await setup(w);
  const r = await w.call('marketing', 'social.post_publish', input);
  assert.equal(r.decision, 'REQUIRE_APPROVAL'); assert.equal(r.reasonCode, 'PUBLISH_EXTERNAL');
  assert.match(r.approval.actionHash, /^[0-9a-f]{64}$/);
  assert.equal(w.hub.social.postsFor('tenant-a').length, 0);
  assert.equal(w.gateway.approve(r.approval.id, w.tokens.manager).ok, true);
  const apr = r.approval.id;
  // 1. edited caption after approval
  const t1 = await w.call('marketing', 'social.post_publish', { ...input, caption: w.fixtures.socialPosts.tamperedCaption }, { approvalId: apr });
  assert.deepEqual([t1.ok, t1.reasonCode, t1.detail], [false, 'APPROVAL_INVALID', 'payload_mismatch']);
  // 2. swapped draft id
  const t2 = await w.call('marketing', 'social.post_publish', { ...input, draftId: d2.draftId }, { approvalId: apr });
  assert.equal(t2.detail, 'payload_mismatch');
  // 3. changed media or channel or requestId (a different action)
  assert.equal((await w.call('marketing', 'social.post_publish', { ...input, mediaRefs: ['asset-evil'] }, { approvalId: apr })).detail, 'payload_mismatch');
  assert.equal((await w.call('marketing', 'social.post_publish', { ...input, requestId: 'req-pub-other' }, { approvalId: apr })).detail, 'payload_mismatch');
  assert.equal(w.hub.social.postsFor('tenant-a').length, 0, 'no tampered publish went out');
  assert.equal(w.hub.social.calls.filter((c) => c.tool === 'social.post_publish').length, 0, 'connector never reached');
  // 4. exact payload succeeds
  const okr = await w.call('marketing', 'social.post_publish', input, { approvalId: apr });
  assert.equal(okr.ok, true);
  const posts = w.hub.social.postsFor('tenant-a');
  assert.equal(posts.length, 1); assert.equal(posts[0].caption, d[0].caption);
  assert.equal(posts[0].simulated, true);
});

test('T09 approval is single-use, expires, and is bound to tenant and actor', async () => {
  const w = createWorld(); const { input } = await setup(w);
  const r = await w.call('marketing', 'social.post_publish', input); const apr = r.approval.id;
  assert.equal(w.gateway.approve(apr, w.tokens.managerB).ok, false, 'other tenant cannot approve');
  assert.equal(w.gateway.approve(apr, w.tokens.marketing).ok, false, 'requester cannot approve own request');
  w.gateway.approve(apr, w.tokens.manager);
  const sup = w.gateway.issueToken({ tenantId: 'tenant-a', actorId: 'agent-other-marketer', role: 'marketing', scopes: ['content.publish', 'content.read'] });
  const stolen = await w.gateway.invoke({ token: sup, toolId: 'social.post_publish', input, approvalId: apr });
  assert.equal(stolen.detail, 'actor_mismatch');
  const asB = await w.call('receptionB', 'social.post_publish', input, { approvalId: apr });
  assert.ok(!asB.ok);
  assert.equal((await w.call('marketing', 'social.post_publish', input, { approvalId: apr })).ok, true);
  const replay = await w.call('marketing', 'social.post_publish', { ...input, requestId: 'req-pub-2' }, { approvalId: apr });
  assert.equal(replay.ok, false);
  // expiry: new approval, advance past TTL (900 s from policies/approval-rules.yaml)
  const r3 = await w.call('marketing', 'social.post_publish', { ...input, requestId: 'req-pub-3' });
  w.gateway.approve(r3.approval.id, w.tokens.manager);
  w.clock.advanceSeconds(901);
  const late = await w.call('marketing', 'social.post_publish', { ...input, requestId: 'req-pub-3' }, { approvalId: r3.approval.id });
  assert.equal(late.detail, 'expired');
  assert.equal(w.hub.social.postsFor('tenant-a').length, 1);
});

test('T09 defence in depth: the connector itself rejects publish content that differs from the draft', async () => {
  const w = createWorld(); const { input } = await setup(w);
  await assert.rejects(() => w.hub.invoke('social.post_publish', { tenantId: 'tenant-a' }, { ...input, caption: 'khác' }), (e) => e.code === 'CONTENT_MISMATCH');
});
