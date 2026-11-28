// ProviderAdapter base: input/output contract validation, tenant mapping, scope check, retries (reads only),
// idempotency ledger (writes), error taxonomy, safe logging. Provider adapters only implement `handlers`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import Ajv from 'ajv';
import { ProviderError, TransportTimeout, TransportNetworkError, classifyHttp } from './errors.mjs';
import { IdempotencyLedger } from './idempotency.mjs';
import { nullLogger, redactText, redactDeep } from './redact.mjs';
import { noSignatureScheme } from './signature.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PROVIDERS_DIR = path.resolve(HERE, '..');
const MANIFEST_DIR = path.resolve(HERE, '..', '..', 'manifests');
const ajv = new Ajv({ strict: false, allErrors: true });
const validators = new Map();

export function loadToolManifest(id) { return YAML.parse(fs.readFileSync(path.join(MANIFEST_DIR, `${id}.yaml`), 'utf8')); }
export function loadConnector(providerId) { return YAML.parse(fs.readFileSync(path.join(PROVIDERS_DIR, providerId, 'connector.yaml'), 'utf8')); }
function validatorFor(toolId, side) {
  const k = toolId + ':' + side;
  if (!validators.has(k)) validators.set(k, ajv.compile(loadToolManifest(toolId).schema[side]));
  return validators.get(k);
}
const errText = (v) => v.errors.map((e) => `${e.instancePath || '$'} ${e.message}`).join('; ');

export class ProviderAdapter {
  /**
   * @param {{connector:object, transport:object, tenants:Record<string,object>, clock?:{now():number}, logger?:object,
   *          ledger?:IdempotencyLedger, sleep?:(ms:number)=>Promise<void>, requireScopes?:boolean, maxReadRetries?:number}} o
   */
  constructor(o) {
    this.connector = o.connector; this.transport = o.transport; this.tenants = o.tenants || {};
    this.clock = o.clock || { now: () => Date.now() };
    this.logger = o.logger || nullLogger;
    this.ledger = o.ledger || new IdempotencyLedger();
    this.sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.requireScopes = o.requireScopes !== false;
    this.maxReadRetries = o.maxReadRetries ?? 2;
    this.handlers = {};
    this.window = new Map(); // tenant -> [timestamps] for the local per-minute limiter
  }
  get providerId() { return this.connector.providerId; }
  get supportedTools() { return this.connector.supportedTools.filter((t) => this.handlers[t]); }

  _tenant(ctx) {
    const t = this.tenants[ctx?.tenantId];
    if (!ctx?.tenantId || !t) throw new ProviderError('POLICY_DENIED', 'TENANT_UNMAPPED', 'tenant has no provider mapping');
    return t;
  }
  _limit(ctx) {
    const now = this.clock.now(); const per = this.connector.rateLimit.per_minute;
    const w = (this.window.get(ctx.tenantId) || []).filter((x) => now - x < 60_000);
    if (w.length >= per) throw new ProviderError('RATE_LIMIT', 'LOCAL_RATE_LIMIT', 'local per-minute limit reached', { retryAfterMs: 60_000 - (now - w[0]) });
    w.push(now); this.window.set(ctx.tenantId, w);
  }

  /** Low-level provider call. Returns {status, body}; throws ProviderError with the EBA taxonomy. */
  async call({ method = 'GET', path: p, query, body, write = false, headers }) {
    let res;
    try {
      res = await this.transport.request({ method, path: p, query, body, headers, intent: write ? 'write' : 'read', timeoutMs: this.connector.timeoutMs });
    } catch (e) {
      if (e instanceof TransportTimeout || e instanceof TransportNetworkError) {
        throw write ? new ProviderError('UNKNOWN_OUTCOME', 'WRITE_OUTCOME_UNKNOWN', 'no response; the write may or may not have been applied', { cause: e.name })
          : new ProviderError('TRANSIENT', 'PROVIDER_TIMEOUT', 'no response from provider', { cause: e.name });
      }
      if (e instanceof ProviderError) throw e;
      throw new ProviderError('PERMANENT', 'ADAPTER_BUG', redactText(e?.message || 'unexpected error'));
    }
    if (res.status >= 200 && res.status < 300) return res;
    const pm = res.body?.message ?? res.body?.error ?? res.body?.msg ?? res.body?._server_messages ?? '';
    const err = classifyHttp(res.status, { write, headers: res.headers, providerMessage: typeof pm === 'string' ? redactText(pm) : '' });
    err.details = { ...err.details, providerStatus: res.status, providerBody: redactDeep(res.body) };
    throw this.refine(err, res, { write, method, path: p });
  }
  /** Provider adapters may override to re-classify provider-specific errors. */
  refine(err) { return err; }

