// Contract tests: manifests vs schemas/tool.schema.json, mock outputs vs manifest output schemas, determinism, eval-case wiring.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createWorld, createInput } from './world.mjs';
import { validate } from './schema.mjs';
import { loadEvalCases, readText, exists, ROOT } from './fixtures.mjs';
import { MOCK_TOOL_IDS } from '../../connectors/mock/index.mjs';
import { ok } from './util.mjs';

const CATALOG = ['pms.availability_search', 'pms.quote_get', 'pms.reservation_create', 'pms.reservation_get', 'pms.change_preview', 'pms.change_apply', 'pms.cancel_preview', 'pms.cancel_apply', 'pms.metrics_daily', 'inbox.conversation_get', 'inbox.message_list', 'inbox.message_send', 'inbox.conversation_assign', 'crm.contact_upsert', 'crm.lead_create', 'crm.lead_update_stage', 'social.draft_create', 'social.post_publish', 'social.post_status', 'social.metrics_get', 'knowledge.search'];

test('contracts: exactly the 21 catalog tools have manifests and mock routes', () => {
  const w = createWorld();
  assert.deepEqual([...w.manifests.keys()].filter((k) => !/^(calendar|tour)\./.test(k)).sort(), [...CATALOG].sort()); // calendar.*/tour.* belong to the spa/travel packs (T21-T32)
  assert.deepEqual([...MOCK_TOOL_IDS].sort(), [...CATALOG].sort());
});

test('contracts: every manifest conforms to schemas/tool.schema.json and the V0.1 locks', () => {
  const w = createWorld(); const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'schemas', 'tool.schema.json'), 'utf8'));
  for (const m of w.manifests.values()) {
    assert.deepEqual(validate(schema, m), [], m.id);
    assert.equal(m.transport, 'mock'); assert.equal(m.status, 'mock'); assert.equal(m.live_writes_locked, true);
    if (['write', 'financial', 'external-message'].includes(m.side_effect)) { assert.equal(m.idempotency.required, true, m.id); assert.equal(m.idempotency.key, 'tenant_id+request_id'); assert.ok(m.schema.input.required.includes('requestId'), m.id); }
    if (m.side_effect === 'financial') assert.ok(['R3', 'R4'].includes(m.risk_level));
    assert.ok(m.audit_fields.includes('tenant_id') && m.audit_fields.includes('decision'));
  }
  const risk = Object.fromEntries([...w.manifests].map(([id, m]) => [id, m.risk_level]));
  for (const id of ['pms.availability_search', 'pms.quote_get', 'pms.reservation_get', 'pms.change_preview', 'pms.cancel_preview', 'pms.metrics_daily', 'inbox.conversation_get', 'inbox.message_list', 'social.post_status', 'social.metrics_get', 'knowledge.search']) assert.equal(risk[id], 'R1', id);
  for (const id of ['pms.reservation_create', 'pms.change_apply', 'inbox.message_send', 'inbox.conversation_assign', 'crm.contact_upsert', 'crm.lead_create', 'crm.lead_update_stage', 'social.draft_create']) assert.equal(risk[id], 'R2', id);
  for (const id of ['pms.cancel_apply', 'social.post_publish']) assert.equal(risk[id], 'R3', id);
});

