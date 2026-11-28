# twenty — CrmPort adapter (DRAFT, E0)

Evidence: only `twenty/CLAUDE.md` @ `037adf06b6d4e2051fc6a4ebedc22193efbe0df9` (monorepo conventions: NestJS server, GraphQL, `twenty-sdk`). It contains **no** REST/GraphQL/MCP/webhook specification and the clone has no licence file.

Everything in `adapter.mjs` and `fixtures/twenty.json` — `/rest/people`, `/rest/opportunities`, `filter=field[eq]:value`, `{data:{createPerson:{...}}}` envelopes, stage enums — is **inferred from general knowledge and unverified** (fixture label `@unverified`). The adapter therefore:
- is `status: draft`, `evidence: E0`, never to be enabled in a tenant before the contract is verified against Twenty docs or a sandbox;
- requires per-tenant `externalRefField`, `stageField`, `stageMap` (custom fields/stages are workspace-specific);
- implements `contact_upsert` as lookup-by-externalRef then PATCH/POST (refuses ambiguity), `lead_create`, `lead_update_stage`;
- has **no** webhook verification (fails closed) and no pagination.
Licence: AGPL-3.0 as commonly stated, unverified here → contract-only, no code copied.
