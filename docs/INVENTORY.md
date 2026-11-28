# Inventory nguồn tham chiếu (V0.1)

Bản tóm tắt dễ đọc của `registry/sources.json` (nhập từ XLSX `Repos`, `Source Audit`, `Connectors`). File JSON là nguồn dữ liệu; không sửa bản tóm tắt này thay cho JSON. Tạo/đối chiếu bằng `npm run validate`.

**Tình trạng trung thực:** cả 42 repo đều `commit unpinned / license unverified / status research`. Chưa clone, chưa chạy, chưa audit license. Mức bằng chứng cao nhất là E2 (đã đọc file cụ thể, theo master doc); không có E3–E5.

## 1. Tổng quan 42 repo

Theo ưu tiên: P0 = 10, P1 = 25, P2 = 7. Theo evidence: E1 = 33, E2 = 9.

### Theo category

| Category | Số repo | ID |
|---|---|---|
| Booking | 1 | R039 |
| Business Skills | 4 | R003, R005, R006, R011 |
| CRM | 2 | R025, R042 |
| Evaluation | 3 | R032, R033, R034 |
| Harness | 2 | R001, R008 |
| Inbox | 1 | R023 |
| Industry | 1 | R012 |
| Integration | 1 | R037 |
| Knowledge | 1 | R038 |
| MCP | 1 | R018 |
| Marketing | 2 | R004, R007 |
| Observability | 1 | R036 |
| Office | 3 | R028, R029, R041 |
| Organization | 2 | R013, R014 |
| PMS | 1 | R026 |
| Registry | 2 | R019, R020 |
| Research | 1 | R027 |
| Roles | 2 | R009, R010 |
| Runtime | 3 | R015, R016, R017 |
| Security | 1 | R035 |
| Social | 2 | R024, R040 |
| Specification | 1 | R002 |
| Vietnam | 2 | R030, R031 |
| Workflow | 2 | R021, R022 |

### Danh sách đầy đủ

| ID | Tên | Category | Ưu tiên | Evidence | Reuse decision | Commit | License |
|---|---|---|---|---|---|---|---|
| R001 | ECC | Harness | P0 | E2 | Adapt selected skills | unpinned | unverified |
| R002 | Agent Skills | Specification | P0 | E2 | Validate skill format | unpinned | unverified |
| R003 | Knowledge Work Plugins | Business Skills | P0 | E2 | Adapt playbooks | unpinned | unverified |
| R004 | Marketing Skills | Marketing | P0 | E2 | Registry + skills | unpinned | unverified |
| R013 | Paperclip | Organization | P0 | E2 | Compare adapter | unpinned | unverified |
| R015 | Hermes | Runtime | P0 | E2 | Compare | unpinned | unverified |
| R023 | Chatwoot | Inbox | P0 | E2 | Use API | unpinned | unverified |
| R026 | Kamra | PMS | P0 | E1 | Sandbox API; license | unpinned | unverified |
| R034 | Promptfoo | Evaluation | P0 | E2 | Evaluate | unpinned | unverified |
| R035 | Skill Scanner | Security | P0 | E1 | Evaluate | unpinned | unverified |
| R005 | ERP AI Skills | Business Skills | P1 | E1 | Review | unpinned | unverified |
| R006 | Business Skills | Business Skills | P1 | E1 | Deduplicate | unpinned | unverified |
| R007 | Boring Marketing | Marketing | P1 | E1 | Adapt Vietnamese context | unpinned | unverified |
| R008 | Superpowers | Harness | P1 | E1 | Methodology | unpinned | unverified |
| R009 | Agency Agents | Roles | P1 | E1 | Adapt roles | unpinned | unverified |
| R011 | Stardust | Business Skills | P1 | E1 | Verify | unpinned | unverified |
| R012 | Ecom Skills | Industry | P1 | E1 | Industry reference | unpinned | unverified |
| R014 | AgentTeams | Organization | P1 | E1 | Spike | unpinned | unverified |
| R016 | OpenClaw | Runtime | P1 | E1 | Compare | unpinned | unverified |
| R017 | QwenPaw | Runtime | P1 | E1 | Compare | unpinned | unverified |
| R018 | ToolHive | MCP | P1 | E1 | Evaluate | unpinned | unverified |
| R021 | Activepieces | Workflow | P1 | E1 | Compare | unpinned | unverified |
| R022 | Temporal | Workflow | P1 | E1 | Evaluate | unpinned | unverified |
| R024 | Postiz | Social | P1 | E2 | Use API | unpinned | unverified |
| R025 | Twenty | CRM | P1 | E1 | API spike | unpinned | unverified |
| R027 | Firecrawl | Research | P1 | E1 | Approved sources | unpinned | unverified |
| R030 | Sapo MCP | Vietnam | P1 | E1 | Audit scopes | unpinned | unverified |
| R031 | AIECOS | Vietnam | P1 | E1 | Audit | unpinned | unverified |
| R032 | AutomationBench | Evaluation | P1 | E1 | Review fixtures | unpinned | unverified |
| R033 | Business Bench | Evaluation | P1 | E1 | Review | unpinned | unverified |
| R036 | Langfuse | Observability | P1 | E1 | Evaluate | unpinned | unverified |
| R037 | Composio | Integration | P1 | E1 | Evaluate | unpinned | unverified |
| R039 | Cal MCP | Booking | P1 | E1 | Verify | unpinned | unverified |
| R040 | Postiz Agent | Social | P1 | E1 | Verify | unpinned | unverified |
| R042 | HubSpot | CRM | P1 | E1 | Reference | unpinned | unverified |
| R010 | GStack | Roles | P2 | E1 | Reference | unpinned | unverified |
| R019 | SkillHub | Registry | P2 | E1 | Reference | unpinned | unverified |
| R020 | Skills MCP | Registry | P2 | E1 | Pin versions | unpinned | unverified |
| R028 | Lark CLI | Office | P2 | E1 | Reference | unpinned | unverified |
| R029 | DingTalk CLI | Office | P2 | E1 | Reference | unpinned | unverified |
| R038 | RAGFlow | Knowledge | P2 | E1 | Defer | unpinned | unverified |
| R041 | Google Workspace | Office | P2 | E1 | Verify | unpinned | unverified |

