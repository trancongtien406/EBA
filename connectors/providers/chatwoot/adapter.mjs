// Chatwoot adapter (InboxPort). Verified in source (chatwoot @bbc5c8a, sparse: conversations_controller.rb + swagger/paths/index.yml):
//   route templates /api/v1/accounts/{account_id}/conversations/{id}, .../assignments, .../messages (GET, POST); display_id lookup;
//   assignment targets validated by a concern. Request/response BODY shapes (swagger leaf files) are NOT in the sparse clone:
//   they come from developers.chatwoot.com pages fetched 2026-11-28 (messages create/list, assignments) => "docs", not source.
// LIVE TRIAL 2026-11-28: shapes re-verified against a real local chatwoot/chatwoot 4.20.2 sandbox (docs/providers/chatwoot-live-trial.md).
// Chatwoot has no native idempotency key: `echo_id` is only echoed back and NOT listed. Idempotency is EMULATED (ledger + reconcile-by-listing).
// Verified live: `source_id` and `content_attributes` on POST messages ARE persisted and listed => EBA writes a request marker there and
// reconciles on it exactly (content match remains only as a flagged fallback). Some channels overwrite source_id later (e.g. WhatsApp message ids),
// which is why the marker is also stored in content_attributes.
import { ProviderAdapter, loadConnector, providerRef } from '../_shared/adapter-base.mjs';
import { ProviderError } from '../_shared/errors.mjs';
import { verifyTimestampedHmac } from '../_shared/signature.mjs';
import { hashPayload } from '../_shared/idempotency.mjs';

const BATCH = 20; // docs: `before` returns up to 20 messages, ascending
const toIso = (n) => { const v = Number(n); return Number.isFinite(v) ? new Date(v < 1e11 ? v * 1000 : v).toISOString() : undefined; }; // verified live: unix SECONDS
const DIRECTION = { 0: 'inbound', 1: 'outbound', 2: 'activity', 3: 'template' }; // verified in 4.20.2 source (Message enum) and live (0 incoming, 1 outgoing)
const SENDER = { contact: 'Contact', user: 'User', agent_bot: 'AgentBot' };
const MARK = 'eba_request_marker';

export class ChatwootAdapter extends ProviderAdapter {
  constructor(o) {
    super({ connector: loadConnector('chatwoot'), ...o });
    this.handlers = { 'inbox.conversation_get': this.conversationGet, 'inbox.message_list': this.messageList, 'inbox.message_send': this.messageSend, 'inbox.conversation_assign': this.conversationAssign };
  }
  _base(t) { return `/api/v1/accounts/${encodeURIComponent(t.accountId)}/conversations`; }
  _conversationId(id) {
    if (!/^\d+$/.test(id)) throw new ProviderError('VALIDATION', 'BAD_CONVERSATION_ID', 'Chatwoot conversation ids are numeric display ids');
    return id;
  }
  // live: the messages list has sender{type} but no sender_type; conversation show has sender_type
  _msg(m) {
    return { messageId: String(m.id), direction: DIRECTION[m.message_type] ?? 'unknown', text: m.content ?? '', at: toIso(m.created_at), private: !!m.private, status: m.status ?? null, senderType: m.sender_type ?? SENDER[m.sender?.type] ?? null, providerRef: providerRef('chatwoot', 'message', m.id) };
  }

  async conversationGet(ctx, input, t) {
    const id = this._conversationId(input.conversationId);
    const c = (await this.call({ path: `${this._base(t)}/${id}` })).body;
    const meta = c.meta || {};
    return {
      conversationId: String(c.id ?? id), channel: String(meta.channel || c.channel || 'unknown').replace(/^Channel::/, '').toLowerCase(),
      guestRef: meta.sender?.id !== undefined ? `chatwoot:contact:${meta.sender.id}` : undefined, assignee: meta.assignee?.id !== undefined && meta.assignee !== null ? String(meta.assignee.id) : null,
      messageCount: Array.isArray(c.messages) ? c.messages.length : 0, messageCountIsLowerBound: true, status: c.status, providerRef: providerRef('chatwoot', 'conversation', c.id ?? id),
    };
  }

  /** Canonical input has only `limit`; the adapter walks Chatwoot's `before` cursor internally (no cursor is exposed). */
  async messageList(ctx, input, t) {
    const id = this._conversationId(input.conversationId); const limit = input.limit ?? 50;
    let all = []; let before; let more = false;
    for (let page = 0; page < Math.ceil(limit / BATCH) + 1; page++) {
      const body = (await this.call({ path: `${this._base(t)}/${id}/messages`, query: before ? { before } : undefined })).body;
      const batch = body.payload || [];
      if (!batch.length) { more = false; break; }
      all = [...batch, ...all]; before = batch[0].id; more = batch.length >= BATCH;
      if (all.length >= limit || !more) break;
    }
    const hasMore = more || all.length > limit;
    const messages = all.slice(-limit).map((m) => this._msg(m));
    return { conversationId: id, messages, page: { limit, returned: messages.length, hasMore }, providerRef: providerRef('chatwoot', 'conversation', id) };
  }

