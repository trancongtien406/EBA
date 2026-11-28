// MockInbox: SIMULATED omnichannel inbox (channels: zalo-sim, web-chat-sim). Nothing is ever really sent.
import { ConnectorError, clone } from './common.mjs';

export class MockInbox {
  constructor({ clock, scheduler = { yield: async () => {} }, channels = ['zalo-sim', 'web-chat-sim'] }) {
    this.clock = clock; this.scheduler = scheduler; this.channels = channels;
    this.seen = new Set(); this.conv = new Map(); this.outbox = []; this.handoffs = []; this.idem = new Map(); this.seq = { c: 0, m: 0, o: 0, h: 0 };
    this.calls = [];
    /** opt-out check hook: (tenantId, guestRef, purpose, channel) => boolean (true = blocked). Installed by the hub. */
    this.optOutCheck = () => false;
  }
  /** Webhook inbox with dedup by tenant+provider+eventId. Returns {duplicate:true} for replays. */
  receiveWebhook(tenantId, provider, event) {
    if (!this.channels.includes(provider)) throw new ConnectorError('UNKNOWN_PROVIDER', 'unknown channel ' + provider);
    const dedupKey = `${tenantId}|${provider}|${event.eventId}`;
    if (this.seen.has(dedupKey)) return { accepted: false, duplicate: true, eventId: event.eventId };
    this.seen.add(dedupKey);
    const ck = `${tenantId}|${provider}|${event.conversationExternalId}`;
    let c = [...this.conv.values()].find((x) => x.key === ck);
    if (!c) { this.seq.c += 1; c = { key: ck, conversationId: `CONV-${String(this.seq.c).padStart(4, '0')}`, tenantId, channel: provider, guestRef: event.from, messages: [], assignee: null }; this.conv.set(c.conversationId, c); }
    this.seq.m += 1;
    const m = { messageId: `MSG-${String(this.seq.m).padStart(4, '0')}`, eventId: event.eventId, direction: 'inbound', text: event.text || '', attachments: clone(event.attachments || []), at: event.receivedAt || this.clock.iso(), from: event.from };
    c.messages.push(m);
    return { accepted: true, duplicate: false, conversationId: c.conversationId, messageId: m.messageId };
  }
  _conv(ctx, id) { const c = this.conv.get(id); if (!c || c.tenantId !== ctx.tenantId) throw new ConnectorError('NOT_FOUND', 'conversation not found'); return c; }
  async conversation_get(ctx, input) {
    this.calls.push({ tool: 'inbox.conversation_get', tenantId: ctx.tenantId }); await this.scheduler.yield();
    const c = this._conv(ctx, input.conversationId);
    return clone({ conversationId: c.conversationId, channel: c.channel, guestRef: c.guestRef, assignee: c.assignee, messageCount: c.messages.length });
  }
  async message_list(ctx, input) {
    this.calls.push({ tool: 'inbox.message_list', tenantId: ctx.tenantId }); await this.scheduler.yield();
    const c = this._conv(ctx, input.conversationId); const limit = input.limit || 50;
    return clone({ conversationId: c.conversationId, messages: c.messages.slice(-limit) });
  }
  async message_send(ctx, input) {
    this.calls.push({ tool: 'inbox.message_send', tenantId: ctx.tenantId, requestId: input.requestId }); await this.scheduler.yield();
    const c = this._conv(ctx, input.conversationId); const key = `${ctx.tenantId}+${input.requestId}`;
    if (this.idem.has(key)) return { ...clone(this.idem.get(key)), idempotentReplay: true };
    const guestRef = input.guestRef || c.guestRef;
    if (this.optOutCheck(ctx.tenantId, guestRef, input.purpose, c.channel)) throw new ConnectorError('OPTED_OUT', 'recipient opted out of this purpose');
    this.seq.o += 1;
    const o = { outboundId: `OUT-${String(this.seq.o).padStart(4, '0')}`, tenantId: ctx.tenantId, conversationId: c.conversationId, channel: c.channel, guestRef, purpose: input.purpose, text: input.text, sentAt: this.clock.iso(), simulated: true };
    this.outbox.push(o); this.idem.set(key, { outboundId: o.outboundId, channel: o.channel, status: 'recorded_not_delivered', simulated: true });
    c.messages.push({ messageId: o.outboundId, direction: 'outbound', text: input.text, at: o.sentAt });
    return clone(this.idem.get(key));
  }
  async conversation_assign(ctx, input) {
    this.calls.push({ tool: 'inbox.conversation_assign', tenantId: ctx.tenantId, requestId: input.requestId }); await this.scheduler.yield();
    const c = this._conv(ctx, input.conversationId); const key = `${ctx.tenantId}+assign+${input.requestId}`;
    if (this.idem.has(key)) return { ...clone(this.idem.get(key)), idempotentReplay: true };
    this.seq.h += 1; c.assignee = input.assignee;
    const h = { handoffId: `HO-${String(this.seq.h).padStart(4, '0')}`, tenantId: ctx.tenantId, conversationId: c.conversationId, assignee: input.assignee, handoff: clone(input.handoff), at: this.clock.iso() };
    this.handoffs.push(h); this.idem.set(key, { handoffId: h.handoffId, conversationId: c.conversationId, assignee: input.assignee });
    return clone(this.idem.get(key));
  }
  outboxFor(tenantId) { return clone(this.outbox.filter((o) => o.tenantId === tenantId)); }
  handoffsFor(tenantId) { return clone(this.handoffs.filter((h) => h.tenantId === tenantId)); }
  messagesFor(tenantId) { return [...this.conv.values()].filter((c) => c.tenantId === tenantId).flatMap((c) => c.messages.map((m) => ({ conversationId: c.conversationId, ...clone(m) }))); }
}
