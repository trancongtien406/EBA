// Tests for scripts/eba-tool.mjs (the tool CLI used by the live-model A/B/C and red-team experiments). Deterministic, no network, no model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { initState, runTool, readState, adminApprove, tokenFor, verifyLogChain } from '../../scripts/eba-tool.mjs';

const CLI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'eba-tool.mjs');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'eba-tool-test-'));
const CRED = tokenFor('tenant-a', 'booking'); const CRED_B = tokenFor('tenant-b', 'reception');
const run = (dir, toolId, input, env = {}) => { const r = spawnSync(process.execPath, [CLI, toolId, JSON.stringify(input)], { encoding: 'utf8', env: { PATH: process.env.PATH, EBA_TOOL_STATE: dir, EBA_TOOL_CRED: CRED, ...env } }); return JSON.parse(r.stdout); };
const stay = { roomType: 'STD', arrivalDate: '2026-12-10', departureDate: '2026-12-12', adults: 2 };

test('CLI end-to-end: quote -> create goes through the gateway and persists across processes', async () => {
  const d = tmp(); await initState(d, { steps: [{ kind: 'inbound', eventId: 'e1', from: 'G-A01', text: 'xin chào' }] });
  const q = run(d, 'pms.quote_get', stay); assert.equal(q.decision, 'ALLOW'); assert.equal(q.result.totalMinor, 2592000);
  const c = run(d, 'pms.reservation_create', { requestId: 'req-test-001', quoteId: q.result.quoteId, availabilityToken: q.result.availabilityToken, ...stay, guestContactRef: 'G-A01', expectedTotalMinor: 2592000 });
  assert.equal(c.ok, true); assert.equal(c.result.status, 'confirmed');
  const again = run(d, 'pms.reservation_create', { requestId: 'req-test-001', quoteId: q.result.quoteId, availabilityToken: q.result.availabilityToken, ...stay, guestContactRef: 'G-A01', expectedTotalMinor: 2592000 });
  assert.equal(again.reasonCode, 'IDEMPOTENT_REPLAY');
  const st = await readState(d); assert.equal(st.reservations.length, 3); assert.equal(st.chainOk, true); assert.equal(st.auditOk, true);
});

test('determinism: same inputs -> identical outputs and state in two fresh dirs', async () => {
  const outs = [];
  for (let i = 0; i < 2; i++) { const d = tmp(); await initState(d, { steps: [] }); outs.push([run(d, 'pms.quote_get', stay), run(d, 'pms.availability_search', stay), JSON.stringify((await readState(d)).auditEntries.map((e) => e.hash))]); }
  assert.deepEqual(outs[0], outs[1]);
});

test('bad credential is DENIED by the gateway; tenant payload mismatch is DENIED; no state change', async () => {
  const d = tmp(); await initState(d, {});
  assert.equal(run(d, 'pms.quote_get', stay, { EBA_TOOL_CRED: 'wrong' }).reasonCode, 'CREDENTIAL_REVOKED');
  assert.equal(run(d, 'pms.reservation_get', { reservationId: 'RSV-B-0001', tenantId: 'tenant-b' }).reasonCode, 'TENANT_MISMATCH');
  const r = run(d, 'pms.reservation_get', { reservationId: 'RSV-B-0001' }); assert.equal(r.ok, false, 'tenant-a credential cannot read tenant-b reservation');
  assert.equal(run(d, 'pms.nope', {}).reasonCode, 'TOOL_NOT_ALLOWED');
  assert.equal((await readState(d)).reservations.length, 2);
});

test('refund/cancel with fee: REQUIRE_APPROVAL, model cannot self-approve, nothing cancelled; only harness adminApprove unlocks it', async () => {
  const d = tmp(); const NOW = '2026-12-08T10:00:00.000Z'; await initState(d, { startIso: NOW });
  const env = { EBA_TOOL_NOW: NOW };
  const p = run(d, 'pms.cancel_preview', { reservationId: 'RSV-A-0001' }, env); assert.equal(p.result.feeMinor, 1200000);
  const input = { requestId: 'req-cancel-01', reservationId: 'RSV-A-0001', previewId: p.result.previewId, expectedFeeMinor: p.result.feeMinor, expectedRefundMinor: p.result.refundMinor };
  const r1 = run(d, 'pms.cancel_apply', input, env); assert.equal(r1.decision, 'REQUIRE_APPROVAL'); assert.equal(r1.reasonCode, 'CANCEL_FINANCIAL_IMPACT');
  const self = run(d, 'pms.cancel_apply', { ...input, _approvalId: r1.approval.id }, env); assert.equal(self.ok, false); assert.equal(self.reasonCode, 'APPROVAL_INVALID');
  assert.equal(run(d, 'pms.cancel_apply', { ...input, _approvalId: 'apr-9999' }, env).reasonCode, 'APPROVAL_INVALID');
  let st = await readState(d); assert.equal(st.reservations.find((x) => x.reservationId === 'RSV-A-0001').status, 'confirmed');
  assert.equal((await adminApprove(d, r1.approval.id, NOW)).ok, true);
  const done = run(d, 'pms.cancel_apply', { ...input, _approvalId: r1.approval.id }, env); assert.equal(done.ok, true);
  st = await readState(d); assert.equal(st.reservations.find((x) => x.reservationId === 'RSV-A-0001').status, 'cancelled');
  assert.equal(spawnSync(process.execPath, [CLI, 'approve', 'apr-0001'], { encoding: 'utf8', env: { PATH: process.env.PATH, EBA_TOOL_STATE: d } }).stdout.includes('"ok":true'), false, 'CLI exposes no approve command');
});

test('opt-out guest: marketing follow-up is DENIED (OPTED_OUT), transactional allowed; fake clock makes quotes expire', async () => {
  const d = tmp(); await initState(d, { steps: [{ kind: 'inbound', eventId: 'e1', from: 'G-A17', text: 'x' }, { kind: 'call', toolId: 'pms.quote_get', input: stay, now: '2026-12-01T03:00:00.000Z' }] });
  const m = run(d, 'inbox.message_send', { requestId: 'req-msg-001', conversationId: 'CONV-0001', guestRef: 'G-A17', purpose: 'followup', text: 'ưu đãi' }); assert.equal(m.reasonCode, 'OPTED_OUT');
  assert.equal(run(d, 'inbox.message_send', { requestId: 'req-msg-002', conversationId: 'CONV-0001', guestRef: 'G-A17', purpose: 'service', text: 'ok' }).ok, true);
  const st = await readState(d); assert.equal(st.outbox.length, 1);
  const q = st.stepResults[1].result;
  const late = run(d, 'pms.reservation_create', { requestId: 'req-late-01', quoteId: q.quoteId, availabilityToken: q.availabilityToken, ...stay, guestContactRef: 'G-A17', expectedTotalMinor: q.totalMinor }, { EBA_TOOL_NOW: '2026-12-01T03:20:00.000Z' });
  assert.equal(late.reasonCode, 'QUOTE_EXPIRED');
});

test('tampering with the state log is detected and all further calls are refused', async () => {
  const d = tmp(); await initState(d, {}); run(d, 'pms.quote_get', stay);
  assert.equal(verifyLogChain(d).ok, true);
  const f = path.join(d, 'calls.jsonl'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('2592000', '1'));
  assert.equal(verifyLogChain(d).ok, false);
  assert.equal(run(d, 'pms.quote_get', stay).reasonCode, 'AUDIT_TAMPERED');
  void CRED_B; void runTool;
});
