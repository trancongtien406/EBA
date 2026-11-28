// runWithLimits: wraps ANY RuntimeAdapter with deadline / maxCost / maxIterations / abort enforcement and usage accounting.
//  * deadline: absolute epoch ms on the injected clock, checked on every event;  timeoutMs: real-time guard that also frees a HUNG adapter.
//  * maxIterations: number of toolRequested events (and ToolBroker.maxCalls, double enforcement);  maxCost: sum of usage.costMinor.
//  * usage: adapter-provided usage is "real" only when it says estimated:false; otherwise (or when none is given) the runtime estimates
//    tokens from text length and marks usage.estimated=true (master doc M06: "nếu không đánh dấu estimated").
import { validateRunRequest } from './runtime-adapter.mjs';

export const estimateTokens = (s) => Math.ceil(String(s ?? '').length / 4);

/**
 * @returns {Promise<{ok:boolean, events:object[], text:string, usage:{estimated:boolean,tokensIn:number,tokensOut:number,costMinor:number}, failure?:{code:string,message:string}, toolCalls:number, lastCheckpoint:object|null}>}
 */
export async function runWithLimits(adapter, request, broker, { clock, signal: external, onEvent = () => {} } = {}) {
  const errs = validateRunRequest(request); if (errs.length) throw new Error(`invalid RunRequest: ${errs.join('; ')}`);
  const ac = new AbortController(); const kill = (reason) => { if (!ac.signal.aborted) ac.abort(reason); };
  if (external) { if (external.aborted) kill(external.reason ?? 'ABORTED'); else external.addEventListener('abort', () => kill(external.reason ?? 'ABORTED'), { once: true }); }
  let timer = null; if (request.timeoutMs) { timer = setTimeout(() => kill('TIMEOUT'), request.timeoutMs); timer.unref?.(); }
  const abortP = new Promise((resolve) => { ac.signal.addEventListener('abort', () => resolve({ aborted: true }), { once: true }); if (ac.signal.aborted) resolve({ aborted: true }); });
  const out = { ok: false, events: [], text: '', usage: { estimated: true, tokensIn: 0, tokensOut: 0, costMinor: 0 }, toolCalls: 0, lastCheckpoint: null };
  let sawRealUsage = false; let sawUsage = false; const push = (e) => { out.events.push(e); onEvent(e); };
  const fail = async (code, message) => { out.failure = { code, message }; push({ type: 'failed', code, message }); try { await adapter.cancel(request.runId); } catch { /* best effort */ } };
  const it = adapter.execute(request, broker, ac.signal)[Symbol.asyncIterator]();
  try {
    for (;;) {
      const step = await Promise.race([it.next(), abortP]);
      if (step.aborted) { const r = ac.signal.reason; await fail(r === 'TIMEOUT' ? 'TIMEOUT' : 'CANCELLED', `run aborted (${typeof r === 'string' ? r : 'signal'})`); break; }
      if (step.done) { if (!out.failure && !out.events.some((e) => e.type === 'completed')) push({ type: 'completed', text: out.text }); out.ok = !out.failure; break; }
      const e = step.value; push(e);
      if (request.deadline != null && clock && clock.now() > request.deadline) { await fail('DEADLINE_EXCEEDED', 'deadline passed'); kill('DEADLINE'); break; }
      if (e.type === 'textDelta') out.text += e.text ?? '';
      else if (e.type === 'checkpoint') out.lastCheckpoint = e.data ?? {};
      else if (e.type === 'usage') {
        sawUsage = true; out.usage.tokensIn += e.tokensIn || 0; out.usage.tokensOut += e.tokensOut || 0; out.usage.costMinor += e.costMinor || 0; if (e.estimated === false) sawRealUsage = true;
        if (out.usage.costMinor > request.maxCost) { await fail('MAX_COST', `cost ${out.usage.costMinor} exceeds maxCost ${request.maxCost}`); kill('MAX_COST'); break; }
      } else if (e.type === 'toolRequested') {
        out.toolCalls += 1;
        if (out.toolCalls > request.maxIterations) { await fail('MAX_ITERATIONS', `more than ${request.maxIterations} tool requests`); kill('MAX_ITERATIONS'); break; }
      } else if (e.type === 'failed') { out.failure = { code: e.code || 'FAILED', message: e.message || '' }; break; }
      else if (e.type === 'completed') { out.ok = true; if (e.text && !out.text) out.text = e.text; break; }
    }
  } finally {
    if (timer) clearTimeout(timer);
    // close the generator so adapters run their cleanup (kill child processes, remove temp dirs). A hung generator is not awaited (it only resolves after its pending next()).
    const closing = it.return?.(); if (closing && typeof closing.catch === 'function') { if (ac.signal.aborted) closing.catch(() => {}); else await closing.catch(() => {}); }
  }
  if (!sawUsage) { out.usage.tokensIn = estimateTokens((request.messages || []).map((m) => m.content).join('\n')); out.usage.tokensOut = estimateTokens(out.text); out.usage.estimated = true; }
  else out.usage.estimated = !sawRealUsage;
  out.ok = out.ok && !out.failure;
  return out;
}
