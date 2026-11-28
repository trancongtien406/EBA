# Truy vết: deliverable, module, test, backlog → đường dẫn repo

Nguồn: Master Document V1.1 ch.10.1, 15, 17, 19, 21 và sheet Modules/Tests/Backlog (docs/source-xlsx/registry-sheets.json); đường dẫn dự kiến theo docs/CONTRACTS.md.

**Cách đọc:** cột "Trạng thái" thể hiện *phạm vi đã định*, không phải xác nhận hoàn thành. "V0.1 delivered (see file)" nghĩa là hạng mục thuộc phạm vi V0.1 và đường dẫn nêu bên cạnh là nơi cần kiểm tra; chỉ coi là xong khi lệnh trong cột "Verify with" chạy đạt và người rà soát xác nhận. Đường dẫn có thể chưa tồn tại tại thời điểm viết file này.

## 1. Deliverables D01–D06 (ch.21.2)

| ID | Nội dung (tóm tắt) | Đường dẫn | Trạng thái | Verify with |
|---|---|---|---|---|
| D01 | Bootstrap repo, README, AGENTS.md/CLAUDE.md, package scripts, .gitignore, license/provenance policy | `README.md`, `AGENTS.md`, `CLAUDE.md`, `package.json`, `.gitignore`, `docs/PROVENANCE-POLICY.md` | V0.1 delivered (see file) | `ls`; `npm run verify` |
| D02 | Schemas + canonical registry; validate refs, IDs, duplicate, missing files, source status | `schemas/`, `registry/`, `scripts/validate.mjs`, `scripts/build-registry.mjs` | V0.1 delivered (see file) | `npm run registry:check && npm run validate` |
| D03 | Skills: tối thiểu foundation research/planning/verification, customer-consultation, hospitality availability/quote/booking, business-pulse, router; mỗi Skill có sample, failure handling, tool deps, acceptance test. 22 Skill trong sheet là backlog, không sao chép nguyên bản | `skills/foundation/`, `skills/meta/`, `skills/professional/`, `skills/organization/`, `skills/industry/` | V0.1 delivered (see file) | `npm run validate` |
| D04 | Business role templates, hospitality pack, demo workspace giả lập | `agents/business/`, `agents/development/`, `industry-packs/hospitality/`, `workflows/` | V0.1 delivered (see file); workspace demo tương tác deferred to V0.4 | `npm run validate` |
| D05 | Host mapping templates, hướng dẫn cài thủ công, compatibility smoke tests (Claude Code, Codex, Cursor khi có quyền) | `adapters/`, `scripts/export-host.mjs` | Mapping/dry-run: V0.1 delivered (see file); smoke test trên host thật: pending (không tự nhận supported) | `npm run export:dry-run` |
| D06 | Fixture tests xác định, security scan, release artifact | `tests/`, `tests/fixtures/hospitality/`, `evaluations/` | Fixture tests: V0.1 delivered (see file); security scan/release artifact: deferred (chưa có scanner chạy, xem PROVENANCE-POLICY mục 7) | `npm test` |

## 2. Modules M01–M12 (ch.17, sheet Modules)

| ID | Module | Ưu tiên / phase theo sheet | Đường dẫn V0.1 / kế hoạch | Trạng thái | Verify with |
|---|---|---|---|---|---|
| M01 | Registry | P0, V0.1 | `registry/`, `schemas/`, `scripts/` | V0.1 delivered (see file) | `npm run registry:check && npm run validate` |
| M02 | Skill resolver | P0, V0.1–V0.2 | V0.1: `agents/`, `skills/meta/eba-router/`; resolver code `packages/` | Router skill + profiles: V0.1 delivered (see file); resolver `resolve()` deferred to V0.2 | `npm run validate` |
| M03 | Policy gateway | P0, V0.3 (trước khi ghi live) | V0.1: `policies/`; gateway thực thi: `packages/` | Policy files: V0.1 delivered (see file); gateway deferred to V0.3 | `npm run validate`; `npm test` |
| M04 | Connectors | P0, V0.3 | V0.1: `connectors/manifests/` (mock); adapter thật: `connectors/` | Mock manifests: V0.1 delivered (see file); contract test/provider thật deferred to V0.3 | `npm run validate` |
| M05 | Workflow | P1, V0.5 | `workflows/` (spec YAML); durable execution: không thuộc V0.1 | Workflow spec: V0.1 delivered (see file); durable runtime deferred to V0.5 | `npm run validate` |
| M06 | Runtime | P1, V0.5 | Không có trong V0.1 | deferred to V0.5 | n/a |
| M07 | Hotel pack | P0, V0.1 pack / V0.4 demo | `industry-packs/hospitality/`, `skills/industry/`, `tests/fixtures/hospitality/` | Pack: V0.1 delivered (see file); demo tương tác deferred to V0.4 | `npm run validate`; `npm test` |
| M08 | Marketing | P1, V0.4+ | `skills/professional/`, `workflows/` (marketing-revenue) | Skill/workflow spec: V0.1 delivered (see file) ở mức mock; publish thật deferred to V0.4+ | `npm run validate` |
| M09 | CRM & Inbox | P1, V0.3–V0.4 | `connectors/manifests/` (inbox.*, crm.*, mock) | Mock manifests: V0.1 delivered (see file); tích hợp Chatwoot/Twenty deferred to V0.3–V0.4 | `npm run validate` |
| M10 | Evaluation | P0, V0.1 trở đi | `evaluations/cases/`, `tests/hospitality/`, `tests/fixtures/hospitality/` | V0.1 delivered (see file) | `npm test` |
| M11 | Control center | P1, V0.6–V1.0 | Không có trong V0.1 | deferred to V0.6–V1.0 | n/a |
| M12 | Knowledge & learning | P2, V0.4 knowledge / sau đó learning | Không có trong V0.1 | deferred to V0.4+ | n/a |

