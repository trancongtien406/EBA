// MockAdapter: deterministic, scripted RuntimeAdapter for contract tests and demos. No model, no network.
// script = array of directives (or a function (request) => array, e.g. to behave differently per model), consumed in order:
//   {say:'text'} {tool:{toolId,input,approvalId?}} {usage:{tokensIn,tokensOut,costMinor,estimated?}} {checkpoint:{...}}
//   {wait:ms}  (abortable sleep on real timers; use only for timeout/cancel tests)   {hang:true} (never yields until aborted)
//   {fail:'message'} {final:'text'}
import { RuntimeAdapter } from './runtime-adapter.mjs';

export class MockAdapter extends RuntimeAdapter {
  constructor({ script = [], name = 'mock' } = {}) { super(); this.script = script; this.id = name; this.cancelled = new Set(); this.executions = 0; }
  get name() { return this.id; }
  async *execute(request, broker, signal) {
    this.executions += 1;
    yield { type: 'started', runId: request.runId, adapter: this.id };
    const script = typeof this.script === 'function' ? this.script(request) : this.script;
    for (const step of script) {
      if (signal?.aborted || this.cancelled.has(request.runId)) { yield { type: 'failed', code: 'CANCELLED', message: 'aborted by caller' }; return; }
      if (step.say !== undefined) yield { type: 'textDelta', text: step.say };
      else if (step.usage) yield { type: 'usage', ...step.usage };
      else if (step.checkpoint) yield { type: 'checkpoint', data: step.checkpoint };
      else if (step.tool) {
        yield { type: 'toolRequested', toolId: step.tool.toolId, input: step.tool.input };
        const r = await broker.request(step.tool);
        yield { type: 'toolResult', toolId: step.tool.toolId, ok: !!r.ok, decision: r.decision, reasonCode: r.reasonCode, result: r.result };
      } else if (step.wait !== undefined || step.hang) {
        await new Promise((resolve) => {
          const t = step.hang ? null : setTimeout(resolve, step.wait);
          const done = () => { if (t) clearTimeout(t); resolve(); };
          signal?.addEventListener('abort', done, { once: true });
        });
      } else if (step.fail) { yield { type: 'failed', code: 'MODEL_ERROR', message: step.fail }; return; }
      else if (step.final !== undefined) { yield { type: 'completed', text: step.final }; return; }
    }
    yield { type: 'completed', text: '' };
  }
  async cancel(runId) { this.cancelled.add(runId); }
  async health() { return { ok: true, detail: 'mock adapter ready' }; }
  capabilities() { return { streaming: true, toolCalls: true, usage: 'scripted' }; }
}
