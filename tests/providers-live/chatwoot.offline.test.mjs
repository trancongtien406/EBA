// Deterministic regression tests (recorded transport, no network) for adapter behaviour discovered in the live trial (docs/providers/chatwoot-live-trial.md).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createAdapter } from '../../connectors/providers/chatwoot/adapter.mjs';
import { RecordedTransport, loadFixtureFile } from '../../connectors/providers/_shared/transport.mjs';
import { ProviderError } from '../../connectors/providers/_shared/errors.mjs';
import { loadConnector, loadToolManifest } from '../../connectors/providers/_shared/adapter-base.mjs';

const B = '/api/v1/accounts/7/conversations';
const scopes = [...new Set(loadConnector('chatwoot').supportedTools.flatMap((t) => loadToolManifest(t).scopes))];
const ctx = { tenantId: 'tenant-a', actorId: 'a', correlationId: 'c', scopes };
const fixture = loadFixtureFile(new URL('../../connectors/providers/chatwoot/fixtures/chatwoot.json', import.meta.url).pathname);
let t0 = Date.parse('2026-12-01T00:00:00Z');
const mk = () => { const transport = new RecordedTransport([fixture]); const adapter = createAdapter({ transport, tenants: { 'tenant-a': { accountId: 7 } }, clock: { now: () => (t0 += 61_000) }, sleep: async () => {} }); return { transport, call: (tool, input) => adapter.invoke(tool, ctx, input) }; };
const rejects = async (p, cls, code) => { try { await p; } catch (e) { assert.ok(e instanceof ProviderError, String(e?.stack)); assert.equal(e.errorClass, cls); assert.equal(e.code, code); return e; } assert.fail('expected rejection'); };
const asg = { requestId: 'req-asg-100', conversationId: '101', assignee: '12', handoff: { reason: 'r', summary: 's', context: {} } };

describe('chatwoot adapter: behaviours learned from the live sandbox (replayed offline)', () => {
  it('fixture is labelled as re-aligned with real 4.20.2 shapes', () => assert.match(fixture.note, /4\.20\.2/));
  it('assign: Chatwoot answers 200 + null for an unknown agent AND clears the assignee => error, previous assignee restored', async () => {
    const m = mk();
    m.transport.inject({ method: 'GET', path: `${B}/101` }, { status: 200, body: { id: 101, meta: { channel: 'Channel::Api', sender: { id: 55 }, assignee: { id: 5 } }, messages: [], status: 'open' } });
    m.transport.inject({ method: 'POST', path: `${B}/101/assignments`, body: { assignee_id: 12 } }, { status: 200, body: null });
    m.transport.inject({ method: 'POST', path: `${B}/101/assignments`, body: { assignee_id: 5 } }, { status: 200, body: { id: 5, name: 'prev' } });
    const e = await rejects(m.call('inbox.conversation_assign', asg), 'VALIDATION', 'ASSIGNEE_NOT_ACCEPTED');
    assert.match(e.message, /restored/); assert.equal(m.transport.writeCalls.length, 2); assert.equal(m.transport.writeCalls[1].body.assignee_id, 5);
    assert.ok(!m.transport.writeCalls.some((c) => c.body.private), 'no handoff note on a failed assignment');
  });
  it('assign: null with no previous assignee does not try to restore', async () => {
    const m = mk(); m.transport.inject({ method: 'POST', path: `${B}/101/assignments` }, { status: 200, body: null });
    const e = await rejects(m.call('inbox.conversation_assign', asg), 'VALIDATION', 'ASSIGNEE_NOT_ACCEPTED'); assert.match(e.message, /previous assignee none/); assert.equal(m.transport.writeCalls.length, 1);
  });
  it('401 "not authorized to access this account" is a tenant denial, a plain 401 is a revoked credential', async () => {
    const m = mk(); m.transport.inject({ method: 'GET', path: `${B}/101` }, { status: 401, body: { error: 'You are not authorized to access this account' } });
    await rejects(m.call('inbox.conversation_get', { conversationId: '101' }), 'POLICY_DENIED', 'ACCOUNT_ACCESS_DENIED');
    m.transport.inject({ method: 'GET', path: `${B}/101` }, { status: 401, body: { error: 'Invalid Access Token' } });
    await rejects(m.call('inbox.conversation_get', { conversationId: '101' }), 'AUTH_REVOKED', 'AUTH_REVOKED');
  });
  it('send writes source_id + content_attributes marker; reconcile prefers the exact marker over an identical human message', async () => {
    const m = mk(); const input = { requestId: 'req-send-77', conversationId: '101', text: 'Cung noi dung', purpose: 'service' };
    m.transport.inject({ method: 'POST', path: `${B}/101/messages` }, { fault: 'timeout' });
    await rejects(m.call('inbox.message_send', input), 'UNKNOWN_OUTCOME', 'WRITE_OUTCOME_UNKNOWN');
    const body = m.transport.writeCalls[0].body; assert.equal(body.source_id, body.echo_id); assert.equal(body.content_attributes.eba_request_marker, body.echo_id);
    const base = { content: input.text, message_type: 1, private: false, status: 'sent', created_at: 1796000500 };
    m.transport.inject({ method: 'GET', path: `${B}/101/messages` }, { status: 200, body: { payload: [{ ...base, id: 1001, content_attributes: {}, source_id: null }, { ...base, id: 1002, content_attributes: { eba_request_marker: body.echo_id }, source_id: body.echo_id }] } });
    const out = await m.call('inbox.message_send', input); assert.equal(out.outboundId, '1002'); assert.equal(out.reconciled, true); assert.deepEqual(out.warnings, []); assert.equal(m.transport.writeCalls.length, 1);
  });
  it('message_list derives senderType from sender.type when sender_type is absent (real list endpoint)', async () => {
    const m = mk(); m.transport.inject({ method: 'GET', path: `${B}/101/messages` }, { status: 200, body: { payload: [{ id: 5, content: 'x', message_type: 0, created_at: 1796000000, private: false, status: 'sent', sender: { id: 1, type: 'contact' } }, { id: 6, content: 'y', message_type: 1, created_at: 1796000001, private: true, status: 'sent', sender: { id: 2, type: 'user' } }] } });
    const o = await m.call('inbox.message_list', { conversationId: '101', limit: 2 }); assert.deepEqual(o.messages.map((x) => x.senderType), ['Contact', 'User']); assert.equal(o.messages[1].private, true);
  });
});
