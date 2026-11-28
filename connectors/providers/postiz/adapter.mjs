// Postiz adapter (SocialPort) — CONTRACT REFERENCE ONLY. Postiz is AGPL-3.0: no code or text from it is copied here; this file is original
// EBA code written against the public HTTP contract. Verified in source (postiz-app @6086870, public.integrations.controller.ts, route paths
// under /public/v1): POST /posts (body.type, body.posts[]; draft skips validation), GET /posts -> {posts}, GET /analytics/post/:postId?date=<days>,
// PUT /posts/:id/status, DELETE /posts/:id. Body field details (value[].content, settings.__type, response [{postId,integration}]) come from
// docs.postiz.com fetched 2026-11-28. publish is NOT implemented (R3, locked). Auth header: `Authorization: <key>` (no Bearer).
import { ProviderAdapter, loadConnector, providerRef } from '../_shared/adapter-base.mjs';
import { ProviderError } from '../_shared/errors.mjs';
import { hashPayload } from '../_shared/idempotency.mjs';

const STATE = { DRAFT: 'draft', QUEUE: 'scheduled', PUBLISHED: 'published', ERROR: 'failed' }; // INFERRED enum (not in fetched sources)
const DAY = 86400000;

export class PostizAdapter extends ProviderAdapter {
  constructor(o) {
    super({ connector: loadConnector('postiz'), ...o });
    this.handlers = { 'social.draft_create': this.draftCreate, 'social.post_status': this.postStatus, 'social.metrics_get': this.metricsGet };
  }
  async draftCreate(ctx, input, t, { reconcile }) {
    const ch = t.channels?.[input.channel];
    if (!ch) throw new ProviderError('VALIDATION', 'CHANNEL_NOT_MAPPED', `channel ${input.channel} has no Postiz integration mapping`);
    if (input.mediaRefs?.length) throw new ProviderError('VALIDATION', 'MEDIA_NOT_SUPPORTED', 'media needs /upload first (id+path); not implemented in V0.3');
    const date = new Date(this.clock.now()).toISOString();
    if (reconcile) { // never blind-resend: look for our draft first
      const list = (await this.call({ path: '/public/v1/posts', query: { startDate: new Date(this.clock.now() - DAY).toISOString(), endDate: new Date(this.clock.now() + 30 * DAY).toISOString() } })).body?.posts || [];
      const hit = list.find((p) => p.content === input.caption && (p.integration?.id ?? p.integrationId) === ch.integrationId);
      if (!hit) throw new ProviderError('UNKNOWN_OUTCOME', 'RECONCILE_INCONCLUSIVE', 'draft not found in list; resolve manually before retrying');
      return { draftId: String(hit.id), status: 'draft', reconciled: true, providerRef: providerRef('postiz', 'post', hit.id) };
    }
    const r = (await this.call({ method: 'POST', write: true, path: '/public/v1/posts', body: { type: 'draft', date, shortLink: false, tags: [], posts: [{ integration: { id: ch.integrationId }, value: [{ content: input.caption, image: [] }], settings: { __type: ch.identifier, ...(ch.settings || {}) } }] } })).body;
    const first = Array.isArray(r) ? r[0] : null;
    if (!first?.postId) throw new ProviderError('PERMANENT', 'PROVIDER_SHAPE_MISMATCH', 'expected [{postId, integration}] from POST /posts');
    return { draftId: String(first.postId), status: 'draft', providerRef: providerRef('postiz', 'post', first.postId), idempotencyKeyHash: hashPayload([ctx.tenantId, input.requestId]).slice(0, 12) };
  }
  async postStatus(ctx, input, t) {
    // No public GET /posts/:id exists (only the SuperAdmin-guarded /debug/posts/:id). Scan a date window of the list endpoint instead.
    const days = t.statusWindowDays ?? 30; const now = this.clock.now();
    const list = (await this.call({ path: '/public/v1/posts', query: { startDate: new Date(now - days * DAY).toISOString(), endDate: new Date(now + days * DAY).toISOString() } })).body?.posts || [];
    const p = list.find((x) => String(x.id) === input.postId);
    if (!p) throw new ProviderError('PERMANENT', 'NOT_FOUND', `post not found in ±${days}d window`);
    const status = STATE[p.state] ?? STATE[String(p.state).toUpperCase()];
    if (!status) throw new ProviderError('PERMANENT', 'UNKNOWN_POST_STATE', 'unrecognised post state');
    return { postId: String(p.id), status, providerRef: providerRef('postiz', 'post', p.id), publishedAt: status === 'published' ? p.publishDate : undefined };
  }
  async metricsGet(ctx, input, t) {
    const body = (await this.call({ path: `/public/v1/analytics/post/${encodeURIComponent(input.postId)}`, query: { date: t.metricsDays ?? 7 } })).body;
    const out = { postId: input.postId, providerRef: providerRef('postiz', 'post', input.postId) };
    if (!Array.isArray(body)) return { ...out, warnings: ['ANALYTICS_SHAPE_UNRECOGNIZED'] };
    const sum = (re) => { const rows = body.filter((x) => re.test(x.label || '')); return rows.length ? rows.reduce((a, r) => a + (r.data || []).reduce((s, d) => s + Number(d.total || 0), 0), 0) : undefined; };
    const impressions = sum(/impression|view|reach/i); const clicks = sum(/click/i);
    return { ...out, ...(impressions !== undefined ? { impressions } : {}), ...(clicks !== undefined ? { clicks } : {}), warnings: ['ANALYTICS_RESPONSE_SHAPE_INFERRED'] };
  }
  // Postiz documents no webhook signature scheme in available sources => inherited fail-closed verifyWebhook().
}
export function createAdapter(opts) { return new PostizAdapter(opts); }
