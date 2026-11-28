// PolicySet: loads policies/*.yaml (already parsed objects) into a deterministic rule engine.
// Semantics (documented in docs/policy-gateway.md):
//  * DENY / REQUIRE_APPROVAL / DRY_RUN_ONLY rules whose `when` parses AND whose fact namespaces are available are ENFORCED.
//  * ALLOW rules are annotations (they name the reasonCode of an allowed path); they never widen access.
//  * Rules whose `when` is prose are NARRATIVE: reported by coverage(), enforced only if their reasonCode is a built-in pipeline stage.
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { compileCondition, evaluate, rootsOf } from './expr.mjs';
import { hashPayload } from './util.mjs';
import { GatewayError } from './util.mjs';

export const DECISIONS = Object.freeze(['ALLOW', 'DENY', 'REQUIRE_APPROVAL', 'DRY_RUN_ONLY']);
/** reasonCodes implemented by fixed pipeline stages (not by `when` evaluation). */
export const BUILTIN_REASONS = new Set(['TENANT_MISSING', 'TENANT_MISMATCH', 'TOOL_NOT_ALLOWED', 'SCOPE_MISSING', 'CREDENTIAL_REVOKED', 'SCHEMA_INVALID',
  'OWNERSHIP_UNVERIFIED', 'BUDGET_EXCEEDED', 'RISK_R4_FORBIDDEN', 'KILL_SWITCH_ACTIVE', 'LIVE_WRITES_LOCKED', 'UNTRUSTED_INSTRUCTION', 'APPROVAL_INVALID', 'DRY_RUN',
  'OPTED_OUT', 'CONSENT_MISSING', 'OPTOUT_PRECEDENCE']); // last three: enforced by AR-006/AR-007 + ConsentRegistry
const DEFAULT_LEVELS = { R0: { approval: 'none', autonomous: true }, R1: { approval: 'none', autonomous: true }, R2: { approval: 'owner', autonomous: true }, R3: { approval: 'specific', autonomous: false }, R4: { approval: 'forbidden', autonomous: false } };

export function loadYamlDir(dir) {
  const out = {};
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.yaml')).sort()) out[path.basename(f, '.yaml')] = YAML.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  return out;
}
export function loadManifestsDir(dir) {
  const m = new Map();
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.yaml')).sort()) { const x = YAML.parse(fs.readFileSync(path.join(dir, f), 'utf8')); m.set(x.id, x); }
  return m;
}

export class PolicySet {
  constructor(policies) {
    if (!policies || !policies['default-deny']) throw new GatewayError('POLICY_MISSING', 'default-deny policy missing: gateway fails closed');
    this.policies = policies;
    this.levels = policies['risk-levels']?.levels ?? DEFAULT_LEVELS;
    this.version = policies['approval-rules']?.version ?? '0.0.0';
    this.ttlSeconds = policies['approval-rules']?.approval?.ttl_seconds_default ?? 900;
    this.digest = hashPayload(policies);
    this.rules = [];
    for (const [source, doc] of Object.entries(policies)) {
      for (const r of doc?.rules ?? []) {
        if (!r || !r.id || !DECISIONS.includes(r.decision)) continue;
        const c = typeof r.when === 'string' ? compileCondition(r.when) : { kind: 'narrative', error: 'no when' };
        const status = c.kind === 'expr' ? 'enforced' : r.decision === 'ALLOW' ? 'annotation' : BUILTIN_REASONS.has(r.reasonCode) ? 'builtin' : 'narrative';
        this.rules.push({ id: r.id, source, tool: r.tool ?? null, decision: r.decision, reasonCode: r.reasonCode ?? null, when: r.when ?? null, compiled: c, roots: c.kind === 'expr' ? [...rootsOf(c.ast)] : [], status: c.kind === 'expr' && r.decision === 'ALLOW' ? 'annotation' : status });
      }
    }
  }
  level(risk) { return this.levels[risk]; }
  /** Rules of this tool (or '*') that are enforceable expressions. */
  rulesFor(toolId) { return this.rules.filter((r) => r.tool && (r.tool === toolId || r.tool === '*') && r.compiled.kind === 'expr'); }
  hasConditionalApproval(toolId) { return this.rulesFor(toolId).some((r) => r.decision === 'REQUIRE_APPROVAL' && r.when.trim() !== 'always'); }
  /**
   * Evaluate all enforceable rules for a tool against facts. Returns {matched:[rule], skipped:[{rule, missingRoots}]}.
   * strict=true turns a rule with unavailable fact namespaces into a match (fail closed) for DENY/REQUIRE_APPROVAL.
   */
  evaluate(toolId, facts, { strict = false } = {}) {
    const matched = []; const skipped = [];
    for (const r of this.rulesFor(toolId)) {
      const absent = r.roots.filter((x) => !Object.hasOwn(facts, x));
      if (absent.length) { skipped.push({ id: r.id, missingRoots: absent }); if (strict && r.decision !== 'ALLOW') matched.push(r); continue; }
      if (evaluate(r.compiled.ast, facts).value) matched.push(r);
    }
    return { matched, skipped };
  }
  /** Per-rule enforcement status for auditors: enforced | builtin | annotation | narrative. */
  coverage() { return this.rules.map((r) => ({ id: r.id, source: r.source, tool: r.tool, decision: r.decision, reasonCode: r.reasonCode, status: r.status, roots: r.roots })); }
}
