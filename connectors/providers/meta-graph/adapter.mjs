// meta-graph adapter (SocialPort + InboxPort): Facebook Page drafts/status/metrics + Messenger send under the 24h window.
// RECORDED/SANDBOX only; publishing and scheduling are LOCKED. See README for verified-vs-inferred.
import { ConnectorError, requestWithRetry, buildUrl, hmacHex, safeEqual, assertNotLive, makeAudit, notImplemented } from '../_vn/transport.mjs';

export const PROVIDER = 'meta-graph';
export const GRAPH_VERSION = 'v27.0'; // version shown in Meta docs fetched 2026-11-28
export const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}/`;
export const STANDARD_WINDOW_MS = 24 * 3600 * 1000;
export const HUMAN_AGENT_WINDOW_MS = 7 * 24 * 3600 * 1000;

const RATE_CODES = new Set([4, 17, 32, 613]); // 613 verified in docs; 4/17/32 recalled
const bodyMapper = (body) => {
  const e = body?.error; if (!e) return null; const c = Number(e.code); const m = { providerCode: c, message: `meta error ${c}: ${e.message ?? ''}` };
  if (c === 190) return { ...m, code: 'AUTH_EXPIRED' };
  if (c === 10 || (c >= 200 && c <= 299)) return { ...m, code: 'FORBIDDEN_SCOPE' };
  if (c === 100) return { ...m, code: 'INVALID_REQUEST' };
  if (c === 551 || c === 1545041) return { ...m, code: 'RECIPIENT_UNAVAILABLE' };
  if (RATE_CODES.has(c)) return { ...m, code: 'RATE_LIMITED' };
  return null;
};
const mapper = { body: bodyMapper, isError: (b) => !!b?.error };

export function createMetaGraphAdapter({ transport, clock, config, mode = 'recorded', sleep, audit = makeAudit(), isOptedOut = () => false }) {
  assertNotLive(mode, PROVIDER);
  const { pageId, pageToken, appSecret, verifyToken } = config; // Page access token: long-lived, no refresh endpoint here; 190 => re-auth by a human
  const state = { convs: new Map(), seen: new Set(), sent: new Map() };
  const retryLog = [];

  async function call(method, path, { query = {}, body, kind = 'read' } = {}) {
    const url = buildUrl(GRAPH_BASE, path, query);
    const res = await requestWithRetry(transport, method, url, {
      headers: { authorization: `Bearer ${pageToken}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body,
    }, { provider: PROVIDER, mapper, sleep, mode: kind, onRetry: (r) => retryLog.push(r) });
    return res.body;
  }

  // ---- webhook ----
  /** GET subscription handshake: hub.mode=subscribe, hub.verify_token, hub.challenge (recalled from Meta docs). */
  function verifySubscription(q) {
    if (q['hub.mode'] === 'subscribe' && safeEqual(q['hub.verify_token'], verifyToken)) return String(q['hub.challenge']);
    throw new ConnectorError('WEBHOOK_SIGNATURE_INVALID', 'verify token mismatch');
  }
  /** POST: X-Hub-Signature-256 = "sha256=" + HMAC_SHA256(appSecret, rawBody) (recalled from Meta docs). */
  function verifyWebhook({ headers = {}, rawBody }) {
    const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    const expected = 'sha256=' + hmacHex(appSecret, rawBody);
    if (!safeEqual(h['x-hub-signature-256'], expected)) throw new ConnectorError('WEBHOOK_SIGNATURE_INVALID', 'meta webhook signature mismatch');
    return JSON.parse(rawBody);
  }
  /** Track last user message time per PSID (window anchor). Dedup by message mid. */
  function ingestWebhook({ headers, rawBody }) {
    const body = verifyWebhook({ headers, rawBody }); let n = 0, dup = 0;
    for (const entry of body.entry ?? []) for (const m of entry.messaging ?? []) {
      const psid = m.sender?.id; const mid = m.message?.mid; if (!psid || !mid) continue;
      if (state.seen.has(mid)) { dup++; continue; } state.seen.add(mid);
      const c = state.convs.get(psid) ?? { lastUserMessageAt: null, optIn: null };
      c.lastUserMessageAt = Math.max(c.lastUserMessageAt ?? 0, Number(m.timestamp)); state.convs.set(psid, c); n++;
    }
    return { accepted: n, duplicates: dup };
  }

  const tools = {
    // inbox.message_send: Send API. RESPONSE inside 24h; HUMAN_AGENT tag 24h..7d only for service replies by a human; everything else denied.
    async 'inbox.message_send'(ctx, input) {
      const psid = input.conversationId; const c = state.convs.get(psid); const key = `${ctx.tenantId}+${input.requestId}`;
      if (state.sent.has(key)) return { ...state.sent.get(key), idempotentReplay: true };
      const deny = (code, msg) => { audit({ event: 'message_send.denied', provider: PROVIDER, code, tenantId: ctx.tenantId, userRef: psid }); throw new ConnectorError(code, msg, { provider: PROVIDER }); };
      if (isOptedOut(ctx.tenantId, psid, input.purpose)) deny('CONSENT_DENIED', 'recipient opted out');
      if (input.purpose === 'marketing') deny('PURPOSE_NOT_SUPPORTED', 'promotional Messenger messages need Sponsored Messages / One-Time Notification (not implemented)');
      if (!c || c.lastUserMessageAt == null) deny('POLICY_WINDOW_UNKNOWN', 'no recorded user message: fail closed');
      const age = clock.now() - c.lastUserMessageAt; let payload;
      if (age <= STANDARD_WINDOW_MS) payload = { recipient: { id: psid }, messaging_type: 'RESPONSE', message: { text: input.text } };
      else if (age <= HUMAN_AGENT_WINDOW_MS && ctx.humanAgent === true && input.purpose === 'service')
        payload = { recipient: { id: psid }, messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT', message: { text: input.text } }; // literal strings INFERRED; needs Human Agent feature approval
      else deny('POLICY_WINDOW_CLOSED', 'standard messaging window (24h) closed');
      const body = await call('POST', `${pageId}/messages`, { kind: 'write', body: payload });
      const out = { outboundId: body.message_id, channel: PROVIDER, status: 'sent', simulated: transport.isRecorded === true };
      state.sent.set(key, out); audit({ event: 'message_send.ok', provider: PROVIDER, tenantId: ctx.tenantId, requestId: input.requestId, tag: payload.tag ?? null });
      return out;
    },
    async 'inbox.conversation_get'(ctx, input) {
      const body = await call('GET', `${pageId}/conversations`, { query: { fields: 'id,updated_time,message_count,participants', user_id: input.conversationId } });
      const conv = body.data?.[0]; if (!conv) throw new ConnectorError('NOT_FOUND', 'conversation not found', { provider: PROVIDER });
      return { conversationId: input.conversationId, channel: PROVIDER, guestRef: input.conversationId, assignee: null, messageCount: conv.message_count, threadId: conv.id };
    },
    async 'inbox.message_list'(ctx, input) {
      const conv = await tools['inbox.conversation_get'](ctx, input);
      const body = await call('GET', `${conv.threadId}/messages`, { query: { fields: 'id,message,from,created_time', limit: Math.min(input.limit ?? 25, 100) } });
      return { conversationId: input.conversationId, messages: (body.data ?? []).map((m) => ({ messageId: m.id, direction: m.from?.id === pageId ? 'outbound' : 'inbound', text: m.message ?? '', at: m.created_time, from: m.from?.id })) };
    },
    // social.draft_create: unpublished Page post. NEVER pass scheduled_publish_time (that auto-publishes -> R3, locked).
    async 'social.draft_create'(ctx, input) {
      if (!['facebook-page', 'facebook-page-sim'].includes(input.channel)) throw new ConnectorError('INVALID_REQUEST', 'channel must be facebook-page', { provider: PROVIDER });
      if (input.mediaRefs?.length) throw new ConnectorError('NOT_IMPLEMENTED', 'media drafts not implemented', { provider: PROVIDER });
      const key = `${ctx.tenantId}+${input.requestId}`; if (state.sent.has(key)) return { ...state.sent.get(key), idempotentReplay: true };
      const body = await call('POST', `${pageId}/feed`, { kind: 'write', body: { message: input.caption, published: false } });
      const out = { draftId: body.id, status: 'draft' }; state.sent.set(key, out); return out;
    },
    async 'social.post_status'(ctx, input) {
      const b = await call('GET', input.postId, { query: { fields: 'id,is_published,scheduled_publish_time,created_time,permalink_url' } });
      return { postId: b.id, status: b.is_published ? 'published' : (b.scheduled_publish_time ? 'scheduled' : 'draft'), permalinkUrl: b.permalink_url };
    },
    async 'social.metrics_get'(ctx, input) {
      const b = await call('GET', `${input.postId}/insights`, { query: { metric: 'post_impressions' } }); // metric names INFERRED; Meta deprecates insights metrics often
      const impressions = b.data?.find((d) => d.name === 'post_impressions')?.values?.[0]?.value;
      return { postId: input.postId, impressions };
    },
    'social.post_publish': notImplemented(PROVIDER, 'social.post_publish', '(publish & schedule are locked; R3 external)'),
  };

  const proposed = {
    /** comments read: GET /{post-id}/comments (needs pages_read_user_engagement). */
    async 'social.comments_list'(ctx, { postId, limit = 25 }) {
      const b = await call('GET', `${postId}/comments`, { query: { fields: 'id,message,from,created_time', limit } });
      return { postId, comments: b.data ?? [] };
    },
  };
  return { providerId: PROVIDER, tools, proposed, verifyWebhook, verifySubscription, ingestWebhook, state, audit, retryLog };
}
