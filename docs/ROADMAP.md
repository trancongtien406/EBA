# Lộ trình V0.2–V1.0 và quyết định còn mở

Nguồn: Master Document V1.1 ch.15, 16, 19, 20, 21 và sheet Backlog (docs/source-xlsx/registry-sheets.json). Đây là kế hoạch đề xuất, chưa phải cam kết; chưa có phase nào sau V0.1 được bắt đầu. Quy tắc chung: Library First cho V0.1–V0.4; không dựng server chỉ để hoàn thành V0.1/V0.2 (ch.19).

## 1. Các phase

| Phase | Backlog | Nội dung | Gate / tiêu chí vào-ra (theo master doc) |
|---|---|---|---|
| V0.1 | B01 | Library canonical: inventory, schema, Skills chọn lọc, Hospitality Pack mẫu, fixture, validator | DoD ch.21.7 (xem docs/TRACEABILITY.md mục 5) |
| V0.2 | B02 | EBA CLI (init, install, sync `--dry-run`, doctor, validate, eval, update, uninstall), adapter Claude Code/Codex/Cursor, lockfile, safe uninstall, compatibility tests | CLI sync an toàn, kiểm chứng ít nhất một host thật; host khác ghi trạng thái rõ. Exit codes 0/1/2/3/4 (ch.21.3). Stack ứng viên: Node.js + TypeScript, pnpm, Vitest (ch.21.3); repo V0.1 hiện dùng Node `node:test` và npm, nên việc chuyển là quyết định cần chốt |
| V0.3 | B03 | Mock integrations, policy gateway local tại tool boundary, audit, sandbox read-only | Tool boundary kiểm soát quyền; live writes khóa; contract test cho adapter (M03, M04) |
| V0.4 | B04 | Business Workspace (ngoài core), knowledge/policies/credential refs, demo đặt phòng tương tác | Workspace demo có audit, confirmation, reconciliation (ch.21.7) |
| V0.5 | B05 | Runtime/scheduler spike, event, durable state, checkpoint, evaluation baseline | Chọn host/SDK; benchmark Temporal trước nếu quy trình dài (M05); fault injection |
| V0.6 | B06 | Orchestration spike: Paperclip vs AgentTeams | Đánh giá theo adapter support, organization, audit, tenant isolation, budget, license, chi phí vận hành (M11) |
| V0.7 | B07 | Control Center tùy chọn sau runtime pilot | Sau pilot runtime; ưu tiên trace và approval hơn biểu đồ (ch.14) |
| V0.8 | B08 | Spa và travel packs, tái dùng canonical library | Phụ thuộc B04 |
| V0.9 | B09 | Connector Việt Nam với scope và sandbox đã xác minh | Phụ thuộc B03; cần app approval/partner (ch.9.1) |
| V1.0 | B10 | Business OS pilot, security review, release nếu đạt gate | Phụ thuộc B07, B08, B09; không tự động production khi chưa có UAT và đánh giá rủi ro (ch.13) |

Lệch giữa các nguồn: ch.15 gộp "V0.6 Orchestration" và "V1.0 Business OS: Control Center"; ch.17 M11 ghi Control Center ở V0.6–V1.0, còn sheet Backlog đặt Control Center tùy chọn ở B07/V0.7. Roadmap này theo sheet Backlog cho đánh số phase và ghi nhận khoảng V0.6–V1.0 của M11.

## 2. Gate đề xuất cho POC (ch.13)

- 100% test bảo mật và quy tắc tiền/tồn kho trọng yếu pass (T01–T13 critical).
- Không có side effect trùng; mọi thao tác ghi có audit.
- Ít nhất 90% case thông thường hoàn thành đúng trong fixture (mục tiêu chưa đo).
- Báo cáo latency p50/p95, cost/success, handoff, task success, recovery rate.
- Chạy baseline không Skill vs có Skill vs có Skill+Tools trên cùng model/dataset (M10).
- CI gate: critical 100%, không cross-tenant/duplicate side effect; chỉ publish pack khi approved.
- Hiện không có kết quả đo của EBA; mọi mục trên là mục tiêu.

## 3. Quyết định chủ dự án cần đưa ra

Các mục dưới đây đến từ câu hỏi mở ch.16 và lựa chọn chưa chốt ở ch.20; chúng không do coding agent quyết định.

| # | Quyết định | Ảnh hưởng | Cần trước |
|---|---|---|---|
| 1 | Runtime: chọn theo chi phí và latency; Hermes hay OpenClaw (ch.20 chưa chốt) | M06, V0.5 | V0.5 |
| 2 | Paperclip hay AgentTeams (ch.16, ch.20) | M11, V0.6 | V0.6 |
| 3 | PMS nào có endpoint ghi và sandbox; Kamra hay PMS nội địa (ch.16, ch.20) | M07, connector I01/I02 | V0.3 sandbox / V0.4 demo |
| 4 | Zalo OA và Meta scopes có đáp ứng không | Connector I06, I11; Workflow A/B | V0.9 |
| 5 | License của các nguồn có cho redistribution/SaaS không (câu hỏi ch.16); chưa pin/verify (docs/INVENTORY.md) | ADR-09, mọi `adapted` asset | Trước khi adapt/publish nội dung bên thứ ba |
| 6 | License của chính EBA (hiện dùng placeholder `LicenseRef-EBA-Proprietary` theo CONTRACTS.md; master doc không chốt) | D01, phân phối | Trước phát hành công khai |
| 7 | Mức tenant isolation và data residency cần thiết; rà soát Luật 91/2025/QH15 (ch.11, 16) | ADR-06, M03 | Trước production |
| 8 | Workflow nào chủ doanh nghiệp cần nhất (ch.16) | ADR-12, thứ tự pack | Trước V0.4 |
| 9 | Nguồn baseline ROI (ch.16, ch.14) | M10 experiment A/B/C | V0.5 |
| 10 | Ai chịu trách nhiệm duyệt tài chính (R3), nội dung xuất bản, khiếu nại (ch.16) | M03 approval, policies/approval-rules.yaml | V0.3 |
| 11 | Chuyển stack công cụ sang TypeScript/pnpm/Vitest như ch.21.3 gợi ý, hay giữ Node thuần | V0.2 | V0.2 |

## 4. Rủi ro đã biết

- Mọi evidence nguồn bên thứ ba ở E1/E2; chưa pin commit, chưa audit license (docs/INVENTORY.md).
- Tất cả tool V0.1 là mock; chưa chứng minh tương thích API thật, giao dịch PMS hay tenant isolation (ch.20).
- Kết quả test V0.1 (nếu có) chỉ trên fixture giả lập, không thay thế E3–E5.