## 2. Source Audit (19 dòng)

| ID | Repo | File | Evidence | Giới hạn / bước tiếp |
|---|---|---|---|---|
| S01 | ECC | `skills/enterprise-agent-ops/SKILL.md` | E2 | Not executable monitoring (commit unpinned, license unverified) |
| S02 | Agent Skills | `docs/specification.mdx` | E2 | Separate EBA metadata (commit unpinned, license unverified) |
| S03 | Anthropic | `small-business/skills/smb-router/SKILL.md` | E2 | Adapt router (commit unpinned, license unverified) |
| S04 | Anthropic | `small-business/skills/business-pulse/SKILL.md` | E2 | Validate completeness (commit unpinned, license unverified) |
| S05 | Anthropic | `small-business/skills/smb-onboard/SKILL.md` | E2 | Tenant context (commit unpinned, license unverified) |
| S06 | Marketing Skills | `tools/REGISTRY.md` | E2 | No implied endorsement (commit unpinned, license unverified) |
| S07 | Paperclip | `docs/start/architecture.md` | E1 | Docs only (commit unpinned, license unverified) |
| S08 | Paperclip | `server/src/app.ts` | E2 | Inspect authorization (commit unpinned, license unverified) |
| S09 | Chatwoot | `app/controllers/api/v1/accounts/conversations_controller.rb` | E2 | No proof of complete tenant safety (commit unpinned, license unverified) |
| S10 | Postiz | `apps/backend/src/public-api/routes/v1/public.integrations.controller.ts` | E2 | Confirm scopes/scheduling (commit unpinned, license unverified) |
| S11 | Kamra | `docs/ai-and-api.md` | E1 | Inspect transaction implementation (commit unpinned, license unverified) |
| S12 | Twenty | `CLAUDE.md` | E1 | Not API implementation proof (commit unpinned, license unverified) |
| S13 | Hermes | `run_agent.py` | E2 | No runtime or security test (commit unpinned, license unverified) |
| S14 | Hermes | `tools/AGENTS.md` | E1 | Read registry and plugin implementation next (commit unpinned, license unverified) |
| S15 | Hermes | `website/docs/developer-guide/architecture.md` | E1 | Architecture docs, not full code audit (commit unpinned, license unverified) |
| S16 | Promptfoo | `src/assertions/index.ts` | E2 | Need custom deterministic business state assertions (commit unpinned, license unverified) |
| S17 | Temporal SDK | `packages/workflow/src/workflow.ts` | E2 | Benchmark durable execution vs queue (commit unpinned, license unverified) |
| S18 | ToolHive | `docs/arch/05-runconfig-and-permissions.md` | E1 | Inspect config and runtime implementation next (commit unpinned, license unverified) |
| S19 | AutomationBench | `README.md` | E1 | No EBA benchmark run (commit unpinned, license unverified) |

