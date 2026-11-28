// Twenty CRM adapter (CrmPort) — DRAFT. Source evidence is ONLY twenty/CLAUDE.md @037adf0 (monorepo conventions; no API surface).
// EVERY endpoint/body/envelope below is INFERRED from general knowledge of Twenty's REST API (/rest/people, /rest/opportunities,
// {data:{createPerson:{...}}} envelopes) and is NOT verified in sources or fetched docs. status: draft; evidence E0.
// Requires per-tenant field mapping because externalRef/stage are custom-field decisions the workspace owner must make.
import { ProviderAdapter, loadConnector, providerRef } from '../_shared/adapter-base.mjs';
import { ProviderError } from '../_shared/errors.mjs';
import { hashPayload } from '../_shared/idempotency.mjs';

const pick = (b, ...keys) => { for (const k of keys) if (b?.data?.[k]) return b.data[k]; return b?.data ?? b; };
export class TwentyAdapter extends ProviderAdapter {
  constructor(o) {
    super({ connector: loadConnector('twenty'), ...o });
    this.handlers = { 'crm.contact_upsert': this.contactUpsert, 'crm.lead_create': this.leadCreate, 'crm.lead_update_stage': this.leadUpdateStage };
  }
  _need(t, ...k) { for (const x of k) if (!t[x]) throw new ProviderError('POLICY_DENIED', 'TENANT_FIELD_MAP_MISSING', `tenant mapping lacks "${x}" (custom field names are workspace-specific)`); }
  _stageOut(t, v) { return Object.entries(t.stageMap).find(([, p]) => p === v)?.[0] ?? String(v).toLowerCase(); }

  async contactUpsert(ctx, input, t) {
    this._need(t, 'externalRefField');
    const found = (await this.call({ path: '/rest/people', query: { filter: `${t.externalRefField}[eq]:${input.externalRef}`, limit: 2 } })).body;
    const rows = found?.data?.people ?? [];
    if (rows.length > 1) throw new ProviderError('VALIDATION', 'AMBIGUOUS_EXTERNAL_REF', 'more than one person has this externalRef; refusing to merge');
    const [first, ...rest] = String(input.displayName || '').trim().split(/\s+/);
    const body = { [t.externalRefField]: input.externalRef, ...(input.displayName ? { name: { firstName: first, lastName: rest.join(' ') } } : {}), ...(input.email ? { emails: { primaryEmail: input.email } } : {}), ...(input.phone ? { phones: { primaryPhoneNumber: input.phone } } : {}) };
    if (rows[0]) {
      const r = pick((await this.call({ method: 'PATCH', write: true, path: `/rest/people/${rows[0].id}`, body })).body, 'updatePerson');
      return { contactId: String(r.id ?? rows[0].id), created: false, providerRef: providerRef('twenty', 'person', r.id ?? rows[0].id) };
    }
    const r = pick((await this.call({ method: 'POST', write: true, path: '/rest/people', body })).body, 'createPerson');
    return { contactId: String(r.id), created: true, providerRef: providerRef('twenty', 'person', r.id) };
  }
  async leadCreate(ctx, input, t) {
    this._need(t, 'stageField', 'stageMap');
    const r = pick((await this.call({ method: 'POST', write: true, path: '/rest/opportunities', body: { name: `${input.source}:${hashPayload([ctx.tenantId, input.requestId]).slice(0, 8)}`, pointOfContactId: input.contactId, [t.stageField]: t.stageMap.new } })).body, 'createOpportunity');
    return { leadId: String(r.id), stage: 'new', providerRef: providerRef('twenty', 'opportunity', r.id) };
  }
  async leadUpdateStage(ctx, input, t) {
    this._need(t, 'stageField', 'stageMap');
    if (!t.stageMap[input.stage]) throw new ProviderError('VALIDATION', 'STAGE_NOT_MAPPED', `no Twenty stage mapped for ${input.stage}`);
    const r = pick((await this.call({ method: 'PATCH', write: true, path: `/rest/opportunities/${encodeURIComponent(input.leadId)}`, body: { [t.stageField]: t.stageMap[input.stage] } })).body, 'updateOpportunity');
    return { leadId: String(r.id ?? input.leadId), stage: this._stageOut(t, r[t.stageField] ?? t.stageMap[input.stage]), providerRef: providerRef('twenty', 'opportunity', r.id ?? input.leadId) };
  }
  // Webhook signature scheme: not verified in any available source => inherited fail-closed verifyWebhook().
}
export function createAdapter(opts) { return new TwentyAdapter(opts); }