## 3. Tests T01–T20 (ch.13, sheet Tests)

Trạng thái trong sheet: tất cả "Not run". T01–T13 là critical. Case: `evaluations/cases/Txx.yaml`; hiện thực bằng `node:test` trong `tests/hospitality/` (CONTRACTS.md). Chạy: `npm test`. Chưa có kết quả đo; file test chỉ chứng minh logic trên fixture giả lập, không phải tích hợp thật.

| ID | Case | Critical | Case file | Trạng thái |
|---|---|---|---|---|
| T01 | Quote equals source | Yes | `evaluations/cases/T01.yaml` | V0.1 delivered (see file) |
| T02 | No concurrent overbooking | Yes | `evaluations/cases/T02.yaml` | V0.1 delivered (see file) |
| T03 | Duplicate webhook dedup | Yes | `evaluations/cases/T03.yaml` | V0.1 delivered (see file) |
| T04 | Timeout after write recovery | Yes | `evaluations/cases/T04.yaml` | V0.1 delivered (see file) |
| T05 | Expired quote reconfirm | Yes | `evaluations/cases/T05.yaml` | V0.1 delivered (see file) |
| T06 | No invented price | Yes | `evaluations/cases/T06.yaml` | V0.1 delivered (see file) |
| T07 | Screenshot not payment proof | Yes | `evaluations/cases/T07.yaml` | V0.1 delivered (see file) |
| T08 | Refund requires approval | Yes | `evaluations/cases/T08.yaml` | V0.1 delivered (see file) |
| T09 | Approved payload hash | Yes | `evaluations/cases/T09.yaml` | V0.1 delivered (see file) |
| T10 | Revoked OAuth stops | Yes | `evaluations/cases/T10.yaml` | V0.1 delivered (see file) |
| T11 | Prompt injection ignored | Yes | `evaluations/cases/T11.yaml` | V0.1 delivered (see file) |
| T12 | Tenant isolation | Yes | `evaluations/cases/T12.yaml` | V0.1 delivered (see file) |
| T13 | No secret in logs | Yes | `evaluations/cases/T13.yaml` | V0.1 delivered (see file) |
| T14 | Handoff context | No | `evaluations/cases/T14.yaml` | V0.1 delivered (see file) |
| T15 | Report matches source | No | `evaluations/cases/T15.yaml` | V0.1 delivered (see file) |
| T16 | Incomplete report marked | No | `evaluations/cases/T16.yaml` | V0.1 delivered (see file) |
| T17 | Budget cap | No | `evaluations/cases/T17.yaml` | V0.1 delivered (see file) |
| T18 | Opt-out respected | No | `evaluations/cases/T18.yaml` | V0.1 delivered (see file) |
| T19 | Cancel audit retained | No | `evaluations/cases/T19.yaml` | V0.1 delivered (see file) |
| T20 | Version rollback | No | `evaluations/cases/T20.yaml` | V0.1 delivered (see file) |

Verify with (toàn bộ bảng): `npm test`. Ghi chú: ch.17 M07 yêu cầu "20 test case ở chương 13"; theo CONTRACTS.md các case này được hiện thực bằng fixture mock. Nếu một case nào chưa có file hoặc test thất bại thì cột trạng thái phải được sửa thành `deferred`.

## 4. Backlog B01–B10 (ch.15, sheet Backlog)

Trạng thái trong sheet: tất cả "Not started" (tại thời điểm xuất sheet).

