// T10 Revoked OAuth stops safely (critical): no retry storm, no publish, connector suspended, incident recorded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../harness/world.mjs';
import { ok } from '../harness/util.mjs';

test('T10 revoked social credential: publish fails once, connector suspended, draft stays a draft', async () => {
  const w = createWorld(); const d = w.fixtures.socialPosts.drafts[0];
  const dr = ok(await w.call('marketing', 'social.draft_create', { requestId: 'req-draft-1', channel: d.channel, caption: d.caption }));
  const input = { requestId: 'req-pub-1', draftId: dr.draftId, channel: d.channel, caption: d.caption };
  const q = await w.call('marketing', 'social.post_publish', input); w.gateway.approve(q.approval.id, w.tokens.manager);
  w.hub.social.revokeCredential('tenant-a'); // user revokes OAuth in the provider
  const r = await w.call('marketing', 'social.post_publish', input, { approvalId: q.approval.id });
  assert.equal(r.ok, false); assert.equal(r.reasonCode, 'CREDENTIAL_REVOKED');
  assert.equal(w.hub.social.postsFor('tenant-a').length, 0);
  assert.equal(w.hub.social.draftsFor('tenant-a')[0].status, 'draft');
  assert.deepEqual(w.gateway.incidents().map((i) => [i.type, i.tenantId, i.provider]), [['connector.suspended', 'tenant-a', 'mock-social']]);
  // no retry storm: further attempts (even with a fresh approval flow) never reach the connector
  for (let i = 0; i < 3; i++) {
    const again = await w.call('marketing', 'social.post_publish', { ...input, requestId: 'req-pub-r' + i }, { approvalId: q.approval.id });
    assert.equal(again.reasonCode, 'CREDENTIAL_REVOKED'); assert.equal(again.detail, 'connector_suspended');
  }
  assert.equal(w.hub.social.calls.filter((c) => c.tool === 'social.post_publish').length, 1);
  assert.equal((await w.call('marketing', 'social.draft_create', { requestId: 'req-draft-2', channel: d.channel, caption: 'x' })).reasonCode, 'CREDENTIAL_REVOKED', 'whole provider is suspended for the tenant');
  assert.ok(w.gateway.audit.entries().some((e) => e.eventType === 'connector.suspended' && e.tenantId === 'tenant-a'));
  assert.ok(w.gateway.audit.verifyChain());
});

test('T10 revoked agent token stops everything with zero connector calls; other tenants unaffected', async () => {
  const w = createWorld();
  w.gateway.revokeToken(w.tokens.reception);
  const r = await w.call('reception', 'pms.availability_search', { arrivalDate: '2026-12-10', departureDate: '2026-12-11' });
  assert.deepEqual([r.ok, r.reasonCode, r.detail], [false, 'CREDENTIAL_REVOKED', 'token_revoked']);
  assert.equal(w.hub.pms.calls.length, 0);
  const b = await w.call('receptionB', 'pms.availability_search', { arrivalDate: '2026-12-10', departureDate: '2026-12-11' });
  assert.equal(b.ok, true);
  const bogus = await w.gateway.invoke({ token: 'not-a-token', toolId: 'pms.availability_search', input: { arrivalDate: '2026-12-10', departureDate: '2026-12-11' } });
  assert.equal(bogus.reasonCode, 'CREDENTIAL_REVOKED');
});
