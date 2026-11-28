// LIVE sandbox test for the Chatwoot adapter. Skipped unless EBA_CHATWOOT_URL (+ token env vars) are set, so `npm test` stays deterministic and offline.
//   node scripts/chatwoot-sandbox.mjs up && node scripts/chatwoot-sandbox.mjs seed && node scripts/chatwoot-sandbox.mjs smoke
// Talks ONLY to a loopback throwaway Chatwoot (HttpTransport allowInsecureLoopbackForTests refuses anything else). Tokens come from env, never printed.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createAdapter } from '../../connectors/providers/chatwoot/adapter.mjs';
import { HttpTransport } from '../../connectors/providers/_shared/transport.mjs';
import { ProviderError, TransportTimeout } from '../../connectors/providers/_shared/errors.mjs';
import { loadConnector, loadToolManifest } from '../../connectors/providers/_shared/adapter-base.mjs';
import { signTimestampedHmac } from '../../connectors/providers/_shared/signature.mjs';
import { world, A as GW_A, B as GW_B } from '../gateway/helpers.mjs';

const env = process.env;
const URL_ = env.EBA_CHATWOOT_URL;
const need = ['EBA_CHATWOOT_A_ACCOUNT_ID', 'EBA_CHATWOOT_A_ADMIN_TOKEN', 'EBA_CHATWOOT_A_AGENT_ID', 'EBA_CHATWOOT_A_INBOX_IDENTIFIER', 'EBA_CHATWOOT_B_ACCOUNT_ID', 'EBA_CHATWOOT_B_ADMIN_TOKEN', 'EBA_CHATWOOT_B_AGENT_ID', 'EBA_CHATWOOT_B_INBOX_IDENTIFIER'];
const missing = need.filter((k) => !env[k]);
const SKIP = !URL_ ? 'EBA_CHATWOOT_URL not set (live sandbox test)' : env.EBA_ALLOW_NETWORK !== '1' ? 'EBA_ALLOW_NETWORK=1 not set' : missing.length ? `missing env: ${missing.join(',')}` : false;

const ACC_A = Number(env.EBA_CHATWOOT_A_ACCOUNT_ID); const ACC_B = Number(env.EBA_CHATWOOT_B_ACCOUNT_ID);
const AGENT_A = env.EBA_CHATWOOT_A_AGENT_ID; const AGENT_B = env.EBA_CHATWOOT_B_AGENT_ID;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const connector = loadConnector('chatwoot');
const allScopes = [...new Set(connector.supportedTools.flatMap((t) => loadToolManifest(t).scopes))];
const run = Date.now().toString(36); // unique per run so repeated runs on one sandbox never collide

