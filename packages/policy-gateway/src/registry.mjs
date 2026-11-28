// ConnectorRegistry: the only way the gateway reaches a provider. Adapters are injected, never hardcoded.
// Adapter contract: { invoke(toolId, ctx, input) -> Promise<result> } ; ctx = {tenantId, actorId, correlationId, signal, credentialRef?}.
// Throw ConnectorError(code) for failures: TIMEOUT => outcome unknown, CREDENTIAL_REVOKED => connector suspended.
import { ConnectorError } from './util.mjs';

export class ConnectorRegistry {
  #byTool = new Map(); #byProvider = new Map(); #fallback = null;
  /** Route a specific tool id to an adapter. */
  registerTool(toolId, adapter) { this.#byTool.set(toolId, adapter); return this; }
  /** Route every tool whose manifest `provider` equals providerId (mock + provider adapters share this path). */
  registerProvider(providerId, adapter) { this.#byProvider.set(providerId, adapter); return this; }
  /** Adapter used when nothing more specific matches (e.g. the mock hub). */
  setDefault(adapter) { this.#fallback = adapter; return this; }
  resolve(toolId, manifest) { return this.#byTool.get(toolId) ?? (manifest && this.#byProvider.get(manifest.provider)) ?? this.#fallback ?? null; }
  async invoke(toolId, ctx, input, manifest) {
    const a = this.resolve(toolId, manifest);
    if (!a) throw new ConnectorError('NO_ADAPTER', `no connector registered for ${toolId}`);
    return a.invoke(toolId, ctx, input);
  }
  /** Wrap an object exposing invoke(toolId, ctx, input) (the V0.1 mock hub). Looked up lazily so monkeypatching works. */
  static fromHub(hub) { return new ConnectorRegistry().setDefault({ invoke: (t, c, i) => hub.invoke(t, c, i) }); }
}
