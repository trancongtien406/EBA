// zalo-oa adapter (InboxPort). RECORDED/SANDBOX only; live_writes_locked. See README for verified-vs-inferred.
import { ConnectorError, TokenManager, requestWithRetry, buildUrl, formEncode, sha256Hex, safeEqual, assertNotLive, makeAudit, redact } from '../_vn/transport.mjs';

export const PROVIDER = 'zalo-oa';
export const API_BASE = 'https://openapi.zalo.me';
export const OAUTH_BASE = 'https://oauth.zaloapp.com';
/** Customer-service (tư vấn) window: 48h after the user's last interaction (third-party SDK doc; official page not fetchable). */
export const CS_WINDOW_MS = 48 * 3600 * 1000;
export const WEBHOOK_MAX_SKEW_MS = 5 * 60 * 1000; // EBA hardening, not a Zalo rule

/** Zalo returns HTTP 200 with {error:<n>,message}. error !== 0 is a failure. */
const bodyMapper = (body) => {
  if (!body || body.error === undefined || body.error === 0 || body.error === '0') return null;
  const c = Number(body.error); const m = { providerCode: c, message: `zalo error ${c}: ${body.message ?? ''}` };
  if (c === -216 || c === -124) return { ...m, code: 'AUTH_EXPIRED' };
  if (c === -201) return { ...m, code: 'INVALID_REQUEST' };
  if (c === -223) return { ...m, code: 'QUOTA_EXCEEDED' };
  return { ...m, code: 'UNKNOWN' };
};
const mapper = { body: bodyMapper, isError: (b) => !!bodyMapper(b) };