## 3. Connector (12)

Tất cả ở trạng thái `pending`; trong V0.1 mọi tool dùng transport `mock`, chưa có kết nối live nào.

| ID | Provider | Mục đích | Yêu cầu truy cập | Status |
|---|---|---|---|---|
| I01 | Kamra | PMS | Sandbox; scopes; transaction test | pending |
| I02 | Apaleo | PMS | OAuth; account | pending |
| I03 | Chatwoot | Inbox | Account token; webhook | pending |
| I04 | Postiz | Social | Org API; OAuth channels | pending |
| I05 | Twenty | CRM | Workspace API | pending |
| I06 | Zalo OA | Inbox | App approval | pending |
| I07 | KiotViet | POS/PMS | Partner scopes | pending |
| I08 | Sapo | POS | Private app | pending |
| I09 | MISA | Accounting | Partner permissions | pending |
| I10 | Haravan | Commerce | App scopes | pending |
| I11 | Meta | Social | Review and policy | pending |
| I12 | Booking.com | OTA | Connectivity partner | pending |

## 4. Mười hành động audit đầu tiên (đưa nguồn P0 từ E1/E2 lên E3)

Các hành động này **chưa thực hiện**. Mỗi hành động phải làm trong sandbox không secrets, theo checklist ở docs/PROVENANCE-POLICY.md, sau khi chủ dự án cho phép. 10 nguồn P0 là R001, R002, R003, R004, R013, R015, R023, R026, R034, R035.

| # | Nguồn | Evidence hiện tại | Hành động |
|---|---|---|---|
| 1 | R001 ECC | E2 | Pin commit, đọc LICENSE/NOTICE từng asset định học (enterprise-agent-ops, ecc-guide); không chạy hooks/scripts; ghi license theo từng file |
| 2 | R002 Agent Skills | E2 | Pin commit của specification, xác nhận license; viết test validator đối chiếu quy tắc frontmatter |
| 3 | R003 Knowledge Work Plugins | E2 | Pin commit, xác minh quyền dùng/phiên bản của small-business skills (master doc yêu cầu), xác định license từng thành phần |
| 4 | R004 Marketing Skills | E2 | Pin commit, đọc tools/REGISTRY.md và license; ghi chú tránh coi sponsorship là chứng nhận |
| 5 | R013 Paperclip | E2 | Pin commit; đọc routes, schema, auth (master doc nói cần đọc thêm); ghi license; so sánh với R014 sau |
| 6 | R015 Hermes | E2 | Pin commit; đọc registry/plugin implementation; spike chạy trong sandbox để đạt E3 (chưa có runtime test) |
| 7 | R023 Chatwoot | E2 | Pin commit; kiểm tra phạm vi tài khoản của API và phiên bản AI thương mại (license); dựng sandbox đọc-chỉ |
| 8 | R026 Kamra | E1 | Pin commit; xác minh license (bản cũ báo cáo AGPL); đọc file triển khai availability, locking, quote validity; thử sandbox API |
| 9 | R034 Promptfoo | E2 | Pin commit; xác nhận license; chạy thử assertion handlers trên fixture giả lập; bổ sung assertion trạng thái nghiệp vụ xác định |
| 10 | R035 Skill Scanner | E1 | Pin commit; xác nhận license; chạy thử trên một Skill do EBA tự soạn trong sandbox; lưu output làm bằng chứng |

Sau khi hoàn tất, cập nhật registry/sources.json bằng tay (commit_sha, license, evidence, status) và ghi người review/ngày.
