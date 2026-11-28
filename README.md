# EBA — Everything Business Agent (Library + CLI + Gateway + Runtime + Control Center, dùng local)

Thư viện nghiệp vụ **Library First** cho các AI host hiện có (Claude Code, Codex, Cursor…): một nguồn canonical gồm Skills, Agents, Rules, Commands, Hooks spec, Workflows, Industry Packs, Policies và Evaluations. **V0.1 chạy hoàn toàn từ thư mục local** — không web server, không database, không Redis, không dashboard, không scheduler 24/7.

> Dùng riêng trên localhost (chủ dự án quyết định; không phân phối, không commit). Bằng chứng chạy thật: `docs/release/REAL-TESTS.md`.
>
> Trạng thái trung thực: đây là thiết kế + nội dung ở mức **E0 (tự soạn) / E1–E2 (nguồn tham chiếu chưa pin commit/license)**. Chưa có host nào được kiểm thử thật (xem `docs/compat/COMPATIBILITY.md`), chưa có kết nối API thật, mọi dữ liệu là **giả lập**. Tài liệu gốc: `Everything Business Agent (EBA) — Master Document V1.1 — Library First.md` (chương 21 là đặc tả giao V0.1).

## Bắt đầu nhanh

```bash
npm install            # chỉ cần `yaml` và `ajv`
npm run verify         # registry:check + validate + test
npm run verify:all     # toàn bộ gate: + security-scan, SBOM, release tái lập
node bin/eba.mjs demo hotel-001 --scenario all   # demo đặt phòng qua gateway
node bin/eba.mjs control-center --workspace <dir> # UI local 127.0.0.1
npm run validate       # schema, tham chiếu, provenance, secret scan
npm test               # 20 case nghiệp vụ trên mock + test export
node scripts/export-host.mjs --host claude-code --dry-run   # xem kế hoạch xuất cấu hình host
```

## Cấu trúc

| Thư mục | Nội dung |
|---|---|
| `skills/{foundation,professional,platform,industry,organization,meta}/` | `SKILL.md` (chuẩn Agent Skills) + `capability.yaml` (metadata EBA) |
| `agents/{development,business}/` | Agent descriptor (frontmatter + hướng dẫn) |
| `industry-packs/hospitality/` | Pack khách sạn: manifest, SOP, policy, knowledge mẫu |
| `workflows/` · `commands/` · `rules/` · `hooks/` | Đặc tả workflow, entrypoint, quy tắc, hook (host-specific) |
| `policies/` | default-deny, risk levels R0–R4, approval, consent/opt-out |
| `connectors/` | Tool manifests + **mock** adapters (không có API thật) |
| `evaluations/` · `tests/` | 20 eval case (T01–T20) + fixtures giả lập + harness |
| `registry/` | `sources.json` (viết tay, nhập từ XLSX) · `skills|agents|tools.json` (**sinh tự động**) |
| `schemas/` | JSON Schema cho mọi manifest |
| `adapters/` · `scripts/` | Mapping host + validate/registry/export tối thiểu |
| `businesses/hotel-001/` | Workspace demo giả lập (ngoài core) |
| `docs/` | ADR, provenance policy, inventory, traceability, roadmap, compat, known limitations |

## Nguyên tắc cứng
- Giá, thuế, tồn phòng, trạng thái thanh toán **luôn lấy từ tool**, không từ LLM hay nội dung Skill.
- Mặc định **deny**; ghi (write) cần idempotency + verify + audit; R3 cần duyệt cụ thể (payload hash); R4 cấm.
- Nội dung khách/web là **không đáng tin** — không được cấp quyền hay override policy.
- `live_writes_locked: true` ở mọi tool; không dùng API thật khi chưa có quyền và nghiệm thu.
- Không import hàng loạt repo bên thứ ba; không chạy script bên thứ ba; Skill `adapted` phải pin commit + license, nếu không thì `quarantined`.

## Đọc tiếp
`AGENTS.md` (quy trình cho coding agent) · `docs/CONTRACTS.md` · `docs/TRACEABILITY.md` · `docs/KNOWN-LIMITATIONS.md` · `docs/ROADMAP.md`.

License của chính EBA **chưa được chốt** (câu hỏi mở cho chủ dự án); các file hiện dùng placeholder `LicenseRef-EBA-Proprietary`.
