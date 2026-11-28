import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createAdapter } from '../../connectors/providers/postiz/adapter.mjs';
import { runContractSuite, rejects } from './_suite.mjs';

const tenants = { 'tenant-a': { channels: { 'facebook-page-sim': { integrationId: 'int-fb-1', identifier: 'facebook' } } } };
const draft = { requestId: 'req-draft-01', channel: 'facebook-page-sim', caption: 'Chao mua dong' };
const POSTS = { method: 'POST', path: '/public/v1/posts' };

const { mk } = runContractSuite({
  id: 'postiz', tenants, createAdapter, notImplemented: ['social.post_publish'],
  probe: { tool: 'social.post_status', input: { postId: 'pz-post-2' }, match: { method: 'GET', path: '/public/v1/posts' } },
  reads: [
    { tool: 'social.post_status', input: { postId: 'pz-post-2' }, check: (o) => { assert.equal(o.status, 'published'); } },
    { tool: 'social.metrics_get', input: { postId: 'pz-post-2' }, check: (o) => { assert.equal(o.impressions, 200); assert.equal(o.clicks, 9); assert.ok(o.warnings.includes('ANALYTICS_RESPONSE_SHAPE_INFERRED')); } },
  ],
  paginationNote: 'GET /posts is date-window based; no cursor in canonical tools',
  writes: [{ prep: async () => ({ tool: 'social.draft_create', input: draft, writeMatch: POSTS }), mutate: (i) => ({ ...i, caption: 'khac' }) }],
});

describe('postiz specifics', () => {
  it('creates a DRAFT only (never schedule/now) with the mapped integration', async () => {
    const m = mk(); const o = await m.call('social.draft_create', draft);
    assert.equal(o.draftId, 'pz-post-1'); const b = m.transport.writeCalls[0].body;
    assert.equal(b.type, 'draft'); assert.equal(b.posts[0].integration.id, 'int-fb-1'); assert.equal(b.posts[0].settings.__type, 'facebook');
  });
  it('unmapped channel and media are refused; unknown post is NOT_FOUND', async () => {
    const m = mk();
    await rejects(m.call('social.draft_create', { ...draft, requestId: 'req-draft-02', channel: 'zalo-oa-sim' }), 'VALIDATION', 'CHANNEL_NOT_MAPPED');
    await rejects(m.call('social.draft_create', { ...draft, requestId: 'req-draft-03', mediaRefs: ['m1'] }), 'VALIDATION', 'MEDIA_NOT_SUPPORTED');
    await rejects(m.call('social.post_status', { postId: 'nope' }), 'PERMANENT', 'NOT_FOUND');
  });
  it('inconclusive reconcile after UNKNOWN_OUTCOME stays UNKNOWN_OUTCOME (no blind re-create)', async () => {
    const m = mk(); m.transport.inject(POSTS, { fault: 'timeout' });
    await rejects(m.call('social.draft_create', draft), 'UNKNOWN_OUTCOME');
    m.transport.inject({ method: 'GET', path: '/public/v1/posts' }, { status: 200, body: { posts: [] } });
    await rejects(m.call('social.draft_create', draft), 'UNKNOWN_OUTCOME', 'RECONCILE_INCONCLUSIVE');
    assert.equal(m.transport.writeCalls.length, 1);
  });
  it('reconcile finds the earlier draft', async () => {
    const m = mk(); m.transport.inject(POSTS, { fault: 'timeout' });
    await rejects(m.call('social.draft_create', draft), 'UNKNOWN_OUTCOME');
    const o = await m.call('social.draft_create', draft); assert.equal(o.draftId, 'pz-post-1'); assert.equal(o.reconciled, true); assert.equal(m.transport.writeCalls.length, 1);
  });
});
