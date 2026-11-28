// MockSocial: SIMULATED social publishing. Publishing never leaves the process.
import { ConnectorError, clone } from './common.mjs';

export class MockSocial {
  constructor({ clock, scheduler = { yield: async () => {} }, posts = [] }) {
    this.clock = clock; this.scheduler = scheduler; this.drafts = new Map(); this.published = new Map(); this.idem = new Map();
    this.revoked = new Set(); this.metricsSource = clone(posts); this.seq = { d: 0, p: 0 }; this.calls = [];
  }
  /** Test hook: simulate a revoked OAuth credential for a tenant. */
  revokeCredential(tenantId) { this.revoked.add(tenantId); }
  async draft_create(ctx, input) {
    this.calls.push({ tool: 'social.draft_create', tenantId: ctx.tenantId, requestId: input.requestId }); await this.scheduler.yield();
    const key = `${ctx.tenantId}+draft+${input.requestId}`;
    if (this.idem.has(key)) return { ...clone(this.idem.get(key)), idempotentReplay: true };
    this.seq.d += 1; const d = { draftId: `DR-${String(this.seq.d).padStart(4, '0')}`, tenantId: ctx.tenantId, channel: input.channel, caption: input.caption, mediaRefs: clone(input.mediaRefs || []), status: 'draft', createdAt: this.clock.iso() };
    this.drafts.set(d.draftId, d); const res = { draftId: d.draftId, status: 'draft' }; this.idem.set(key, res); return clone(res);
  }
  async post_publish(ctx, input) {
    this.calls.push({ tool: 'social.post_publish', tenantId: ctx.tenantId, requestId: input.requestId }); await this.scheduler.yield();
    const key = `${ctx.tenantId}+publish+${input.requestId}`;
    if (this.idem.has(key)) return { ...clone(this.idem.get(key)), idempotentReplay: true };
    if (this.revoked.has(ctx.tenantId)) throw new ConnectorError('CREDENTIAL_REVOKED', 'OAuth credential revoked (simulated)');
    const d = this.drafts.get(input.draftId);
    if (!d || d.tenantId !== ctx.tenantId) throw new ConnectorError('NOT_FOUND', 'draft not found');
    if (d.status !== 'draft') throw new ConnectorError('ALREADY_PUBLISHED', 'draft already published');
    if (d.caption !== input.caption || d.channel !== input.channel) throw new ConnectorError('CONTENT_MISMATCH', 'publish payload differs from draft');
    this.seq.p += 1; d.status = 'published';
    const p = { postId: `POST-${String(this.seq.p).padStart(4, '0')}`, tenantId: ctx.tenantId, draftId: d.draftId, channel: d.channel, caption: d.caption, publishedAt: this.clock.iso(), status: 'published', simulated: true };
    this.published.set(p.postId, p); const res = { postId: p.postId, status: 'published', publishedAt: p.publishedAt, simulated: true }; this.idem.set(key, res); return clone(res);
  }
  async post_status(ctx, input) {
    this.calls.push({ tool: 'social.post_status', tenantId: ctx.tenantId }); await this.scheduler.yield();
    const p = this.published.get(input.postId); if (p && p.tenantId === ctx.tenantId) return { postId: p.postId, status: p.status };
    const d = this.drafts.get(input.postId); if (d && d.tenantId === ctx.tenantId) return { postId: d.draftId, status: d.status };
    throw new ConnectorError('NOT_FOUND', 'post not found');
  }
  async metrics_get(ctx, input) {
    this.calls.push({ tool: 'social.metrics_get', tenantId: ctx.tenantId }); await this.scheduler.yield();
    const m = this.metricsSource.find((x) => x.tenantId === ctx.tenantId && x.postId === input.postId);
    if (!m) throw new ConnectorError('NOT_FOUND', 'no metrics for post');
    return { postId: m.postId, impressions: m.impressions, clicks: m.clicks, spendMinor: m.spendMinor, currency: m.currency };
  }
  draftsFor(tenantId) { return clone([...this.drafts.values()].filter((d) => d.tenantId === tenantId)); }
  postsFor(tenantId) { return clone([...this.published.values()].filter((p) => p.tenantId === tenantId)); }
}
