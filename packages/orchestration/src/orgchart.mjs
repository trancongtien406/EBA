// OrgChart of roles built from agents/business descriptors (schemas/agent.schema.json).
// The agent schema has NO reports_to field, so the reporting tree is an EBA decision passed in (or defaulted):
// every business agent reports to `supervisor`; `supervisor` and `manager` report to the human owner.
export const HUMAN_PREFIX = 'human:';

export class OrgChart {
  constructor(nodes, humanId) { this.nodes = nodes; this.humanId = humanId; }
  agent(id) { const n = this.nodes.get(id); if (!n) throw new RangeError(`unknown agent: ${id}`); return n; }
  has(id) { return this.nodes.has(id); }
  agents() { return [...this.nodes.values()]; }
  /** Escalation chain from an agent: supervisors upward, ending in the human owner id. */
  chain(id) {
    const out = []; let cur = this.agent(id).reportsTo;
    while (cur && !cur.startsWith(HUMAN_PREFIX)) { out.push(cur); cur = this.agent(cur).reportsTo; if (out.length > 32) throw new Error('reporting cycle'); }
    out.push(cur ?? this.humanId);
    return out;
  }
  allowsTool(id, toolId) { return this.agent(id).tool_allowlist.includes(toolId); }
}

export function buildOrgChart(agents, { reportsTo = {}, humanId = 'human:owner', defaultSupervisor = 'supervisor', topLevel = ['supervisor', 'manager'] } = {}) {
  const nodes = new Map();
  for (const a of agents) {
    if (a.kind && a.kind !== 'business') continue; // dev agents never join the business org
    let rt = reportsTo[a.id] ?? (topLevel.includes(a.id) ? humanId : defaultSupervisor);
    nodes.set(a.id, { id: a.id, role: a.role, risk: a.risk, tool_allowlist: [...(a.tool_allowlist ?? [])], skill_refs: [...(a.skill_refs ?? [])], escalation: [...(a.escalation ?? [])], credentials_access: a.credentials_access, reportsTo: rt });
  }
  for (const n of nodes.values()) if (!n.reportsTo.startsWith(HUMAN_PREFIX) && !nodes.has(n.reportsTo)) throw new RangeError(`${n.id} reports to unknown ${n.reportsTo}`);
  const chart = new OrgChart(nodes, humanId);
  for (const id of nodes.keys()) chart.chain(id); // cycle check
  return chart;
}
