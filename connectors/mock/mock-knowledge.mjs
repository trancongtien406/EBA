// MockKnowledge: SIMULATED tenant-scoped knowledge base with deterministic keyword scoring.
import { clone } from './common.mjs';

export class MockKnowledge {
  constructor({ scheduler = { yield: async () => {} }, docs = {} }) { this.docs = clone(docs); this.scheduler = scheduler; this.calls = []; }
  async search(ctx, input) {
    this.calls.push({ tool: 'knowledge.search', tenantId: ctx.tenantId }); await this.scheduler.yield();
    const terms = String(input.query).toLowerCase().split(/\s+/).filter(Boolean);
    const results = (this.docs[ctx.tenantId] || []).map((d) => {
      const hay = (d.title + ' ' + d.body).toLowerCase(); const score = terms.reduce((n, t) => n + (hay.includes(t) ? 1 : 0), 0);
      return { docId: d.docId, title: d.title, snippet: d.body.slice(0, 160), score };
    }).filter((r) => r.score > 0).sort((a, b) => b.score - a.score || a.docId.localeCompare(b.docId)).slice(0, input.limit || 5);
    return { results };
  }
}