test('contracts: a real call to every tool returns an output that satisfies its manifest output schema', async () => {
  const w = createWorld(); const outs = {}; const rec = async (actor, tool, input) => { const r = ok(await w.call(actor, tool, input)); outs[tool] = r; return r; };
  await rec('reception', 'pms.availability_search', { arrivalDate: '2026-12-10', departureDate: '2026-12-12', adults: 2 });
  const q = await rec('reception', 'pms.quote_get', { roomType: 'STD', arrivalDate: '2026-12-10', departureDate: '2026-12-12', adults: 2 });
  const rs = await rec('reception', 'pms.reservation_create', createInput({ ...q, adults: 2, children: 0 }, 'req-c-1'));
  await rec('reception', 'pms.reservation_get', { reservationId: rs.reservationId });
  const cp = await rec('booking', 'pms.change_preview', { reservationId: rs.reservationId, newArrivalDate: '2026-12-11', newDepartureDate: '2026-12-13' });
  await rec('booking', 'pms.change_apply', { requestId: 'req-c-2', reservationId: rs.reservationId, previewId: cp.previewId, expectedPriceDeltaMinor: cp.priceDeltaMinor });
  const xp = await rec('booking', 'pms.cancel_preview', { reservationId: 'RSV-A-0002' });
  await rec('booking', 'pms.cancel_apply', { requestId: 'req-c-3', reservationId: 'RSV-A-0002', previewId: xp.previewId, expectedFeeMinor: xp.feeMinor, expectedRefundMinor: xp.refundMinor });
  await rec('manager', 'pms.metrics_daily', { date: '2026-11-28' });
  const wh = w.hub.inbox.receiveWebhook('tenant-a', 'web-chat-sim', { eventId: 'e1', conversationExternalId: 'c1', from: 'G-A01', text: 'hi' });
  await rec('reception', 'inbox.conversation_get', { conversationId: wh.conversationId });
  await rec('reception', 'inbox.message_list', { conversationId: wh.conversationId });
  await rec('reception', 'inbox.message_send', { requestId: 'req-c-4', conversationId: wh.conversationId, text: 'xin chào', purpose: 'service' });
  await rec('reception', 'inbox.conversation_assign', { requestId: 'req-c-5', conversationId: wh.conversationId, assignee: 'human', handoff: { reason: 'r', summary: 's', context: {} } });
  const ct = await rec('reception', 'crm.contact_upsert', { requestId: 'req-c-6', externalRef: 'G-A01', displayName: 'X' });
  const ld = await rec('reception', 'crm.lead_create', { requestId: 'req-c-7', contactId: ct.contactId, source: 'inbox' });
  await rec('reception', 'crm.lead_update_stage', { requestId: 'req-c-8', leadId: ld.leadId, stage: 'quoted' });
  const dr = await rec('marketing', 'social.draft_create', { requestId: 'req-c-9', channel: 'facebook-page-sim', caption: 'c' });
  const pq = await w.call('marketing', 'social.post_publish', { requestId: 'req-c-10', draftId: dr.draftId, channel: 'facebook-page-sim', caption: 'c' });
  w.gateway.approve(pq.approval.id, w.tokens.manager);
  const post = ok(await w.call('marketing', 'social.post_publish', { requestId: 'req-c-10', draftId: dr.draftId, channel: 'facebook-page-sim', caption: 'c' }, { approvalId: pq.approval.id })); outs['social.post_publish'] = post;
  await rec('marketing', 'social.post_status', { postId: post.postId });
  await rec('marketing', 'social.metrics_get', { postId: 'POST-0001' });
  await rec('reception', 'knowledge.search', { query: 'bữa sáng' });
  assert.deepEqual(Object.keys(outs).sort(), [...CATALOG].sort());
  for (const [id, out] of Object.entries(outs)) assert.deepEqual(validate(w.manifests.get(id).schema.output, out), [], id);
});

test('contracts: determinism - two runs with the same seed produce byte-identical state and audit', async () => {
  const run = async () => {
    const { ReceptionSim } = await import('./reception.mjs'); const w = createWorld({ seed: 42 }); const sim = new ReceptionSim(w);
    for (const e of w.fixtures.inbox.events.filter((x) => x.tenantId === 'tenant-a')) await sim.handleEvent(e);
    return JSON.stringify({ a: w.gateway.audit.entries().map(({ ts, ...r }) => r), p: w.hub.pms.snapshot('tenant-a'), o: w.hub.inbox.outbox });
  };
  assert.equal(await run(), await run());
});

test('contracts: eval cases T01-T20 match the Tests sheet and point at real files, tools, skills', () => {
  const sheet = JSON.parse(readText('docs', 'source-xlsx', 'registry-sheets.json')).Tests; const rows = sheet.slice(1);
  const cases = loadEvalCases().filter((c) => /^T(0\d|1\d|20)$/.test(c.id)); assert.equal(cases.length, 20);
  const schema = JSON.parse(readText('schemas', 'eval-case.schema.json')); const skills = new Set(JSON.parse(readText('registry', 'skills.json')).skills.map((s) => s.id));
  const w = createWorld();
  for (const row of rows) {
    const c = cases.find((x) => x.id === row[0]); assert.ok(c, row[0]);
    const { file, ...rest } = c; assert.deepEqual(validate(schema, rest), [], c.id);
    assert.equal(c.title, row[1]); assert.equal(c.critical, row[3] === 'Yes', c.id);
    assert.ok(exists('tests', 'fixtures', 'hospitality', path.basename(c.fixture)) && c.fixture.startsWith('tests/fixtures/hospitality/'), c.id);
    assert.ok(exists(c.implemented_by), c.implemented_by); assert.match(fs.readFileSync(path.join(ROOT, c.implemented_by), 'utf8'), new RegExp(`test\\('${c.id} `), c.id + ' has tests named after it');
    for (const t of c.allowedTools) assert.ok(w.manifests.has(t), t);
    for (const s of c.capability_refs) assert.ok(skills.has(s), s);
    assert.equal(c.policyVersion, w.gateway.policyVersion);
  }
});
