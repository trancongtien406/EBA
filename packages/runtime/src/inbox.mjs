// Webhook inbox -> dedup -> transactional outbox -> worker (M05).
//   receive():  verify signature  ->  ONE transaction { inbox row (unique provider+eventId+tenant), outbox row, payload }  ->  envelope appended to events.jsonl
//   drain():    worker claims each pending outbox message with a lease+fence, runs the registered handler, marks it done only if still the lease holder.
// Delivery is at-least-once; handlers must be idempotent (startRun is: runId derives from the dedup key). A message that keeps failing
// goes to the dead-letter queue after `maxOutboxAttempts` and is never silently dropped.
import { hmacHex, safeEqual } from '../../../connectors/providers/_shared/signature.mjs';
import { backoffMs, DEFAULT_RETRY } from './errors.mjs';
import { dedupKey, payloadRefOf } from './events.mjs';
import { pad, scrub, short } from './util.mjs';

/** HMAC-SHA256 verifier: header `x-eba-signature: sha256=<hex>` over the RAW body. `secrets` maps tenantId -> secret (supplied by the host, never persisted). */
export function hmacVerifier(secrets) {
  return ({ tenantId, headers = {}, rawBody }) => {
    const secret = secrets[tenantId]; const sig = headers['x-eba-signature'];
    if (!secret) return { ok: false, reason: 'no_secret_for_tenant' };
    if (!sig) return { ok: false, reason: 'missing_signature' };
    return safeEqual(`sha256=${hmacHex(secret, rawBody)}`, sig) ? { ok: true } : { ok: false, reason: 'signature_mismatch' };
  };
}
export const signBody = (secret, rawBody) => `sha256=${hmacHex(secret, rawBody)}`;

export class WebhookInbox {
  constructor({ runtime, verify }) { this.rt = runtime; this.verify = verify ?? (() => ({ ok: false, reason: 'no_verifier_configured' })); this.seq = 0; }

  /** @returns {{accepted:boolean, duplicate?:boolean, reason?:string, eventId?:string, messageId?:string}} */
  receive({ provider, tenantId, rawBody, headers = {}, eventType = 'inbox.message.received' }) {
    const st = this.rt.state; const clock = this.rt.clock;
    const v = this.verify({ provider, tenantId, headers, rawBody });
    if (!v.ok) { st.emit({ eventType: 'webhook.rejected', tenantId: tenantId || 'unknown', correlationId: `wh-${short(String(rawBody), 8)}`, source: String(provider), summary: `verification failed: ${v.reason}` }); return { accepted: false, reason: v.reason }; }
    let body; try { body = JSON.parse(rawBody); } catch { return { accepted: false, reason: 'invalid_json' }; }
    if (!body || typeof body.eventId !== 'string' || !body.eventId) return { accepted: false, reason: 'missing_eventId' };
    if (body.tenantId !== undefined && body.tenantId !== tenantId) return { accepted: false, reason: 'tenant_mismatch' }; // tenant comes from the verified route, never from the body
    const key = dedupKey(provider, body.eventId, tenantId); const id = `obx-${short(key, 16)}`; const ref = payloadRefOf(body);
    const res = st.tx.tx((t) => {
      if (t.has('inbox', key)) return { duplicate: true };
      this.seq = Math.max(this.seq, st.tx.entries('outbox').length) + 1;
      t.put('inbox', key, { key, provider, eventId: body.eventId, tenantId, receivedAt: clock.iso(), outboxId: id });
      t.put('outbox', id, { id, seq: this.seq, topic: eventType, provider, tenantId, eventId: body.eventId, payloadRef: ref, state: 'pending', attempts: 0, visibleAt: 0, createdAt: clock.iso(), correlationId: `corr-${short(key, 10)}` });
      t.put('payloads', ref, scrub(body));
      return { duplicate: false };
    });
    if (res.duplicate) { st.emit({ eventType: 'webhook.duplicate', tenantId, correlationId: `corr-${short(key, 10)}`, source: provider, summary: `duplicate ${provider}/${body.eventId} ignored` }); return { accepted: true, duplicate: true, eventId: body.eventId }; }
    st.emit({ eventType, tenantId, source: provider, eventId: body.eventId, correlationId: `corr-${short(key, 10)}`, payload: body, summary: `${eventType} from ${provider} (${body.eventId})` });
    return { accepted: true, duplicate: false, eventId: body.eventId, messageId: id };
  }

  /** Process due outbox messages once. Returns true if any message was handled or failed. */
  async drain() {
    const st = this.rt.state; const now = this.rt.clock.now(); let p = false;
    const due = st.tx.values('outbox').filter((m) => m.state === 'pending' && m.visibleAt <= now).sort((a, b) => a.seq - b.seq);
    for (const m of due) {
      const lease = this.rt.leases.claim(`outbox:${m.id}`, this.rt.workerId, this.rt.leaseTtlMs); if (!lease) continue;
      p = true;
      try {
        const handler = this.rt.handlers.get(m.topic);
        if (!handler) throw new Error(`no handler registered for ${m.topic}`);
        const payload = st.payload(m.payloadRef);
        await this.rt.faults('outbox.before_handler', { messageId: m.id });
        await handler({ eventId: m.eventId, eventType: m.topic, tenantId: m.tenantId, source: m.provider, correlationId: m.correlationId, causationId: m.eventId, payloadRef: m.payloadRef }, payload, this.rt);
        await this.rt.faults('outbox.after_handler', { messageId: m.id });
        this.rt.leases.assert(lease); // fencing: a zombie worker must not mark the message done
        st.tx.tx((t) => { const cur = t.get('outbox', m.id); t.put('outbox', m.id, { ...cur, state: 'done', doneAt: this.rt.clock.iso() }); });
      } catch (e) {
        if (e && (e.name === 'SimulatedCrash' || e.name === 'FencedError')) throw e;
        const attempts = m.attempts + 1; const dead = attempts >= this.rt.maxOutboxAttempts;
        const delay = backoffMs(attempts, { baseMs: DEFAULT_RETRY.backoff.baseMs, maxMs: DEFAULT_RETRY.backoff.maxMs, jitter: true }, this.rt.rng);
        st.tx.tx((t) => t.put('outbox', m.id, { ...t.get('outbox', m.id), state: dead ? 'dead' : 'pending', attempts, visibleAt: this.rt.clock.now() + delay, lastError: String(e?.message || e).slice(0, 200) }));
        if (dead) st.deadLetter({ kind: 'message', messageId: m.id, tenantId: m.tenantId, errorClass: 'PERMANENT', reason: `outbox handler failed ${attempts}x: ${e?.message || e}` });
        st.emit({ eventType: dead ? 'outbox.dead_lettered' : 'outbox.retry_scheduled', tenantId: m.tenantId, correlationId: m.correlationId, summary: `${m.id}: ${String(e?.message || e).slice(0, 120)}` });
      } finally { this.rt.leases.release(lease); }
    }
    return p;
  }
  pending() { return this.rt.state.tx.values('outbox').filter((m) => m.state === 'pending'); }
}
void pad;