  async invoke(toolId, ctx, input) {
    const t0 = this.clock.now();
    const manifest = loadToolManifest(toolId);
    let outcome = 'ok'; let errClass = null;
    try {
      if (!this.supportedTools.includes(toolId)) throw new ProviderError('PERMANENT', 'UNSUPPORTED_TOOL', `${this.providerId} does not implement ${toolId}`);
      const vin = validatorFor(toolId, 'input');
      if (!vin(input)) throw new ProviderError('VALIDATION', 'INPUT_INVALID', errText(vin));
      const tenant = this._tenant(ctx);
      const scopes = ctx.scopes;
      if (Array.isArray(scopes) ? !manifest.scopes.every((s) => scopes.includes(s)) : this.requireScopes) {
        throw new ProviderError('POLICY_DENIED', 'SCOPE_DENIED', `missing scope ${manifest.scopes.join(',')}`);
      }
      this._limit(ctx);
      const write = manifest.side_effect !== 'none' && manifest.side_effect !== 'read';
      const run = (flags) => this.handlers[toolId].call(this, ctx, input, tenant, flags || {});
      let value; let replayed = false;
      if (write) {
        if (!input.requestId) throw new ProviderError('VALIDATION', 'REQUEST_ID_REQUIRED', 'writes need requestId');
        const r = await this.ledger.run(`${ctx.tenantId}|${toolId}|${input.requestId}`, input, run);
        value = r.value; replayed = r.replayed;
      } else {
        for (let attempt = 0; ; attempt++) {
          try { value = await run(); break; } catch (e) {
            if (!(e instanceof ProviderError) || !e.retryable || attempt >= this.maxReadRetries) throw e;
            await this.sleep(Math.min(e.retryAfterMs ?? 200 * 2 ** attempt, 30_000));
          }
        }
      }
      const vout = validatorFor(toolId, 'output');
      if (!vout(value)) throw new ProviderError('PERMANENT', 'PROVIDER_SHAPE_MISMATCH', 'adapter produced a non-canonical result: ' + errText(vout));
      return replayed ? { ...value, replayed: true } : value;
    } catch (e) {
      outcome = 'error';
      const pe = e instanceof ProviderError ? e : new ProviderError('PERMANENT', 'ADAPTER_BUG', redactText(e?.message || String(e)));
      errClass = pe.errorClass; throw pe;
    } finally {
      this.logger.info({ event: 'provider.call', provider: this.providerId, tool: toolId, tenantId: ctx?.tenantId, correlationId: ctx?.correlationId, outcome, errorClass: errClass, ms: this.clock.now() - t0, transport: this.transport.kind });
    }
  }

  /** Webhook verification; providers that define a scheme override this. Fails closed. */
  verifyWebhook() { return noSignatureScheme(this.providerId); }
}

export const providerRef = (provider, kind, id) => ({ provider, kind, id: String(id) });
export const isoWithZone = (v, assumeOffset = '+00:00') => {
  if (!v) return undefined;
  const s = String(v);
  if (/(Z|[+-]\d{2}:?\d{2})$/.test(s)) return new Date(s).toISOString();
  return new Date(s.replace(' ', 'T') + assumeOffset).toISOString();
};
