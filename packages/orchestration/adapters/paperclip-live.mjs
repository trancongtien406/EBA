// LIVE client for a LOCAL Paperclip sandbox (paperclipai/paperclip@9c1fd24642b7a3315070a123dd5f5a2696995d24, E3 trial).
// Endpoints below were observed against a running sandbox (see docs/orchestration/live-trial.md), not copied from docs:
//   GET /api/health, GET /api/adapters, GET|POST /api/companies, DELETE /api/companies/{id},
//   POST /api/companies/{id}/agents, POST /api/companies/{id}/issues, GET /api/issues/{id},
//   POST /api/companies/{id}/budgets/policies, GET /api/companies/{id}/budgets/overview, GET /api/companies/{id}/heartbeat-runs.
// Safety: loopback only (127.0.0.1 / localhost / ::1), no redirects followed, no credentials sent, per-call timeout.
// Gated by env EBA_PAPERCLIP_URL (see createPaperclipLive); never imported by deterministic tests.

export class PaperclipLiveError extends Error { constructor(status, body, msg) { super(msg ?? `paperclip http ${status}`); this.status = status; this.body = body; } }

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

export function assertLoopbackUrl(url) {
  const u = new URL(url);
  if (u.protocol !== 'http:') throw new RangeError(`paperclip-live: only http:// loopback allowed, got ${u.protocol}`);
  if (!LOOPBACK.has(u.hostname)) throw new RangeError(`paperclip-live: host ${u.hostname} is not loopback`);
  if (u.username || u.password) throw new RangeError('paperclip-live: credentials in URL are not allowed');
  return u.origin;
}

/** Paperclip's agent `role` is a closed enum; EBA roles are free text, so map by agent id and fall back to `general`. */
export const PAPERCLIP_ROLES = ['ceo', 'cto', 'cmo', 'cfo', 'security', 'engineer', 'designer', 'pm', 'qa', 'devops', 'researcher', 'general'];
export const EBA_AGENT_TO_PAPERCLIP_ROLE = { supervisor: 'ceo', manager: 'pm', marketing: 'cmo', research: 'researcher' };
/** EBA task state -> Paperclip issue status (same lossy map as the shape adapter). */
export const PAPERCLIP_TO_EBA_STATUS = { backlog: 'queued', todo: 'queued', in_progress: 'running', in_review: 'waiting_approval', blocked: 'waiting_external', done: 'succeeded', cancelled: 'cancelled' };

export function createPaperclipLive({ baseUrl = process.env.EBA_PAPERCLIP_URL, timeoutMs = 15000, fetchImpl = globalThis.fetch } = {}) {
  if (!baseUrl) throw new Error('paperclip-live: EBA_PAPERCLIP_URL is not set');
  const origin = assertLoopbackUrl(baseUrl);
  async function call(method, path, body) {
    const res = await fetchImpl(origin + path, {
      method, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs),
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text(); let json = null; try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }
    if (!res.ok) throw new PaperclipLiveError(res.status, json ?? text.slice(0, 300), `${method} ${path} -> ${res.status}`);
    return json;
  }
  const api = {
    origin,
    health: () => call('GET', '/api/health'),
    adapters: async () => (await call('GET', '/api/adapters')).map((a) => a.type),
    listCompanies: () => call('GET', '/api/companies'),
    createCompany: ({ name, description, budgetMonthlyCents }) => call('POST', '/api/companies', { name, description, ...(budgetMonthlyCents ? { budgetMonthlyCents } : {}) }),
    deleteCompany: (id) => call('DELETE', `/api/companies/${id}`),
    createAgent: (companyId, spec) => call('POST', `/api/companies/${companyId}/agents`, spec),
    getAgent: (id) => call('GET', `/api/agents/${id}`),
    createIssue: (companyId, spec) => call('POST', `/api/companies/${companyId}/issues`, spec),
    getIssue: (id) => call('GET', `/api/issues/${id}`),
    heartbeatRuns: (companyId) => call('GET', `/api/companies/${companyId}/heartbeat-runs`),
    setBudgetPolicy: (companyId, p) => call('POST', `/api/companies/${companyId}/budgets/policies`, { scopeType: 'company', scopeId: companyId, windowKind: 'calendar_month_utc', hardStopEnabled: true, ...p }),
    budgetOverview: (companyId) => call('GET', `/api/companies/${companyId}/budgets/overview`),
    /**
     * Create company + one Paperclip agent per EBA OrgChart node (reports_to resolved to Paperclip agent ids, parents first).
     * `adapterFor(agentId)` must return { adapterType, adapterConfig }; the caller decides (the live test uses the sandbox's fixed echo script).
     */
    async createCompanyFromOrg(org, { name, description = 'EBA org chart mirror (sandbox)', adapterFor }) {
      const company = await api.createCompany({ name, description });
      const ids = {}; const pending = org.agents().slice();
      while (pending.length) {
        const ready = pending.filter((a) => a.reportsTo.startsWith('human:') || ids[a.reportsTo]);
        if (!ready.length) throw new Error('paperclip-live: unresolved reporting chain');
        for (const a of ready) {
          const { adapterType, adapterConfig } = adapterFor(a.id);
          const created = await api.createAgent(company.id, {
            name: a.id, role: EBA_AGENT_TO_PAPERCLIP_ROLE[a.id] ?? 'general', title: String(a.role).slice(0, 120),
            capabilities: a.skill_refs.join(', ').slice(0, 500) || undefined,
            reportsTo: a.reportsTo.startsWith('human:') ? undefined : ids[a.reportsTo], adapterType, adapterConfig,
          });
          ids[a.id] = created.id; pending.splice(pending.indexOf(a), 1);
        }
      }
      return { company, agentIds: ids };
    },
    /** Create a task for an EBA agent and return Paperclip's identifier; status is read back with getIssue. */
    createTask(companyId, { title, description, assigneeAgentId, priority = 'low' }) {
      return api.createIssue(companyId, { title, description, assigneeAgentId, priority });
    },
    async taskStatus(issueId) { const i = await api.getIssue(issueId); return { paperclipStatus: i.status, ebaState: PAPERCLIP_TO_EBA_STATUS[i.status] ?? null, identifier: i.identifier }; },
  };
  return api;
}
