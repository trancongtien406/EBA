// `eba approvals list|approve|reject`: human approval console over the gateway FileStore in `<workspace>/.eba/state/`.
// The local operator is a trusted principal (the person at the terminal); approvals are still bound to payload hash, tenant, tool, actor,
// policy version and TTL by the gateway, and the requesting agent can never approve its own request.
import { CliError, EXIT } from '../core.mjs';
import { openWorkspace } from '../../../runtime/src/workspace.mjs';

function open(ws) {
  try { return openWorkspace(ws); } catch (e) { throw new CliError(e.message, e.missing ? EXIT.MISSING_DEPENDENCY : EXIT.VALIDATION); }
}
const row = (a) => ({ id: a.id, tenant: a.tenantId, tool: a.toolId, risk: a.riskLevel, reason: a.reasonCode, state: a.state, requestedBy: a.requestedBy, expiresAt: a.expiresAt });
const COLS = ['id', 'tenant', 'tool', 'risk', 'reason', 'state', 'requestedBy', 'expiresAt'];

const list = {
  name: 'approvals list', summary: 'list pending approvals (redacted payloads); --all includes decided/expired', usage: 'eba approvals list [--all] [--tenant <id>] [--dir <workspace>]', positionals: 0,
  options: { all: { type: 'boolean', description: 'include approved/rejected/consumed/expired' }, tenant: { type: 'string', description: 'only this tenant' } },
  run({ ws, opts, out }) {
    const w = open(ws);
    try {
      const all = opts.all ? w.store.collection('approvals').values() : w.gateway.listPending({});
      const rows = all.filter((a) => !opts.tenant || a.tenantId === opts.tenant).map(row);
      if (!rows.length) out.line(opts.all ? 'no approvals recorded' : 'no pending approvals'); else out.table(rows, COLS);
      if (!opts.all) for (const a of w.gateway.listPending({}).filter((x) => !opts.tenant || x.tenantId === opts.tenant)) out.line(`  ${a.id} payload: ${JSON.stringify(a.payloadRedacted)} hash: ${a.actionHash.slice(0, 16)}`);
      return { approvals: rows };
    } finally { w.close(); }
  },
};
const decide = (name, verb) => ({
  name: `approvals ${name}`, summary: `${name} a pending approval`, usage: `eba approvals ${name} <approvalId> [--role owner|manager|admin] ${name === 'reject' ? '[--reason <text>] ' : ''}[--dir <workspace>]`, positionals: 1,
  options: { role: { type: 'string', description: 'approver role (default owner); R3 needs owner|manager|admin' }, ...(name === 'reject' ? { reason: { type: 'string', description: 'rejection reason (audited, redacted)' } } : {}) },
  run({ ws, args, opts, out }) {
    const w = open(ws);
    try {
      const a = w.gateway.getApproval(args[0]); if (!a) throw new CliError(`unknown approval ${args[0]}`, EXIT.MISSING_DEPENDENCY);
      const token = w.operatorToken(a.tenantId, opts.role ?? 'owner');
      const r = name === 'approve' ? w.gateway.approve(a.id, token) : w.gateway.reject(a.id, token, opts.reason ?? '');
      if (!r.ok) { out.line(`denied: ${r.reasonCode}${r.detail ? ` (${r.detail})` : ''}`); return { exitCode: EXIT.POLICY_DENIED, approvalId: a.id, decision: r.decision, reasonCode: r.reasonCode, detail: r.detail }; }
      out.line(`${a.id} ${name === 'approve' ? 'approved' : 'rejected'} (${a.toolId}, ${a.reasonCode}); the waiting run resumes on the next runtime tick (eba demo hotel-001 --resume).`);
      return { approvalId: a.id, state: w.gateway.getApproval(a.id).state, reasonCode: r.reasonCode, ok: true };
    } finally { w.close(); }
  },
});
export default [list, decide('approve'), decide('reject')];