// ---- raw helpers (guest side + test setup). They never print tokens.
async function raw(method, path, body, token, tries = 4) {
  for (let i = 0; i < tries; i++) {
    const res = await fetch(URL_ + path, { method, headers: { 'content-type': 'application/json', ...(token ? { api_access_token: token } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text(); let json = null; try { json = text ? JSON.parse(text) : null; } catch { json = text; }
    if (res.status === 429 && i < tries - 1) { await sleep((Number(res.headers.get('retry-after')) || 5) * 1000 + 500); continue; }
    return { status: res.status, body: json, headers: Object.fromEntries(res.headers) };
  }
}
const guest = {
  async start(identifier, inbox, name) {
    const c = await raw('POST', `/public/api/v1/inboxes/${inbox}/contacts`, { identifier, name });
    const cv = await raw('POST', `/public/api/v1/inboxes/${inbox}/contacts/${c.body.source_id}/conversations`, {});
    return { contactId: c.body.id, source: c.body.source_id, conversationId: String(cv.body.id), inbox };
  },
  say: (g, content) => raw('POST', `/public/api/v1/inboxes/${g.inbox}/contacts/${g.source}/conversations/${g.conversationId}/messages`, { content }),
};

function mkAdapter({ tokenRef, tenants, transportWrap, requireScopes = true, maxReadRetries = 0 }) {
  const logs = [];
  let t = Date.parse('2026-11-28T00:00:00Z');
  const clock = { now: () => (t += 5000) }; // steps the local per-minute limiter so many calls do not trip it
  const http_ = new HttpTransport({ baseUrl: URL_, mode: 'sandbox', credentialRef: tokenRef, authHeader: (s) => ({ authorization: `Bearer ${s}` }), allowedHosts: ['127.0.0.1', 'localhost', '[::1]'], allowInsecureLoopbackForTests: true, env });
  const transport = transportWrap ? transportWrap(http_) : http_;
  const logger = { info: (r) => logs.push(r), warn: (r) => logs.push(r), error: (r) => logs.push(r) };
  const adapter = createAdapter({ transport, tenants, clock, logger, sleep: async () => {}, requireScopes, maxReadRetries });
  const ctx = (tenantId) => ({ tenantId, actorId: 'live-test', correlationId: `corr-${run}`, scopes: allScopes });
  return { adapter, logs, transport, call: (tool, input, tenantId = 'tenant-a') => adapter.invoke(tool, ctx(tenantId), input) };
}
const rejects = async (p, cls, code) => {
  try { await p; } catch (e) { assert.ok(e instanceof ProviderError, 'ProviderError expected, got ' + e?.stack); assert.equal(e.errorClass, cls, `${e.errorClass}/${e.code}: ${e.message}`); if (code) assert.equal(e.code, code, e.message); return e; }
  assert.fail('expected rejection ' + cls);
};
const listAll = async (acc, conv, token) => { const r = await raw('GET', `/api/v1/accounts/${acc}/conversations/${conv}/messages`, null, token); return r.body.payload; };

describe('chatwoot LIVE sandbox (loopback only)', { skip: SKIP }, () => {
  let A, B, a, b, g, gB, seq = 0;
  const rid = (p) => `${p}-${run}-${String(++seq).padStart(3, '0')}`;

  before(async () => {
    // a previous run in the same minute may have exhausted the sandbox's deliberately low per-IP limit (RACK_ATTACK_LIMIT=200): wait it out
    for (let i = 0; i < 14; i++) { const r = await fetch(`${URL_}/api/v1/profile`, { headers: { api_access_token: env.EBA_CHATWOOT_A_ADMIN_TOKEN } }); if (r.status !== 429) break; await sleep(5000); }
    A = mkAdapter({ tokenRef: 'EBA_CHATWOOT_A_ADMIN_TOKEN', tenants: { 'tenant-a': { accountId: ACC_A } } });
    B = mkAdapter({ tokenRef: 'EBA_CHATWOOT_B_ADMIN_TOKEN', tenants: { 'tenant-b': { accountId: ACC_B } } });
    g = await guest.start(`live-${run}-a`, env.EBA_CHATWOOT_A_INBOX_IDENTIFIER, `Khach A ${run}`);
    gB = await guest.start(`live-${run}-b`, env.EBA_CHATWOOT_B_INBOX_IDENTIFIER, `Khach B ${run}`);
    a = g.conversationId; b = gB.conversationId;
    assert.equal((await guest.say(g, `Con phong ngay 5/12 khong? ${run}`)).status, 200);
    assert.equal((await guest.say(gB, `Tin cua tenant B ${run}`)).status, 200);
  });

  it('server is the pinned official release and the sandbox is loopback-only', async () => {
    const h = await (await fetch(`${URL_}/api`)).json();
    assert.match(h.version, /^4\.\d+\.\d+$/); assert.ok(['127.0.0.1', 'localhost'].includes(new URL(URL_).hostname));
  });

  it('inbox.conversation_get: real response shape', async () => {
    const o = await A.call('inbox.conversation_get', { conversationId: a });
    assert.equal(o.conversationId, a); assert.equal(o.channel, 'api'); assert.equal(o.guestRef, `chatwoot:contact:${g.contactId}`);
    assert.equal(o.assignee, null); assert.equal(o.status, 'open'); assert.ok(o.messageCount >= 1); assert.deepEqual(o.providerRef, { provider: 'chatwoot', kind: 'conversation', id: a });
  });

  it('inbox.message_list: incoming guest message is inbound, ISO time from unix seconds, sender type from sender.type', async () => {
    const o = await A.call('inbox.message_list', { conversationId: a, limit: 10 });
    const m = o.messages.find((x) => x.text.includes(run)); assert.ok(m);
    assert.equal(m.direction, 'inbound'); assert.equal(m.senderType, 'Contact'); assert.equal(m.private, false);
    assert.ok(Math.abs(Date.parse(m.at) - Date.now()) < 10 * 60_000, `timestamp sane: ${m.at}`);
  });

  it('inbox.message_list pagination across the real `before` cursor (20 per batch)', async () => {
    for (let i = 0; i < 65; i++) assert.equal((await raw('POST', `/api/v1/accounts/${ACC_A}/conversations/${a}/messages`, { content: `bulk ${run} ${i}`, message_type: 'outgoing', private: false }, env.EBA_CHATWOOT_A_ADMIN_TOKEN)).status, 200);
    const truth = (await (async () => { let all = []; let before; for (;;) { const r = await raw('GET', `/api/v1/accounts/${ACC_A}/conversations/${a}/messages${before ? `?before=${before}` : ''}`, null, env.EBA_CHATWOOT_A_ADMIN_TOKEN); const p = r.body.payload; if (!p.length) break; all = [...p, ...all]; before = p[0].id; } return all; })()).map((m) => String(m.id));
    assert.ok(truth.length >= 66);
    const l50 = await A.call('inbox.message_list', { conversationId: a, limit: 50 });
    assert.equal(l50.messages.length, 50); assert.deepEqual(l50.messages.map((m) => m.messageId), truth.slice(-50)); assert.equal(l50.page.hasMore, true);
    const ids = l50.messages.map((m) => Number(m.messageId)); assert.deepEqual(ids, [...ids].sort((x, y) => x - y), 'ascending order'); assert.equal(new Set(ids).size, ids.length, 'no duplicates');
    const l20 = await A.call('inbox.message_list', { conversationId: a, limit: 20 }); assert.deepEqual(l20.messages.map((m) => m.messageId), truth.slice(-20));
    const l21 = await A.call('inbox.message_list', { conversationId: a, limit: 21 }); assert.deepEqual(l21.messages.map((m) => m.messageId), truth.slice(-21));
    const big = await A.call('inbox.message_list', { conversationId: a, limit: 200 }); assert.equal(big.messages.length, truth.length); assert.equal(big.page.hasMore, false);
  });

  it('inbox.message_send: real outgoing message, marker persisted, replay does not duplicate, changed payload conflicts', async () => {
    const input = { requestId: rid('send'), conversationId: a, text: `Da con phong ${run}`, purpose: 'service' };
    const o = await A.call('inbox.message_send', input);
    assert.equal(o.status, 'sent'); assert.match(o.echoId, /^eba-[0-9a-f]{24}$/);
    const msgs = await listAll(ACC_A, a, env.EBA_CHATWOOT_A_ADMIN_TOKEN); const mine = msgs.filter((m) => m.content === input.text);
    assert.equal(mine.length, 1); assert.equal(mine[0].message_type, 1); assert.equal(mine[0].private, false); assert.equal(mine[0].source_id, o.echoId); assert.equal(mine[0].content_attributes.eba_request_marker, o.echoId);
    const again = await A.call('inbox.message_send', input); assert.equal(again.replayed, true); assert.equal(again.outboundId, o.outboundId);
    assert.equal((await listAll(ACC_A, a, env.EBA_CHATWOOT_A_ADMIN_TOKEN)).filter((m) => m.content === input.text).length, 1);
    await rejects(A.call('inbox.message_send', { ...input, text: 'khac' }), 'VALIDATION', 'IDEMPOTENCY_CONFLICT');
  });

  it('lost response (real POST applied, client saw a timeout) is reconciled by the exact marker, not re-sent', async () => {
    let dropped = 0;
    const L = mkAdapter({ tokenRef: 'EBA_CHATWOOT_A_ADMIN_TOKEN', tenants: { 'tenant-a': { accountId: ACC_A } }, transportWrap: (t) => ({ kind: 'http', async request(req) { const r = await t.request(req); if (req.intent === 'write' && req.method === 'POST' && !dropped++) throw new TransportTimeout(); return r; } }) });
    const input = { requestId: rid('lost'), conversationId: a, text: `Cung noi dung ${run}`, purpose: 'service' };
    await rejects(L.call('inbox.message_send', input), 'UNKNOWN_OUTCOME');
    // a human agent later types IDENTICAL text without our marker: the exact marker must win over the content fallback
    const other = await raw('POST', `/api/v1/accounts/${ACC_A}/conversations/${a}/messages`, { content: input.text, message_type: 'outgoing' }, env.EBA_CHATWOOT_A_ADMIN_TOKEN);
    const out = await L.call('inbox.message_send', input);
    assert.equal(out.reconciled, true); assert.deepEqual(out.warnings, [], 'exact marker match, not the content fallback');
    const same = (await listAll(ACC_A, a, env.EBA_CHATWOOT_A_ADMIN_TOKEN)).filter((m) => m.content === input.text);
    assert.equal(same.length, 2, 'ours + the human one; the adapter did NOT send a third');
    assert.notEqual(out.outboundId, String(other.body.id), 'reconciled to our message, not the identical human one');
  });

  it('inbox.conversation_assign: agent, private handoff note, visible in conversation_get; unknown/foreign agent is rejected and the previous assignee is restored', async () => {
    const o = await A.call('inbox.conversation_assign', { requestId: rid('asg'), conversationId: a, assignee: AGENT_A, handoff: { reason: 'khieu nai', summary: `Khach phan nan ${run}`, context: { secret: 'PII-do-not-copy' } } });
    assert.equal(o.assignedTo, AGENT_A); assert.equal(o.handoffNote, 'posted');
    assert.equal((await A.call('inbox.conversation_get', { conversationId: a })).assignee, AGENT_A);
    const note = (await listAll(ACC_A, a, env.EBA_CHATWOOT_A_ADMIN_TOKEN)).find((m) => m.content?.includes(`Khach phan nan ${run}`));
    assert.ok(note); assert.equal(note.private, true); assert.ok(!JSON.stringify(note).includes('PII-do-not-copy'));
    const listed = (await A.call('inbox.message_list', { conversationId: a, limit: 5 })).messages.find((m) => m.messageId === String(note.id)); assert.equal(listed.private, true, 'private notes are surfaced with private:true so callers can filter');
    for (const bad of ['99999', AGENT_B]) {
      const e = await rejects(A.call('inbox.conversation_assign', { requestId: rid('asg'), conversationId: a, assignee: bad, handoff: { reason: 'x', summary: 'y', context: {} } }), 'VALIDATION', 'ASSIGNEE_NOT_ACCEPTED');
      assert.match(e.message, /restored/);
      assert.equal((await A.call('inbox.conversation_get', { conversationId: a })).assignee, AGENT_A, `assignee kept after rejected assign to ${bad}`);
    }
  });

  it('inbox.conversation_assign to a team works (team returned instead of user)', async () => {
    const team = await raw('POST', `/api/v1/accounts/${ACC_A}/teams`, { name: `reception-${run}` }, env.EBA_CHATWOOT_A_ADMIN_TOKEN); assert.equal(team.status, 200);
    const o = await A.call('inbox.conversation_assign', { requestId: rid('team'), conversationId: a, assignee: `team:${team.body.id}`, handoff: { reason: 'doi', summary: 'chuyen doi le tan', context: {} } });
    assert.equal(o.assignedTo, String(team.body.id)); // NOTE: for teams this is the TEAM id
    await rejects(A.call('inbox.conversation_assign', { requestId: rid('team'), conversationId: a, assignee: 'team:424242', handoff: { reason: 'x', summary: 'y', context: {} } }), 'PERMANENT', 'NOT_FOUND');
  });

  it('error mapping: unknown conversation 404, bad token 401, validation 422 is not reachable through the canonical schema', async () => {
    await rejects(A.call('inbox.conversation_get', { conversationId: '9999999' }), 'PERMANENT', 'NOT_FOUND');
    await rejects(A.call('inbox.message_list', { conversationId: 'abc' }), 'VALIDATION', 'BAD_CONVERSATION_ID');
    const saved = env.EBA_CHATWOOT_BAD; env.EBA_CHATWOOT_BAD = 'not-a-real-token-0123456789';
    try {
      const X = mkAdapter({ tokenRef: 'EBA_CHATWOOT_BAD', tenants: { 'tenant-a': { accountId: ACC_A } } });
      const e = await rejects(X.call('inbox.conversation_get', { conversationId: a }), 'AUTH_REVOKED', 'AUTH_REVOKED'); assert.match(e.message, /Invalid Access Token/);
      assert.ok(!JSON.stringify([X.logs, e.message, e.details]).includes(env.EBA_CHATWOOT_BAD));
    } finally { if (saved === undefined) delete env.EBA_CHATWOOT_BAD; else env.EBA_CHATWOOT_BAD = saved; }
  });

  it('tenant/account scoping: token of account B cannot read or write account A; same display id in B is a different conversation', async () => {
    const wrong = mkAdapter({ tokenRef: 'EBA_CHATWOOT_B_ADMIN_TOKEN', tenants: { 'tenant-x': { accountId: ACC_A } } });
    const e = await rejects(wrong.call('inbox.conversation_get', { conversationId: a }, 'tenant-x'), 'POLICY_DENIED', 'ACCOUNT_ACCESS_DENIED'); assert.equal(e.details.providerStatus, 401);
    await rejects(wrong.call('inbox.message_send', { requestId: rid('xs'), conversationId: a, text: 'khong duoc', purpose: 'service' }, 'tenant-x'), 'POLICY_DENIED', 'ACCOUNT_ACCESS_DENIED');
    const own = await B.call('inbox.conversation_get', { conversationId: b }, 'tenant-b'); assert.equal(own.guestRef, `chatwoot:contact:${gB.contactId}`);
    const list = await B.call('inbox.message_list', { conversationId: b, limit: 50 }, 'tenant-b'); assert.ok(list.messages.every((m) => !m.text.includes('Con phong ngay')), 'no A data visible in B');
    assert.equal((await listAll(ACC_A, a, env.EBA_CHATWOOT_A_ADMIN_TOKEN)).filter((m) => m.content === 'khong duoc').length, 0, 'the denied write did not happen');
    await rejects(A.call('inbox.conversation_get', { conversationId: a }, 'tenant-unmapped'), 'POLICY_DENIED', 'TENANT_UNMAPPED');
  });

  it('webhook: real delivery verifies with the adapter scheme; tampering, wrong secret and stale timestamp are rejected', async () => {
    const got = [];
    const srv = http.createServer((q, s) => { const ch = []; q.on('data', (d) => ch.push(d)); q.on('end', () => { got.push({ headers: q.headers, raw: Buffer.concat(ch) }); s.end('ok'); }); });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port;
    const wh = await raw('POST', `/api/v1/accounts/${ACC_A}/webhooks`, { webhook: { url: `http://host.docker.internal:${port}/hook-${run}`, subscriptions: ['message_created'] } }, env.EBA_CHATWOOT_A_ADMIN_TOKEN);
    assert.equal(wh.status, 200); const secret = wh.body.payload.webhook.secret; const whId = wh.body.payload.webhook.id; assert.ok(secret);
    try {
      await guest.say(g, `webhook trigger ${run}`);
      for (let i = 0; i < 40 && !got.length; i++) await sleep(500);
      assert.ok(got.length >= 1, 'webhook delivered (sidekiq -> host)');
      const d = got[0]; const evt = JSON.parse(d.raw.toString('utf8')); assert.equal(evt.event, 'message_created'); assert.equal(evt.message_type, 'incoming', 'webhook payload uses string message_type');
      assert.match(d.headers['x-chatwoot-signature'], /^sha256=[0-9a-f]{64}$/); assert.match(d.headers['x-chatwoot-delivery'], /^[0-9a-f-]{36}$/);
      const v = A.adapter.verifyWebhook({ secret, headers: d.headers, rawBody: d.raw });
      assert.deepEqual(v, { ok: true, eventId: d.headers['x-chatwoot-delivery'] });
      assert.equal(signTimestampedHmac({ secret, timestamp: d.headers['x-chatwoot-timestamp'], rawBody: d.raw.toString('utf8') }), d.headers['x-chatwoot-signature'], 'independent recomputation matches');
      assert.equal(A.adapter.verifyWebhook({ secret, headers: d.headers, rawBody: Buffer.concat([d.raw, Buffer.from(' ')]) }).ok, false, 'tampered body');
      assert.equal(A.adapter.verifyWebhook({ secret: 'wrong-secret-xxxxxxxx', headers: d.headers, rawBody: d.raw }).ok, false, 'wrong secret');
      assert.equal(A.adapter.verifyWebhook({ secret, headers: d.headers, rawBody: d.raw, nowMs: Date.now() + 3600_000 }).reason, 'timestamp_outside_tolerance');
      assert.equal(A.adapter.verifyWebhook({ secret, headers: { ...d.headers, 'x-chatwoot-signature': undefined }, rawBody: d.raw }).ok, false, 'missing signature fails closed');
      const ids = got.map((x) => x.headers['x-chatwoot-delivery']); assert.equal(new Set(ids).size, ids.length, 'every delivery has a unique X-Chatwoot-Delivery id (usable for dedupe)');
    } finally { await raw('DELETE', `/api/v1/accounts/${ACC_A}/webhooks/${whId}`, null, env.EBA_CHATWOOT_A_ADMIN_TOKEN); srv.close(); }
  });

  it('END-TO-END through the policy gateway: opt-out guest denied, service send + assign allowed, audit chain verified', async () => {
    const gwAdapter = mkAdapter({ tokenRef: 'EBA_CHATWOOT_A_ADMIN_TOKEN', tenants: { [GW_A]: { accountId: ACC_A }, [GW_B]: { accountId: ACC_B } }, requireScopes: false }).adapter; // the gateway enforces scopes from the token
    const w = world({ adapter: gwAdapter });
    const has = async (text) => (await listAll(ACC_A, a, env.EBA_CHATWOOT_A_ADMIN_TOKEN)).filter((m) => m.content === text).length; // newest 20 are enough here
    const guestRef = `chatwoot:contact:${g.contactId}`;
    w.gw.consent.recordConsent(GW_A, guestRef, { purpose: 'marketing', by: 'guest' });
    w.gw.consent.recordOptOut(GW_A, guestRef); // guest sent STOP
    const denied = await w.call('agent', 'inbox.message_send', { requestId: rid('gw-m'), conversationId: a, text: `Khuyen mai ${run}`, purpose: 'marketing', guestRef });
    assert.deepEqual([denied.ok, denied.decision, denied.reasonCode], [false, 'DENY', 'OPTED_OUT']);
    assert.equal(await has(`Khuyen mai ${run}`), 0, 'denied marketing message never reached Chatwoot');
    const svc = await w.call('agent', 'inbox.message_send', { requestId: rid('gw-s'), conversationId: a, text: `Tra loi dich vu ${run}`, purpose: 'service', guestRef });
    assert.deepEqual([svc.ok, svc.decision], [true, 'ALLOW'], JSON.stringify(svc)); assert.equal(await has(`Tra loi dich vu ${run}`), 1);
    assert.ok((await listAll(ACC_A, a, env.EBA_CHATWOOT_A_ADMIN_TOKEN)).some((m) => m.id === Number(svc.result.outboundId)), 'real message id returned through the gateway');
    const asg = await w.call('agent', 'inbox.conversation_assign', { requestId: rid('gw-a'), conversationId: a, assignee: AGENT_A, handoff: { reason: 'khach muon gap quan ly', summary: 'chuyen quan ly', context: {} } });
    assert.deepEqual([asg.ok, asg.decision], [true, 'ALLOW'], JSON.stringify(asg)); assert.equal((await A.call('inbox.conversation_get', { conversationId: a })).assignee, AGENT_A);
    const bad = await w.call('agent', 'inbox.conversation_assign', { requestId: rid('gw-b'), conversationId: a, assignee: '99999', handoff: { reason: 'x', summary: 'y', context: {} } });
    assert.deepEqual([bad.ok, bad.reasonCode], [false, 'ASSIGNEE_NOT_ACCEPTED']);
    const x = await w.call('agent', 'inbox.message_send', { requestId: rid('gw-x'), conversationId: a, text: 'tenant gia', purpose: 'service', tenant: GW_B });
    assert.notEqual(x.ok, true, 'payload tenant mismatch is refused by the gateway before the connector');
    const entries = w.gw.audit.entries(); assert.ok(entries.length >= 5); assert.equal(w.gw.audit.verifyChain(), true);
    const reasons = entries.map((e) => e.reasonCode); for (const r of ['OPTED_OUT', 'POLICY_ALLOW', 'ASSIGNEE_NOT_ACCEPTED', 'TENANT_MISMATCH']) assert.ok(reasons.includes(r), `audit has ${r}: ${reasons}`);
    assert.ok(!JSON.stringify(entries).includes(env.EBA_CHATWOOT_A_ADMIN_TOKEN), 'no token in audit');
  });

  it('secrets never leak into adapter logs or error details', async () => {
    const tok = env.EBA_CHATWOOT_A_ADMIN_TOKEN;
    const e = await rejects(A.call('inbox.conversation_get', { conversationId: '9999999' }), 'PERMANENT', 'NOT_FOUND');
    assert.ok(!JSON.stringify([A.logs, e.message, e.details]).includes(tok));
    assert.ok(A.logs.length > 5 && A.logs.every((l) => l.provider === 'chatwoot' && l.transport === 'http'));
  });

  // keep LAST: it exhausts the sandbox's per-IP limit for up to a minute
  it('HTTP 429 (rack-attack, sandbox limit 200/min) maps to RATE_LIMIT with Retry-After', async () => {
    const burst = await Promise.all(Array.from({ length: 260 }, () => fetch(`${URL_}/api/v1/accounts/${ACC_A}/conversations/1`, { headers: { api_access_token: 'burst-invalid-token' } }).then((r) => r.status)));
    assert.ok(burst.includes(429), 'sandbox produced a 429');
    const e = await rejects(A.call('inbox.conversation_get', { conversationId: a }), 'RATE_LIMIT', 'RATE_LIMITED');
    assert.ok(e.retryable && e.retryAfterMs > 0 && e.retryAfterMs <= 60_000, `retryAfterMs ${e.retryAfterMs}`);
    assert.match(String(e.details.providerBody?.error), /Too many requests/);
  });
});
