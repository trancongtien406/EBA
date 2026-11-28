// Authenticator: token -> {tenantId, actorId, role, scopes, toolAllowlist}. Tenant ALWAYS comes from here, never from a prompt.
// Only sha256(token) is stored/compared, so raw tokens never sit in gateway state or stores.
import crypto from 'node:crypto';
import { sha256 } from './util.mjs';

export class TokenAuthenticator {
  #byHash = new Map(); #n = 0;
  /** @param {{clock:{now():number}, tokenFactory?:(p:object,n:number)=>string}} o */
  constructor({ clock, tokenFactory = null }) { this.clock = clock; this.tokenFactory = tokenFactory || (() => 'eba_tok_' + crypto.randomBytes(24).toString('hex')); }
  issueToken({ tenantId, actorId, role, scopes, toolAllowlist = null, expiresAt = null }) {
    if (!tenantId || !actorId) throw new Error('tenantId and actorId are required');
    this.#n += 1; const token = this.tokenFactory({ tenantId, actorId }, this.#n);
    this.#byHash.set(sha256(token), { tenantId, actorId, role, scopes: [...(scopes || [])], toolAllowlist: toolAllowlist ? [...toolAllowlist] : null, revoked: false, expiresAt: expiresAt ? Date.parse(expiresAt) : null });
    return token;
  }
  revokeToken(token) { const x = this.#byHash.get(sha256(String(token))); if (x) x.revoked = true; }
  /** @returns {{status:'ok'|'unknown'|'revoked'|'expired', principal?:object}} */
  authenticate(token) {
    if (typeof token !== 'string' || !token) return { status: 'unknown' };
    const p = this.#byHash.get(sha256(token));
    if (!p) return { status: 'unknown' };
    const principal = { tenantId: p.tenantId, actorId: p.actorId, role: p.role, scopes: p.scopes, toolAllowlist: p.toolAllowlist };
    if (p.revoked) return { status: 'revoked', principal };
    if (p.expiresAt !== null && this.clock.now() >= p.expiresAt) return { status: 'expired', principal };
    return { status: 'ok', principal };
  }
}
