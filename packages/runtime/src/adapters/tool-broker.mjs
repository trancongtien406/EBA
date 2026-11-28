// ToolBroker (M06): the ONLY capability an agent runtime receives. It forwards tool requests to the policy gateway (M03) and nothing else:
// no shell, no raw DB handle, no provider secrets, no token (the bearer token lives in a private field and never appears in events/errors).
// Requests outside the run's allowlist are denied locally (and the run's token should carry the same allowlist so the gateway denies them too).
const FORBIDDEN_PREFIX = /^(shell|exec|bash|sh|sql|db|database|fs|file|http|net|secret|secrets|env|credential|credentials)[._]/i;
const TOOL_ID = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;

export class ToolBroker {
  #token; #gateway;
  /**
   * @param {{gateway:{invoke:Function}, token:string, allowlist:string[], tenantId:string, correlationId:string, runId?:string,
   *   maxCalls?:number, isWrite?:(toolId:string)=>boolean, onEvent?:(e:object)=>void}} o
   */
  constructor({ gateway, token, allowlist = [], tenantId, correlationId, runId = null, maxCalls = Infinity, isWrite = () => false, onEvent = () => {} }) {
    this.#gateway = gateway; this.#token = token; this.allowlist = Object.freeze([...allowlist]); this.tenantId = tenantId; this.correlationId = correlationId; this.runId = runId;
    this.maxCalls = maxCalls; this.isWrite = isWrite; this.onEvent = onEvent; this.calls = 0; this.writes = 0; this.denied = 0;
  }
  /** Tools this run may ask for (ids only; schemas come from the manifests the host already holds). */
  catalog() { return [...this.allowlist]; }
  get sideEffects() { return this.writes; }
  #deny(toolId, reasonCode, detail) {
    this.denied += 1; this.onEvent({ type: 'broker.denied', toolId, reasonCode, detail });
    return { ok: false, decision: 'DENY', reasonCode, detail, policyVersion: null, correlationId: this.correlationId, brokerDenied: true };
  }
  async request({ toolId, input, approvalId, dryRun } = {}) {
    if (typeof toolId !== 'string' || !TOOL_ID.test(toolId) || FORBIDDEN_PREFIX.test(toolId)) return this.#deny(String(toolId).slice(0, 60), 'TOOL_NOT_ALLOWED', 'not_a_business_tool');
    if (!this.allowlist.includes(toolId)) return this.#deny(toolId, 'TOOL_NOT_ALLOWED', 'outside_run_allowlist');
    if (this.calls >= this.maxCalls) return this.#deny(toolId, 'BUDGET_EXCEEDED', 'max_iterations');
    this.calls += 1;
    const resp = await this.#gateway.invoke({ token: this.#token, toolId, input, approvalId, dryRun, correlationId: this.correlationId, origin: 'agent' });
    if (resp && resp.ok && this.isWrite(toolId)) this.writes += 1;
    return resp;
  }
  toJSON() { return { tenantId: this.tenantId, allowlist: this.allowlist, calls: this.calls }; } // never serialises the token
}
