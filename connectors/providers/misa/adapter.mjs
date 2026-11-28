// misa adapter (AccountingPort, READ-ONLY). MISA developer docs were NOT readable (JS portal) -> endpoints are placeholders that a human
// must fill from partner documentation. Nothing here claims real MISA endpoint paths. Status: draft.
import { ConnectorError, TokenManager, requestWithRetry, buildUrl, assertNotLive, makeAudit, notImplemented } from '../_vn/transport.mjs';
export const PROVIDER = 'misa';
export function createMisaAdapter({ transport, clock, config = {}, tokens = {}, mode = 'recorded', sleep, audit = makeAudit() }) {
  assertNotLive(mode, PROVIDER);
  const need = (k) => { if (!config[k]) throw new ConnectorError('NOT_IMPLEMENTED', `misa: config.${k} missing (partner documentation required)`, { provider: PROVIDER }); return config[k]; };
  const tm = new TokenManager({ provider: PROVIDER, clock, state: tokens, refresh: async () => {
    const res = await requestWithRetry(transport, 'POST', buildUrl(need('baseUrl'), need('tokenPath')), { headers: { 'content-type': 'application/json' },
      body: { app_id: config.appId, access_code: config.accessCode, org_company_code: config.orgCompanyCode } }, { provider: PROVIDER, sleep, mode: 'write' });
    return { accessToken: res.body?.Data?.access_token ?? res.body?.access_token, expiresInSec: Number(res.body?.Data?.expires_in ?? res.body?.expires_in ?? 3600) };
  } });
  async function read(pathKey, query) {
    const token = await tm.get();
    const res = await requestWithRetry(transport, 'GET', buildUrl(need('baseUrl'), need(pathKey), query), { headers: { authorization: `Bearer ${token}` } }, { provider: PROVIDER, sleep, mode: 'read' });
    return res.body;
  }
  const tools = { 'crm.contact_upsert': notImplemented(PROVIDER, 'crm.contact_upsert', 'is not offered (read-only accounting connector; placeholder for catalog validity)') };
  const proposed = {
    async 'accounting.invoice_list'(ctx, q = {}) { return { invoices: (await read('invoicesPath', q)).Data ?? [] }; },
    async 'accounting.voucher_list'(ctx, q = {}) { return { vouchers: (await read('vouchersPath', q)).Data ?? [] }; },
    'accounting.voucher_post': notImplemented(PROVIDER, 'accounting.voucher_post', 'is LOCKED (write)'),
  };
  return { providerId: PROVIDER, tools, proposed, tokenManager: tm, audit };
}
