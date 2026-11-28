// Glue between the durable engine and a RuntimeAdapter: runs one `agent` step under runWithLimits with a per-run ToolBroker.
// Model fallback is attempted only when the ModelPolicy says it is safe (no side effects yet, or a checkpoint exists).
import { runWithLimits } from './adapters/limits.mjs';
import { ToolBroker } from './adapters/tool-broker.mjs';

export function createAgentRunner({ adapter, modelPolicy = null, skillBundle = [], maxIterations = 8, maxCost = 0, timeoutMs = 60000 }) {
  return async function agentRunner({ runtime, rc, spec, binding, api }) {
    const cfg = binding.agent; const allowlist = cfg.toolAllowlist ?? [];
    let model = modelPolicy?.select({ intent: cfg.intent, risk: cfg.risk }) ?? null;
    const usage = { estimated: true, tokensIn: 0, tokensOut: 0, costMinor: 0 };
    const tried = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      const token = runtime.tokenFor(rc.tenantId, spec.actor ?? 'reception', { toolAllowlist: allowlist });
      const broker = new ToolBroker({ gateway: runtime.gateway, token, allowlist, tenantId: rc.tenantId, correlationId: rc.correlationId, runId: rc.runId, maxCalls: cfg.maxIterations ?? maxIterations, isWrite: (t) => runtime.isWrite(t) });
      const request = {
        tenantId: rc.tenantId, agentId: spec.actor ?? 'agent', workflowId: rc.workflowId, runId: rc.runId, correlationId: rc.correlationId, modelPolicy: model, skillBundle: cfg.skillBundle ?? skillBundle,
        messages: cfg.messages ? cfg.messages(api) : [], toolAllowlist: allowlist, maxIterations: cfg.maxIterations ?? maxIterations, maxCost: cfg.maxCost ?? maxCost, deadline: cfg.deadline ?? null, timeoutMs: cfg.timeoutMs ?? timeoutMs,
      };
      if (model) tried.push(model.model);
      const r = await runWithLimits(adapter, request, broker, { clock: runtime.clock });
      usage.tokensIn += r.usage.tokensIn; usage.tokensOut += r.usage.tokensOut; usage.costMinor += r.usage.costMinor; usage.estimated = usage.estimated && r.usage.estimated;
      if (r.ok) return { ok: true, text: r.text, result: { text: r.text, toolCalls: r.toolCalls, model: model?.model ?? null }, usage };
      const code = r.failure?.code ?? 'AGENT_FAILED';
      const fb = modelPolicy && model ? modelPolicy.fallback({ current: model.model, tried, state: { sideEffects: broker.sideEffects, checkpoint: r.lastCheckpoint } }) : { allowed: false };
      if (code === 'MODEL_ERROR' && fb.allowed) { model = { ...model, model: fb.model, reason: fb.reason }; continue; }
      const unknown = broker.sideEffects > 0 && !r.lastCheckpoint;
      return { ok: false, cls: unknown ? 'UNKNOWN_OUTCOME' : (['TIMEOUT', 'MODEL_ERROR'].includes(code) ? 'TRANSIENT' : 'PERMANENT'), code, detail: r.failure?.message, usage };
    }
    return { ok: false, cls: 'PERMANENT', code: 'FALLBACK_EXHAUSTED', usage };
  };
}