export function createZaloOaAdapter({ transport, clock, config, tokens = {}, mode = 'recorded', sleep, audit = makeAudit(), isOptedOut = () => false }) {
  assertNotLive(mode, PROVIDER);
  const { appId, appSecret, oaSecret } = config; // secrets only held in memory; never logged
  const tm = new TokenManager({
    provider: PROVIDER, clock, state: tokens,
    refresh: async (cur) => {
      const res = await requestWithRetry(transport, 'POST', `${OAUTH_BASE}/v4/oa/access_token`, {
        headers: { 'content-type': 'application/x-www-form-urlencoded', secret_key: appSecret },
        body: formEncode({ refresh_token: cur.refreshToken, app_id: appId, grant_type: 'refresh_token' }),
      }, { provider: PROVIDER, mapper, sleep, mode: 'write' });
      const b = res.body; // refresh token rotates: caller MUST persist the new one (onUpdate/state)
      return { accessToken: b.access_token, refreshToken: b.refresh_token, expiresInSec: Number(b.expires_in) };
    },
  });
  const state = { users: new Map(), seen: new Set(), sent: new Map() };
  const retryLog = [];

  async function call(method, path, { query, body, kind = 'read' } = {}) {
    for (let pass = 0; pass < 2; pass++) {
      const token = await tm.get();
      const url = buildUrl(API_BASE, path, query);
      try {
        const res = await requestWithRetry(transport, method, url, {
          headers: { access_token: token, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
          body,
        }, { provider: PROVIDER, mapper, sleep, mode: kind, onRetry: (r) => retryLog.push(r) });
        return res.body;
      } catch (e) {
        if (e.code === 'AUTH_EXPIRED' && pass === 0) { tm.invalidate(); continue; } // refresh once, retry once
        throw e;
      }
    }
  }

  // ---- webhook ----
  /** Signature: X-ZEvent-Signature = sha256(appId + rawBody + timestamp + oaSecret) (hex). INFERRED, see README. */
  function verifyWebhook({ headers = {}, rawBody }) {
    const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    const sigHeader = String(h['x-zevent-signature'] ?? '').replace(/^mac=/, '');
    let ev; try { ev = JSON.parse(rawBody); } catch { throw new ConnectorError('INVALID_REQUEST', 'webhook body is not JSON'); }
    const expected = sha256Hex(appId + rawBody + String(ev.timestamp) + oaSecret);
    if (!sigHeader || !safeEqual(sigHeader, expected)) throw new ConnectorError('WEBHOOK_SIGNATURE_INVALID', 'zalo-oa webhook signature mismatch');
    if (Math.abs(clock.now() - Number(ev.timestamp)) > WEBHOOK_MAX_SKEW_MS) throw new ConnectorError('WEBHOOK_REPLAY', 'webhook timestamp outside allowed skew');
    return ev;
  }
  /** Verify, dedupe, update the interaction/follow state used for window enforcement. */
  function ingestWebhook({ headers, rawBody }) {
    const ev = verifyWebhook({ headers, rawBody });
    const uid = ev.sender?.id ?? ev.follower?.id; const key = `${ev.event_name}|${uid}|${ev.message?.msg_id ?? ev.timestamp}`;
    if (state.seen.has(key)) return { accepted: false, duplicate: true, eventName: ev.event_name };
    state.seen.add(key);
    const u = state.users.get(uid) ?? { following: null, lastUserInteractionAt: null, messages: [] };
    const ts = Number(ev.timestamp);
    if (/^user_send_|^user_click_/.test(ev.event_name)) { u.lastUserInteractionAt = Math.max(u.lastUserInteractionAt ?? 0, ts); }
    if (ev.event_name === 'follow') { u.following = true; }
    if (ev.event_name === 'unfollow') { u.following = false; }
    if (/^user_send_/.test(ev.event_name)) u.messages.push({ messageId: ev.message?.msg_id, direction: 'inbound', text: ev.message?.text ?? '', at: new Date(ts).toISOString(), from: uid });
    state.users.set(uid, u);
    audit({ event: 'webhook.ingested', provider: PROVIDER, eventName: ev.event_name, userRef: uid });
    return { accepted: true, duplicate: false, eventName: ev.event_name, userId: uid };
  }

  // ---- canonical tools ----
  const tools = {
    async 'inbox.message_send'(ctx, input) {
      const idemKey = `${ctx.tenantId}+${input.requestId}`;
      if (state.sent.has(idemKey)) return { ...state.sent.get(idemKey), idempotentReplay: true };
      const userId = input.conversationId; const u = state.users.get(userId);
      const deny = (code, msg) => { audit({ event: 'message_send.denied', provider: PROVIDER, code, tenantId: ctx.tenantId, userRef: userId, purpose: input.purpose }); throw new ConnectorError(code, msg, { provider: PROVIDER }); };
      if (typeof input.text !== 'string' || !input.text.length || input.text.length > 2000) deny('INVALID_REQUEST', 'text must be 1..2000 chars');
      if (isOptedOut(ctx.tenantId, userId, input.purpose)) deny('CONSENT_DENIED', 'recipient opted out');
      if (input.purpose === 'marketing') {
        if (ctx.consent !== true) deny('CONSENT_REQUIRED', 'marketing needs explicit recorded consent');
        deny('PURPOSE_NOT_SUPPORTED', 'promotion/ZNS template messages are not implemented (needs OA approval + template)');
      }
      if (input.purpose === 'transactional' && (!u || u.lastUserInteractionAt == null)) deny('PURPOSE_NOT_SUPPORTED', 'out-of-window transactional needs a ZNS template (not implemented)');
      if (!u || u.lastUserInteractionAt == null) deny('POLICY_WINDOW_UNKNOWN', 'no recorded user interaction: fail closed');
      if (u.following === false) deny('RECIPIENT_UNAVAILABLE', 'user unfollowed the OA');
      if (clock.now() - u.lastUserInteractionAt > CS_WINDOW_MS) {
        if (input.purpose === 'transactional') deny('PURPOSE_NOT_SUPPORTED', 'transactional outside 48h needs a ZNS template (not implemented)');
        deny('POLICY_WINDOW_CLOSED', 'customer-service window (48h) closed');
      }
      const body = await call('POST', '/v3.0/oa/message/cs', { kind: 'write', body: { recipient: { user_id: userId }, message: { text: input.text } } });
      const out = { outboundId: body.data?.message_id, channel: PROVIDER, status: 'sent', simulated: transport.isRecorded === true, quota: body.data?.quota };
      state.sent.set(idemKey, out);
      audit({ event: 'message_send.ok', provider: PROVIDER, tenantId: ctx.tenantId, userRef: userId, purpose: input.purpose, requestId: input.requestId });
      return out;
    },
    async 'inbox.conversation_get'(ctx, input) {
      const userId = input.conversationId;
      const body = await call('GET', '/v2.0/oa/getprofile', { query: { data: JSON.stringify({ user_id: userId }) } }); // path INFERRED
      const u = state.users.get(userId);
      return { conversationId: userId, channel: PROVIDER, guestRef: userId, assignee: null, messageCount: u?.messages.length ?? 0, displayName: body.data?.display_name,
        csWindowOpen: u?.lastUserInteractionAt != null && clock.now() - u.lastUserInteractionAt <= CS_WINDOW_MS };
    },
    async 'inbox.message_list'(ctx, input) {
      const count = Math.min(input.limit ?? 50, 200);
      const body = await call('GET', '/v2.0/oa/conversation', { query: { data: JSON.stringify({ user_id: input.conversationId, offset: 0, count }) } });
      const messages = (body.data ?? []).map((m) => ({ messageId: m.message_id, direction: m.src === 1 ? 'inbound' : 'outbound', text: m.message ?? '', at: new Date(m.time).toISOString(), from: m.from_id }));
      return { conversationId: input.conversationId, messages };
    },
  };

  /** proposed-tools (NOT in connectors/manifests): see README. */
  const proposed = {
    async 'inbox.recent_chats'(ctx, { offset = 0, count = 10 } = {}) {
      const body = await call('GET', '/v2.0/oa/listrecentchat', { query: { data: JSON.stringify({ offset, count }) } });
      return { chats: body.data ?? [] };
    },
  };
  return { providerId: PROVIDER, tools, proposed, verifyWebhook, ingestWebhook, tokenManager: tm, state, audit, retryLog, redact };
}
