// kiotviet adapter (PosPort / PMS-lite). Retail API (OAuth2 client-credentials) + Hotel API (PublicApiKey header).
// RECORDED/SANDBOX only; all writes locked. Response field names are partly INFERRED (see README).
import { ConnectorError, TokenManager, requestWithRetry, buildUrl, formEncode, hmacHex, safeEqual, assertNotLive, makeAudit, notImplemented } from '../_vn/transport.mjs';

export const PROVIDER = 'kiotviet';
export const TOKEN_URL = 'https://id.kiotviet.vn/connect/token';
export const RETAIL_BASE = 'https://public.kiotapi.com';
export const HOTEL_BASE = 'https://api-integration-hotel.kiotviet.vn';
export const RETAIL_GET_LIMIT_PER_HOUR = 5000;

const mapper = { body: (b, status) => ([400, 422].includes(status) && b?.responseStatus?.errorCode ? { code: 'INVALID_REQUEST', providerCode: b.responseStatus.errorCode, message: `kiotviet: ${b.responseStatus.message ?? ''}` } : null) };

export function createKiotVietAdapter({ transport, clock, config, tokens = {}, mode = 'recorded', sleep, audit = makeAudit() }) {
  assertNotLive(mode, PROVIDER);
  const { clientId, clientSecret, retailer, hotelApiKey, webhookSecret, webhookSecretEncoding = 'raw' } = config;
  const tm = new TokenManager({
    provider: PROVIDER, clock, state: tokens,
    refresh: async () => { // client_credentials: "refresh" = request a new token (no refresh_token)
      const res = await requestWithRetry(transport, 'POST', TOKEN_URL, {
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: formEncode({ scopes: 'PublicApi.Access', grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }),
      }, { provider: PROVIDER, mapper, sleep, mode: 'write' });
      return { accessToken: res.body.access_token, expiresInSec: Number(res.body.expires_in) };
    },
  });
  const retryLog = [];

  async function retail(path, query = {}) {
    for (let pass = 0; pass < 2; pass++) {
      const token = await tm.get();
      try {
        const res = await requestWithRetry(transport, 'GET', buildUrl(RETAIL_BASE, path, query), { headers: { Retailer: retailer, Authorization: `Bearer ${token}` } },
          { provider: PROVIDER, mapper, sleep, mode: 'read', onRetry: (r) => retryLog.push(r) });
        return res.body;
      } catch (e) { if (e.code === 'AUTH_EXPIRED' && pass === 0) { tm.invalidate(); continue; } throw e; }
    }
  }
  async function hotel(path, query = {}) {
    const res = await requestWithRetry(transport, 'GET', buildUrl(HOTEL_BASE, path, query), { headers: { PublicApiKey: hotelApiKey, Accept: 'application/json' } },
      { provider: PROVIDER, mapper, sleep, mode: 'read', onRetry: (r) => retryLog.push(r) });
    return res.body;
  }
  /** Walks currentItem/pageSize (max 100) until `total` reached. */
  async function* paginate(path, query = {}, pageSize = 100) {
    let currentItem = 0;
    for (;;) {
      const b = await retail(path, { ...query, pageSize, currentItem });
      const rows = b.data ?? []; yield* rows; currentItem += rows.length;
      if (!rows.length || currentItem >= (b.total ?? currentItem)) return;
    }
  }

  /** X-Hub-Signature = HMAC-SHA256(secret, rawBody). Hex/prefix and key encoding are INFERRED (docs excerpt silent). 401 on mismatch. */
  function verifyWebhook({ headers = {}, rawBody }) {
    const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    const key = webhookSecretEncoding === 'base64decoded' ? Buffer.from(webhookSecret, 'base64') : webhookSecret;
    const got = String(h['x-hub-signature'] ?? '').replace(/^sha256=/, '');
    if (!got || !safeEqual(got, hmacHex(key, rawBody))) throw new ConnectorError('WEBHOOK_SIGNATURE_INVALID', 'kiotviet webhook signature mismatch', { httpStatus: 401 });
    return JSON.parse(rawBody);
  }

  const tools = {
    // Hotel API: room classes with availability for a date range.
    async 'pms.availability_search'(ctx, input) {
      const b = await hotel('/public/room-class', { startDate: input.arrivalDate, endDate: input.departureDate, pageIndex: 0, pageSize: 100 });
      const options = (b.data ?? []).map((r) => ({ roomType: String(r.code ?? r.id).toUpperCase().replace(/[^A-Z]/g, '').slice(0, 6) || 'ROOM', name: r.name, availableUnits: Number(r.availableRoom ?? r.totalRoom ?? 0), nightlyRateMinor: Math.round(Number(r.price ?? 0)) }));
      return { propertyId: String(retailer ?? 'kiotviet-hotel'), currency: 'VND', options: input.roomType ? options.filter((o) => o.roomType === input.roomType) : options };
    },
    async 'pms.reservation_get'(ctx, input) {
      if (!input.reservationId) throw new ConnectorError('INVALID_REQUEST', 'reservationId (booking code) required', { provider: PROVIDER });
      const b = await hotel('/public/order', { code: input.reservationId });
      const o = b.data ?? b; if (!o || !(o.code ?? o.uuid)) throw new ConnectorError('NOT_FOUND', 'booking not found', { provider: PROVIDER });
      return { reservationId: o.code ?? o.uuid, status: mapStatus(o.status), totalMinor: Math.round(Number(o.total ?? 0)), currency: 'VND' };
    },
  };
  tools['pms.reservation_create'] = notImplemented(PROVIDER, 'pms.reservation_create (POST /public/order)', 'is locked in recorded mode');

  /** proposed-tools (pos.*): Retail API reads. Not in connectors/manifests. */
  const proposed = {
    async 'pos.product_list'(ctx, { name, includeInventory = true, lastModifiedFrom } = {}) { const rows = []; for await (const r of paginate('/products', { name, includeInventory, lastModifiedFrom })) rows.push(r); return { products: rows }; },
    async 'pos.inventory_get'(ctx, { branchIds, lastModifiedFrom } = {}) { const rows = []; for await (const r of paginate('/productOnHands', { branchIds, lastModifiedFrom })) rows.push(r); return { onHands: rows }; },
    async 'pos.invoice_list'(ctx, { fromPurchaseDate, toDate, status, lastModifiedFrom } = {}) { const rows = []; for await (const r of paginate('/invoices', { fromPurchaseDate, toDate, status, lastModifiedFrom, includePayment: true })) rows.push(r); return { invoices: rows }; },
    async 'pos.customer_list'(ctx, { contactNumber, lastModifiedFrom } = {}) { const rows = []; for await (const r of paginate('/customers', { contactNumber, lastModifiedFrom, includeTotal: true })) rows.push(r); return { customers: rows }; },
  };
  return { providerId: PROVIDER, tools, proposed, verifyWebhook, tokenManager: tm, audit, retryLog };
}
const mapStatus = (s) => { const t = String(s ?? '').toLowerCase(); return /cancel|huy|hủy/.test(t) ? 'cancelled' : 'confirmed'; };