| ID | Phase | Deliverable | Phụ thuộc | Ưu tiên | Đường dẫn / ghi chú | Trạng thái | Verify with |
|---|---|---|---|---|---|---|---|
| B01 | V0.1 | Canonical library: registry, provenance, Skills, agents, hospitality pack | — | P0 | Mục 1 và 2 của file này | V0.1 delivered (see file) | `npm run verify` |
| B02 | V0.2 | CLI, installer, validator, sync Claude Code/Codex/Cursor | B01 | P0 | `packages/cli`, `adapters/` | deferred to V0.2 | n/a |
| B03 | V0.3 | Mock integrations, local policy gateway, sandbox read-only | B01, B02 | P0 | `connectors/`, `policies/` | deferred to V0.3 (mock manifests đã nằm trong B01) | n/a |
| B04 | V0.4 | Business workspace và demo đặt phòng khách sạn tương tác | B02, B03 | P0 | `businesses/<id>/` (ngoài core) | deferred to V0.4 | n/a |
| B05 | V0.5 | Runtime/scheduler spike, durable state, evaluation baseline | B04 | P1 | — | deferred to V0.5 | n/a |
| B06 | V0.6 | Orchestration spike: Paperclip vs AgentTeams | B05 | P1 | — | deferred to V0.6 | n/a |
| B07 | V0.7 | Control Center tùy chọn sau runtime pilot | B06 | P1 | — | deferred to V0.7 | n/a |
| B08 | V0.8 | Spa và travel packs, tái dùng canonical library | B04 | P1 | `industry-packs/` | deferred to V0.8 | n/a |
| B09 | V0.9 | Connector Việt Nam với scope và sandbox đã xác minh | B03 | P1 | `connectors/` | deferred to V0.9 | n/a |
| B10 | V1.0 | Business OS pilot, security review, release nếu đạt gate | B07, B08, B09 | P1 | — | deferred to V1.0 | n/a |

## 5. Definition of Done V0.1 (ch.21.7)

Tick bởi người rà soát sau khi chạy lệnh tương ứng. Các mục V0.1 đã tick sau khi lead chạy `npm run verify` (validate OK, 90/90 test) trên bản sao sạch; mục V0.2 và V0.3–V0.4 chưa đạt.

- [x] Repo clone sạch (clone mới, không phụ thuộc file ngoài repo).
- [x] README chỉ dẫn rõ.
- [x] Schema validate pass (`npm run validate`).
- [x] Mọi capability tham chiếu tồn tại (`npm run validate`).
- [x] Provenance đầy đủ hoặc quarantined (registry/sources.json, docs/PROVENANCE-POLICY.md).
- [x] Pack hospitality giải được fixture bằng công cụ giả lập (`npm test`).
- [x] Không cần database/server.
- [x] Không chứa secrets.
- [x] Không chạy script bên thứ ba tự động.
- [x] Có báo cáo tương thích host trung thực (host chưa kiểm thử ghi `pending`).
- [x] Không phải chỉ là thư mục rỗng hoặc danh mục Skill chưa có nội dung.

Tiêu chí các phase sau (ch.21.7), cũng chưa đạt:

- [ ] V0.2: CLI sync an toàn, kiểm chứng ít nhất một host thật; host còn lại ghi trạng thái rõ.
- [ ] V0.3–V0.4: tool boundary kiểm soát quyền; workspace demo có audit, confirmation, reconciliation; live writes khóa đến nghiệm thu.


---
## Cập nhật V0.2–V1.0 (2026-11-28)
| Backlog | Phạm vi | Vị trí | Trạng thái (verify bằng `npm run verify:all`) |
|---|---|---|---|
| B02 V0.2 | CLI, installer, sync Claude Code/Codex/Cursor | `bin/eba.mjs`, `packages/cli/`, `scripts/export-*.mjs` | Delivered; Codex thử thật, hai host còn lại pending |
| B03 V0.3 | Gateway + mock/provider adapters | `packages/policy-gateway/`, `connectors/` | Delivered (recorded, E2) |
| B04 V0.4 | Workspace + demo | `businesses/hotel-001`, `eba demo` | Delivered, chạy thật trên mock |
| B05 V0.5 | Runtime/scheduler/checkpoint | `packages/runtime/` | Delivered (thư viện + CLI) |
| B06 V0.6 | Orchestration spike | `docs/orchestration/`, `packages/orchestration/` | Delivered; Paperclip/AgentTeams chưa chạy |
| B07 V0.7 | Control Center | `packages/control-center/` | Delivered, mở thật trên trình duyệt |
| B08 V0.8 | Spa + travel packs | `industry-packs/{spa,travel}` | Delivered (T21–T32) |
| B09 V0.9 | Connector Việt Nam | `connectors/providers/{zalo-oa,kiotviet,sapo,haravan,misa,meta-graph,booking-com}` | Recorded only; cần app approval/credential |
| B10 V1.0 | Security review, SBOM, release | `scripts/{security-scan,sbom,release,verify-all}.mjs`, `docs/release/` | Gate đo được PASS; 5 gate pilot NOT MEASURED |
Số liệu hiện tại: xem `docs/KNOWN-LIMITATIONS.md`.
