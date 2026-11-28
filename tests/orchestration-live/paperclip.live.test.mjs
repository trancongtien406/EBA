// Gated live test: SKIPPED unless EBA_PAPERCLIP_URL is set (loopback only). Run: EBA_PAPERCLIP_URL=http://127.0.0.1:3199 node --test tests/orchestration-live/paperclip.live.test.mjs
// Matched by the `npm test` glob but self-skips when the env var is unset, so `npm test` stays deterministic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPaperclipLive, assertLoopbackUrl } from '../../packages/orchestration/adapters/paperclip-live.mjs';
import { realOrg } from '../orchestration/helpers.mjs';

const URL_ = process.env.EBA_PAPERCLIP_URL;
const skip = URL_ ? false : 'EBA_PAPERCLIP_URL not set (live Paperclip sandbox not running)';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ECHO = path.join(ROOT, '.sandbox', 'paperclip', 'fixtures', 'echo.sh');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('loopback guard rejects non-loopback / https / credentials', () => {
  assert.equal(assertLoopbackUrl('http://127.0.0.1:3199'), 'http://127.0.0.1:3199');
  for (const bad of ['http://example.com', 'http://192.168.1.5:3100', 'https://127.0.0.1:3199', 'http://user:pw@127.0.0.1:3199']) assert.throws(() => assertLoopbackUrl(bad), RangeError, bad);
});

test('live: EBA org chart -> Paperclip company/agents/task, status read back, run executed by fixed echo script', { skip }, async () => {
  const pc = createPaperclipLive({ baseUrl: URL_ });
  const h = await pc.health(); assert.equal(h.status, 'ok');
  assert.equal(h.deploymentMode, 'local_trusted'); // sandbox must be the loopback trusted instance
  assert.ok((await pc.adapters()).includes('process'));
  const org = realOrg();
  const { company, agentIds } = await pc.createCompanyFromOrg(org, { name: `eba-live-${Date.now()}`, adapterFor: () => ({ adapterType: 'process', adapterConfig: { command: ECHO, cwd: path.dirname(ECHO), timeoutSec: 20 } }) });
  try {
    assert.equal(Object.keys(agentIds).length, org.agents().length);
    const rec = await pc.getAgent(agentIds.reception); assert.equal(rec.reportsTo, agentIds.supervisor); assert.equal(rec.name, 'reception');
    assert.equal((await pc.getAgent(agentIds.supervisor)).reportsTo, null);
    const issue = await pc.createTask(company.id, { title: 'EBA live: availability check', description: 'sandbox task from EBA', assigneeAgentId: agentIds.reception });
    assert.ok(issue.identifier);
    let run = null;
    for (let i = 0; i < 20 && !run; i++) { await sleep(1500); run = (await pc.heartbeatRuns(company.id)).find((r) => r.issueId === issue.id && ['succeeded', 'failed', 'cancelled'].includes(r.status)); }
    assert.ok(run, 'a heartbeat run finished for the task');
    assert.equal(run.status, 'succeeded'); assert.equal(run.exitCode, 0);
    const st = await pc.taskStatus(issue.id); assert.ok(st.ebaState, `unmapped paperclip status ${st.paperclipStatus}`);
  } finally { await pc.deleteCompany(company.id); }
});

test('live: company budget in cents hard-stops (cost event > cap pauses company)', { skip }, async () => {
  const pc = createPaperclipLive({ baseUrl: URL_ });
  const co = await pc.createCompany({ name: `eba-budget-${Date.now()}` });
  try {
    const ag = await pc.createAgent(co.id, { name: 'worker', role: 'general', adapterType: 'http', adapterConfig: { url: 'http://127.0.0.1:9/never' } });
    await pc.setBudgetPolicy(co.id, { amount: 100, unpricedUsagePolicy: 'allow' });
    const cost = (c) => fetch(`${pc.origin}/api/companies/${co.id}/cost-events`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agentId: ag.id, provider: 'test', model: 'fake', costCents: c, billingType: 'metered_api', costStatus: 'reported', occurredAt: new Date().toISOString() }) });
    assert.equal((await cost(60)).status, 201);
    assert.equal((await pc.listCompanies()).find((c) => c.id === co.id).status, 'active');
    assert.equal((await cost(60)).status, 201);
    await sleep(2000);
    const after = (await pc.listCompanies()).find((c) => c.id === co.id); assert.equal(after.status, 'paused'); assert.equal(after.pauseReason, 'budget');
  } finally { await pc.deleteCompany(co.id); }
});
