import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createAdapter } from '../../connectors/providers/twenty/adapter.mjs';
import { runContractSuite, rejects } from './_suite.mjs';

const tenants = { 'tenant-a': { externalRefField: 'externalRef', stageField: 'stage', stageMap: { new: 'NEW', qualified: 'QUALIFIED', quoted: 'QUOTED', won: 'WON', lost: 'LOST' } }, 'tenant-b': {} };
const up = { requestId: 'req-up-0001', externalRef: 'ext-new', displayName: 'Khach Mo Phong' };

const { mk, ctx } = runContractSuite({
  id: 'twenty', tenants, createAdapter,
  probe: { tool: 'crm.contact_upsert', input: up, match: { method: 'GET', path: '/rest/people' } },
  reads: [], paginationNote: 'no read tools mapped; all Twenty shapes are inferred (draft)',
  writes: [
    { prep: async () => ({ tool: 'crm.contact_upsert', input: up, writeMatch: { method: 'POST', path: '/rest/people' } }), mutate: (i) => ({ ...i, displayName: 'Khac' }) },
    { prep: async () => ({ tool: 'crm.lead_create', input: { requestId: 'req-lead-001', contactId: 'p-2', source: 'zalo' }, writeMatch: { method: 'POST', path: '/rest/opportunities' } }), mutate: (i) => ({ ...i, source: 'web' }) },
    { prep: async () => ({ tool: 'crm.lead_update_stage', input: { requestId: 'req-stage-01', leadId: 'o-1', stage: 'qualified' }, writeMatch: { method: 'PATCH', path: '/rest/opportunities/o-1' } }), mutate: (i) => ({ ...i, stage: 'won' }) },
  ],
});

describe('twenty specifics (draft / inferred)', () => {
  it('upsert: existing externalRef is updated, new one created; ambiguity refused', async () => {
    const m = mk(); const a = await m.call('crm.contact_upsert', { ...up, requestId: 'req-up-0002', externalRef: 'ext-old' }); assert.deepEqual([a.contactId, a.created], ['p-1', false]);
    const b = await m.call('crm.contact_upsert', up); assert.deepEqual([b.contactId, b.created], ['p-2', true]);
    const m2 = mk(); m2.transport.inject({ method: 'GET', path: '/rest/people' }, { status: 200, body: { data: { people: [{ id: 'a' }, { id: 'b' }] } } });
    await rejects(m2.call('crm.contact_upsert', up), 'VALIDATION', 'AMBIGUOUS_EXTERNAL_REF');
  });
  it('refuses without a workspace field mapping (custom fields are workspace decisions)', async () => {
    const m = mk(); await rejects(m.adapter.invoke('crm.contact_upsert', { ...ctx, tenantId: 'tenant-b' }, up), 'POLICY_DENIED', 'TENANT_FIELD_MAP_MISSING');
  });
  it('stage maps back to canonical value', async () => {
    const m = mk(); const o = await m.call('crm.lead_update_stage', { requestId: 'req-stage-02', leadId: 'o-1', stage: 'qualified' }); assert.equal(o.stage, 'qualified');
  });
});
