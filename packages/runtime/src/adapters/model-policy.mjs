// Model gateway policy STUB (M06): choose a model tier by intent and risk; allow fallback only before any side effect, or when a
// checkpoint exists that makes the conversation safely resumable. Model names are placeholders supplied by the host (no vendor ids invented).
const HIGH_RISK_INTENTS = new Set(['cancel', 'refund', 'publish', 'payment', 'price_change']);
const LOW_RISK_INTENTS = new Set(['faq', 'knowledge', 'summarize', 'classify', 'report_read']);

export class ModelPolicy {
  /** @param {{models?:{strong:string,balanced:string,fast:string}, order?:string[]}} o */
  constructor({ models = { strong: 'model:strong', balanced: 'model:balanced', fast: 'model:fast' }, chains = { strong: ['balanced', 'fast'], balanced: ['strong', 'fast'], fast: ['balanced', 'strong'] } } = {}) { this.models = models; this.chains = chains; }
  /** @returns {{tier:string, model:string, reason:string}} */
  select({ intent = 'unknown', risk = 'R1' } = {}) {
    let tier = 'balanced'; let reason = 'default';
    if (['R3', 'R4'].includes(risk) || HIGH_RISK_INTENTS.has(intent)) { tier = 'strong'; reason = `risk ${risk}/intent ${intent}`; }
    else if (['R0', 'R1'].includes(risk) && LOW_RISK_INTENTS.has(intent)) { tier = 'fast'; reason = 'read-only low risk'; }
    return { tier, model: this.models[tier], reason };
  }
  /**
   * @param {{current:string, tried?:string[], state:{sideEffects:number, checkpoint:object|null}}} q
   * @returns {{allowed:boolean, model?:string, reason:string}}
   * Side effects happened and no checkpoint => NOT allowed: the whole conversation must not be replayed on another model without
   * reconciling the external state first (the engine then treats the step as UNKNOWN_OUTCOME).
   */
  fallback({ current, state, tried = [] }) {
    const safe = (state?.sideEffects ?? 0) === 0 || !!state?.checkpoint;
    if (!safe) return { allowed: false, reason: 'side effects occurred without a checkpoint; reconcile before any retry' };
    const tier = Object.keys(this.models).find((t) => this.models[t] === current);
    const next = (this.chains[tier] || []).find((t) => this.models[t] !== current && !tried.includes(this.models[t])) ?? null;
    if (!next) return { allowed: false, reason: 'no further fallback model' };
    return { allowed: true, model: this.models[next], reason: (state?.sideEffects ?? 0) === 0 ? 'no side effects yet' : 'resuming from checkpoint' };
  }
}
