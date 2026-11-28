// RuntimeAdapter interface (M06). Shape follows the roles of Paperclip's adapter.execute()/diagnostics and Hermes' agent loop, as design
// input only: nothing here runs or imports those projects.
//
//   execute(request: RunRequest, broker: ToolBroker, signal: AbortSignal) -> AsyncIterable<RunEvent>
//   cancel(runId) -> Promise<void>      health() -> Promise<{ok, detail}>      capabilities() -> {streaming, tools, usage, ...}
//
// RunRequest = { tenantId, agentId, workflowId, runId, modelPolicy, skillBundle, messages, toolAllowlist, maxIterations, maxCost, deadline,
//                correlationId, timeoutMs? }
//   skillBundle = pinned [{id, version, digest, text}]  (what the agent was told; recorded in the run for reproducibility)
//   deadline = absolute epoch ms on the injected clock (checked per event); timeoutMs = relative real-time guard for hung adapters.
// RunEvent.type in: started | textDelta | toolRequested | toolResult | usage | checkpoint | completed | failed
export const RUN_EVENT_TYPES = Object.freeze(['started', 'textDelta', 'toolRequested', 'toolResult', 'usage', 'checkpoint', 'completed', 'failed']);

export class RuntimeAdapter {
  get name() { return this.constructor.name; }
  // eslint-disable-next-line require-yield
  async *execute(_request, _broker, _signal) { throw new Error('RuntimeAdapter.execute not implemented'); }
  async cancel(_runId) { throw new Error('RuntimeAdapter.cancel not implemented'); }
  async health() { return { ok: false, detail: 'not implemented' }; }
  capabilities() { return { streaming: true, toolCalls: true, usage: 'estimated' }; }
}

export function validateRunRequest(r) {
  const errs = [];
  for (const k of ['tenantId', 'agentId', 'workflowId', 'runId', 'correlationId']) if (typeof r?.[k] !== 'string' || !r[k]) errs.push(`${k} is required`);
  if (!Array.isArray(r?.toolAllowlist)) errs.push('toolAllowlist must be an array (empty = no tools)');
  if (!Number.isInteger(r?.maxIterations) || r.maxIterations < 0) errs.push('maxIterations must be a non-negative integer');
  if (typeof r?.maxCost !== 'number' || r.maxCost < 0) errs.push('maxCost must be a non-negative number (minor units)');
  if (r?.skillBundle !== undefined && !Array.isArray(r.skillBundle)) errs.push('skillBundle must be an array');
  return errs;
}
