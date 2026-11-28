// Append-only cost ledger. Amounts are integer minor units (never floats). `kind` is 'actual' or 'estimated' (M06: runtime marks estimates).
export function monthKey(iso) { return String(iso).slice(0, 7); } // UTC YYYY-MM from an ISO timestamp

export class CostLedger {
  constructor(entries = []) { this.entries = entries.map((e) => ({ ...e })); }
  record({ taskId, agentId, goalId, amountMinor, kind = 'actual', at, ref = null }) {
    if (!Number.isInteger(amountMinor) || amountMinor < 0) throw new RangeError('amountMinor must be a non-negative integer');
    if (!['actual', 'estimated'].includes(kind)) throw new RangeError('kind must be actual|estimated');
    const e = { seq: this.entries.length + 1, taskId, agentId, goalId, amountMinor, kind, at, ref };
    this.entries.push(e);
    return e;
  }
  sum(filter = {}) {
    return this.entries.reduce((t, e) => {
      if (filter.taskId && e.taskId !== filter.taskId) return t;
      if (filter.agentId && e.agentId !== filter.agentId) return t;
      if (filter.goalId && e.goalId !== filter.goalId) return t;
      if (filter.month && monthKey(e.at) !== filter.month) return t;
      if (filter.kind && e.kind !== filter.kind) return t;
      return t + e.amountMinor;
    }, 0);
  }
  total() { return this.sum(); }
  toJSON() { return this.entries.map((e) => ({ ...e })); }
}