  async messageSend(ctx, input, t, { reconcile }) {
    const id = this._conversationId(input.conversationId);
    const echo = `eba-${hashPayload([ctx.tenantId, input.requestId]).slice(0, 24)}`;
    if (reconcile) { // earlier attempt had unknown outcome: look for our message before sending again
      const body = (await this.call({ path: `${this._base(t)}/${id}/messages` })).body;
      const out = (body.payload || []).filter((m) => m.message_type === 1 && !m.private);
      const exact = out.find((m) => m.content_attributes?.[MARK] === echo || m.source_id === echo);
      const hit = exact ?? out.find((m) => m.content === input.text);
      if (hit) return { outboundId: String(hit.id), status: hit.status || 'sent', channel: undefined, reconciled: true, providerRef: providerRef('chatwoot', 'message', hit.id), warnings: exact ? [] : ['RECONCILED_BY_CONTENT_MATCH_MAY_FALSE_POSITIVE_ON_IDENTICAL_TEXT'] };
    }
    const m = (await this.call({ method: 'POST', write: true, path: `${this._base(t)}/${id}/messages`, body: { content: input.text, message_type: 'outgoing', private: false, echo_id: echo, source_id: echo, content_attributes: { [MARK]: echo } } })).body;
    return { outboundId: String(m.id), status: m.status || 'sent', providerRef: providerRef('chatwoot', 'message', m.id), echoId: echo, simulated: false };
  }

  async conversationAssign(ctx, input, t) {
    const id = this._conversationId(input.conversationId);
    const team = /^team:(\d+)$/.exec(input.assignee);
    if (!team && !/^\d+$/.test(input.assignee)) throw new ProviderError('VALIDATION', 'BAD_ASSIGNEE', 'assignee must be a numeric agent id or "team:<id>"');
    // Live finding: assigning an unknown/foreign agent returns 200 with a null body AND CLEARS the current assignee. So: read the previous assignee
    // first (also proves the conversation exists in this account), treat a null body as a failure and best-effort restore the previous assignee.
    const prev = (await this.call({ path: `${this._base(t)}/${id}` })).body?.meta?.assignee?.id;
    const r = (await this.call({ method: 'POST', write: true, path: `${this._base(t)}/${id}/assignments`, body: team ? { team_id: Number(team[1]) } : { assignee_id: Number(input.assignee) } })).body;
    if (r === null || r === undefined || r.id === undefined) {
      let restored = false;
      if (prev !== undefined && prev !== null) { try { await this.call({ method: 'POST', write: true, path: `${this._base(t)}/${id}/assignments`, body: { assignee_id: Number(prev) } }); restored = true; } catch { /* reported below */ } }
      throw new ProviderError('VALIDATION', 'ASSIGNEE_NOT_ACCEPTED', `Chatwoot returned an empty body: assignee is unknown, not an agent of this account/inbox, or team missing (previous assignee ${prev === undefined || prev === null ? 'none' : restored ? 'restored' : 'NOT restored'})`);
    }
    const out = { handoffId: 'HO-' + hashPayload([ctx.tenantId, input.requestId]).slice(0, 12), conversationId: id, assignee: input.assignee, providerRef: providerRef('chatwoot', 'conversation', id), assignedTo: r?.id !== undefined ? String(r.id) : undefined };
    try { // handoff summary as a PRIVATE note (never visible to the guest); context object is NOT copied (PII)
      await this.call({ method: 'POST', write: true, path: `${this._base(t)}/${id}/messages`, body: { content: `[EBA handoff] ${input.handoff.reason}\n${input.handoff.summary}`, message_type: 'outgoing', private: true } });
      out.handoffNote = 'posted';
    } catch (e) { out.handoffNote = 'failed'; out.warnings = [`HANDOFF_NOTE_FAILED:${e.code}`]; }
    return out;
  }

  /** Live finding: a valid token used against another account answers 401 "not authorized to access this account" (not 403). That is a scope/tenant
   *  denial, not a revoked credential, and must not suspend the connector in the gateway. */
  refine(err, res) {
    if (res.status === 401 && /not authorized to access this account/i.test(String(res.body?.error ?? ''))) {
      const e = new ProviderError('POLICY_DENIED', 'ACCOUNT_ACCESS_DENIED', err.message); e.details = err.details; return e;
    }
    return err;
  }

  /** X-Chatwoot-Signature = sha256=HMAC(secret, "{X-Chatwoot-Timestamp}.{raw body}") (help-center docs; VERIFIED LIVE on 4.20.2: lib/webhooks/trigger.rb + a real delivery). X-Chatwoot-Delivery dedups. */
  verifyWebhook({ secret, headers, rawBody, nowMs }) {
    const h = Object.fromEntries(Object.entries(headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    const r = verifyTimestampedHmac({ secret, timestamp: h['x-chatwoot-timestamp'], rawBody, signature: h['x-chatwoot-signature'], nowMs });
    return r.ok ? { ok: true, eventId: h['x-chatwoot-delivery'] } : r;
  }
}
export function createAdapter(opts) { return new ChatwootAdapter(opts); }
