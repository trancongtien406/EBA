import { loadAgentsFromDir, buildOrgChart, createOrchestrator, MemoryStore } from '../../packages/orchestration/index.mjs';

export function makeClock(start = '2026-11-28T00:00:00.000Z') {
  let t = Date.parse(start);
  const clock = () => new Date(t).toISOString();
  clock.advance = (sec) => { t += sec * 1000; };
  return clock;
}
export const realOrg = () => buildOrgChart(loadAgentsFromDir(new URL('../../agents/business/', import.meta.url).pathname));

/** fake ToolBroker standing in for policy-gateway.invoke: records calls, decision programmable per tool */
export function fakeGateway(decisions = {}) {
  const calls = [];
  const invokeTool = async (req) => { calls.push(req); const d = decisions[req.toolId] ?? { decision: 'ALLOW', reasonCode: 'POLICY_ALLOW' }; return typeof d === 'function' ? d(req) : d; };
  return { invokeTool, calls };
}
export function setup({ decisions, config, store = new MemoryStore(), onCancel } = {}) {
  const clock = makeClock(); const gw = fakeGateway(decisions); const org = realOrg();
  const o = createOrchestrator({ org, store, clock, invokeTool: gw.invokeTool, onCancel, config });
  return { o, org, clock, gw, store };
}
