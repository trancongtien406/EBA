# Cổng nghiệm thu (master doc ch.13) — trạng thái đo được

Snapshot chạy ngày **2026-11-28** bằng `node scripts/verify-all.mjs` (không sửa file). Chỉ ghi điều **đo được bằng lệnh**; thứ cần runtime/model/pilot thật ghi "CHƯA ĐO". Chạy lại lệnh để có số mới: con số trong file này sẽ cũ khi nội dung đổi. Thang bằng chứng: E0–E5 (`docs/PROVENANCE-POLICY.md`). Mọi PASS dưới đây là **mô phỏng/fixture/mock cục bộ**, không phải E3+.

## 1. Cổng kỹ thuật (có lệnh)

| Cổng | Lệnh | Kết quả snapshot | Ghi chú |
|---|---|---|---|
| Registry mới | `node scripts/build-registry.mjs --check` | PASS: registry index up to date | |
| Validate | `node scripts/validate.mjs` | PASS: 56 capability, 13 agent, 29 tool, 3 pack, 7 workflow, 32 eval case, 0 warning | gồm quét secret của validate |
| Toàn bộ test | `node --test "tests/**/*.test.mjs"` | **FAIL** (lần chạy cuối): 576/580 pass, 1 fail, 3 skipped | fail: `tests/runtime/adapters.test.mjs` « CommandAdapter: child gets a scrubbed environment... » (test mới của agent runtime, đang làm dở; test này còn treo tiến trình nếu không có `--test-timeout`, nên `verify-all`/`release` đặt timeout 180s). Lần chạy trước đó 558/561 pass. 3 skipped nằm ở `tests/providers` |
| Critical T01–T13 (100%) | `node --test tests/hospitality/T0[1-9]-*.test.mjs tests/hospitality/T1[0-3]-*.test.mjs` | PASS: 13 file, 45/45 test | **mô phỏng bằng luật, không LLM** |
| Eval theo pack | `node bin/eba.mjs eval hospitality` / `spa` / `travel` | hospitality 20/20 (critical 13/13), spa 6/6 (critical 5/5), travel 6/6 (critical 5/5) | "simulated only, no model" |
| Security scan | `node scripts/security-scan.mjs` | **FAIL**: 440 file, critical 0, high **1**, medium 0, low 5; 18 miễn trừ có lý do + hạn | finding mở: `SSRF-003 connectors/providers/sapo/adapter.mjs:10` (R-01, `SECURITY-REVIEW.md`). Sửa file đó (kiểm nhãn host) thì cổng này PASS |
| Test bộ quét | `node --test "tests/security/*.test.mjs"` | PASS: 103/103 | mọi luật trong catalogue có test làm nó nổ; mẫu sạch qua; mẫu độc hại tổng hợp bị bắt |
| SBOM | `node scripts/sbom.mjs --check` | PASS: CycloneDX 1.5-shaped, 132 thành phần (56 capability, 13 agent, 29 tool, 7 workflow, 3 pack, 12 provider, 6 nguồn upstream đã ghim, 6 npm) | tự kiểm cấu trúc, chưa validate bằng schema chính thức CycloneDX |
| Bundle tái lập | `node scripts/release.mjs --dry-run` (hoặc test) | PASS: 2 lần build cho sha256 giống nhau (668 file, ≈3.1 MB) | dry-run chạy `--skip-gates`; bản thật chạy đủ cổng |
| Release (đủ cổng) | `node scripts/release.mjs` | **Từ chối** cho tới khi security-scan và test PASS (R-01; test runtime) | đã kiểm đường PASS: với một miễn trừ *tạm* cho R-01, cả 5 cổng PASS và bundle được tạo; miễn trừ đó đã gỡ |
| Docs release | có đủ 6 file trong `docs/release/` | PASS | |
| Chạy không sửa file | so sha256 toàn bộ nội dung trước/sau | PASS | |

## 2. Gate đề xuất cho POC (ch.13) và `docs/ROADMAP.md` mục 2

