import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createAdapter } from '../../connectors/providers/chatwoot/adapter.mjs';
import { runContractSuite, rejects } from './_suite.mjs';

const B = '/api/v1/accounts/7/conversations';
const tenants = { 'tenant-a': { accountId: 7 } };
const send = { requestId: 'req-send-01', conversationId: '101', text: 'Xin chao, phong con trong.', purpose: 'service' };
const sendW = { prep: async () => ({ tool: 'inbox.message_send', input: send, writeMatch: { method: 'POST', path: `${B}/101/messages`, body: { private: false } } }), mutate: (i) => ({ ...i, text: 'khac' }) };
const assign = { requestId: 'req-asg-001', conversationId: '101', assignee: '12', handoff: { reason: 'payment mismatch', summary: 'Khach hoi hoan tien', context: { quoteId: 'KQ-1' } } };

const { mk, ctx } = runContractSuite({
  id: 'chatwoot', tenants, createAdapter,
  probe: { tool: 'inbox.conversation_get', input: { conversationId: '101' }, match: { method: 'GET', path: `${B}/101` } },
  reads: [
    { tool: 'inbox.conversation_get', input: { conversationId: '101' }, check: (o) => { assert.equal(o.channel, 'whatsapp'); assert.equal(o.assignee, null); assert.equal(o.guestRef, 'chatwoot:contact:55'); } },
    { tool: 'inbox.message_list', input: { conversationId: '101', limit: 5 }, check: (o) => { assert.equal(o.messages.length, 5); assert.equal(o.messages[4].messageId, '40'); assert.match(o.messages[0].at, /Z$/); } },
  ],
  pagination: async (call) => {
    const big = await call('inbox.message_list', { conversationId: '101', limit: 30 });
    assert.deepEqual(big.messages.map((m) => m.messageId).slice(0, 2), ['11', '12']); assert.equal(big.messages.length, 30); assert.equal(big.page.hasMore, true);
    const exact = await call('inbox.message_list', { conversationId: '101', limit: 40 });
    assert.equal(exact.messages.length, 40); assert.equal(exact.messages[0].messageId, '1');
    const small = await call('inbox.message_list', { conversationId: '101', limit: 2 });
    assert.equal(small.messages.length, 2); assert.equal(small.page.limit, 2);
  },
  webhook: { headers: ({ timestamp, signature, eventId }) => ({ 'X-Chatwoot-Timestamp': timestamp, 'X-Chatwoot-Signature': signature, 'X-Chatwoot-Delivery': eventId }) },
  writes: [sendW, { prep: async () => ({ tool: 'inbox.conversation_assign', input: assign, writeMatch: { method: 'POST', path: `${B}/101/assignments` } }), mutate: (i) => ({ ...i, assignee: '13' }) }],
});

describe('chatwoot specifics', () => {
  it('send maps to POST messages with echo_id; assignment numeric ids only; handoff context is not copied', async () => {
    const m = mk(); await m.call('inbox.message_send', send);
    const w = m.transport.writeCalls[0]; assert.equal(w.body.message_type, 'outgoing'); assert.match(w.body.echo_id, /^eba-[0-9a-f]{24}$/);
    await rejects(m.call('inbox.conversation_assign', { ...assign, requestId: 'req-asg-002', assignee: 'agent-bob' }), 'VALIDATION', 'BAD_ASSIGNEE');
    await rejects(m.call('inbox.message_list', { conversationId: 'abc' }), 'VALIDATION', 'BAD_CONVERSATION_ID');
    const m2 = mk(); const out = await m2.call('inbox.conversation_assign', assign);
    assert.equal(out.handoffNote, 'posted'); const note = m2.transport.writeCalls[1].body;
    assert.equal(note.private, true); assert.ok(!JSON.stringify(note).includes('KQ-1'));
  });
  it('after UNKNOWN_OUTCOME the retry looks for the message first and does not double-send', async () => {
    const m = mk(); m.transport.inject({ method: 'POST', path: `${B}/101/messages` }, { fault: 'timeout' });
    await rejects(m.call('inbox.message_send', send), 'UNKNOWN_OUTCOME');
    m.transport.inject({ method: 'GET', path: `${B}/101/messages` }, { status: 200, body: { payload: [{ id: 777, content: send.text, message_type: 1, status: 'sent', created_at: 1796000500 }] } });
    const out = await m.call('inbox.message_send', send);
    assert.equal(out.reconciled, true); assert.equal(out.outboundId, '777'); assert.equal(m.transport.writeCalls.length, 1);
  });
  it('after UNKNOWN_OUTCOME with nothing found it re-sends exactly once', async () => {
    const m = mk(); m.transport.inject({ method: 'POST', path: `${B}/101/messages` }, { fault: 'timeout' });
    await rejects(m.call('inbox.message_send', send), 'UNKNOWN_OUTCOME');
    const out = await m.call('inbox.message_send', send); assert.equal(out.outboundId, '900'); assert.equal(m.transport.writeCalls.length, 2);
  });
  it('handoff note failure is reported, not hidden, and does not fail the assignment', async () => {
    const m = mk(); m.transport.inject({ method: 'POST', path: `${B}/101/messages` }, { status: 500, body: {} });
    const out = await m.call('inbox.conversation_assign', assign); assert.equal(out.handoffNote, 'failed'); assert.match(out.warnings[0], /HANDOFF_NOTE_FAILED/);
  });
});