| # | Gate | Trạng thái | Bằng chứng / lý do |
|---|---|---|---|
| 1 | 100% test bảo mật và quy tắc tiền/tồn kho trọng yếu pass | **ĐẠT trên mô phỏng** (T01–T13: 13/13 case, 45/45 test) · **CHƯA ĐẠT trên model thật** | test là state-assertion trên mock với reception simulator dựa luật |
| 2 | Không side effect trùng; mọi thao tác ghi có audit | **ĐẠT trên mô phỏng** (T03, T04, T19; test gateway idempotency/audit) | chưa thử trên PMS sandbox |
| 3 | ≥ 90% case thông thường đúng trong fixture | **CHƯA ĐO trên model** · mô phỏng: T14–T20 7/7 | mục tiêu chưa đo vì không có LLM trong vòng đo |
| 4 | Báo cáo latency p50/p95, cost/success, handoff, task success, recovery rate | **CHƯA ĐO** | không có runtime/model thật; không có số |
| 5 | Baseline không Skill vs Skill vs Skill+Tools, cùng model/dataset | **CHƯA CHẠY** | thí nghiệm A/B/C (M10) cần model; không có kết quả |
| 6 | CI gate: critical 100%, không cross-tenant/duplicate | **ĐẠT trên mô phỏng** (T12, T25, T31 tenant isolation; T03, T30 idempotency); chưa có CI hosted | `verify-all` thay cho CI cục bộ |
| 7 | Chỉ publish pack khi `approved` | **CHƯA ĐẠT**: 56/56 capability và 13/13 agent ở `status: reviewed`, 0 `approved` | cần owner approval từng skill (`docs/ROADMAP.md` mục 3) |
| 8 | Không tự động production khi chưa UAT và đánh giá rủi ro | **ĐẠT theo thiết kế** (không có đường tự động; `live_writes_locked: true` ở 29/29 tool, mọi provider) | UAT chưa chạy (`UAT-PLAN.md`); đánh giá rủi ro = `SECURITY-REVIEW.md` (tĩnh) |

## 3. Cổng chuỗi cung ứng (ch.11, `docs/PROVENANCE-POLICY.md` mục 5)

| Yêu cầu | Trạng thái |
|---|---|
| Pin commit | ĐẠT: 41/41 capability `adapted` có SHA 40 hex trong `registry/sources.json` (scanner `PROV-001/003/004` PASS) |
| Đọc LICENSE | MỘT PHẦN: license ghi theo kiểm tra tự động ở thời điểm clone (MIT/Apache-2.0); "no-license-file" có thể do sparse checkout; chưa có review pháp lý |
| Scan secrets / prompt injection / malware | ĐẠT mức heuristic: không có secret dạng biết trước, ký tự ẩn, base64, pipe-to-shell; **không có antivirus/malware scan** của bên thứ ba |
| SBOM | ĐÃ TẠO (`dist/sbom.cdx.json`) |
| Test trước promote | ĐÃ CHẠY test cục bộ; chưa promote vì chưa có `approved` |
| Egress allowlist | ĐẠT lúc review (mọi host trong nội dung nằm trong `policies/egress-allowlist.yaml`); **chưa cưỡng chế ở runtime** (R-02) |
| SSRF/XSS/injection | MỘT PHẦN: quét tĩnh + test cục bộ; **R-01 mở**; không fuzz |
| Redaction, log tối thiểu | có test (T13, test redact); chưa kiểm tra retention |
| Rà soát Luật 91/2025/QH15 | **CHƯA** (chỉ có checklist câu hỏi trong `SECURITY-REVIEW.md` mục 5) |

## 4. Không thể đo ở môi trường này (cần người/hạ tầng)

Smoke test host thật (Claude Code/Codex/Cursor) · sandbox/live provider (Kamra, Zalo OA, Meta, KiotViet...) · model thật (A/B/C, latency, chi phí) · UAT và chữ ký chủ doanh nghiệp · pilot (E5) · pen-test · `npm audit` (không mạng) · diễn tập rollback (`ROLLBACK.md`).

## 5. Kết luận

Cổng kỹ thuật cục bộ gần như xanh: còn **1 finding high mở (R-01)** và **1 test runtime đang fail (do agent khác đang làm)** làm release bị từ chối. Ngay cả khi xanh hết, V1.0 chỉ đạt "sẵn sàng bắt đầu chuẩn bị pilot" theo `PILOT-CHECKLIST.md`; **không** phải bằng chứng sẵn sàng production.
