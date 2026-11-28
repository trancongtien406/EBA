# Real-run tests (2026-11-28) — what was actually executed

Chạy trên máy local của chủ dự án. Dữ liệu là giả lập; không có credential, không có API thật.

| # | Thử nghiệm | Kết quả | Mức bằng chứng |
|---|---|---|---|
| 1 | `npm run verify:all` (registry, validate, 600 test, T01–T13 critical 45/45, security-scan, SBOM, release tái lập 2 lần, read-only) | PASS (597 pass, 0 fail, 3 skip) | E2 local |
| 2 | `eba demo hotel-001 --scenario all` qua gateway + runtime thật: đặt phòng, timeout rồi reconcile (không tạo trùng), handoff, hủy có phí cần duyệt R3 | Audit 30 mục, hash-chain verified, PMS đúng trạng thái | E3 (mock) |
| 3 | **Codex CLI 0.144.4 (host thật)**: `eba` export → `.agents/skills`; `codex exec` liệt kê skill | Thấy đủ 56 skill EBA; chọn đúng `quote-confirmation` cho tình huống khách xác nhận báo giá | E3 (Codex, 1 máy) |
| 4 | Codex đọc `quote-confirmation/SKILL.md` và làm theo | Nêu đúng bước gọi `pms.quote_get`, giá chỉ từ tool, quote hết hạn → lấy quote mới và xin xác nhận lại | E3 |
| 5 | Control Center chạy thật trên 127.0.0.1, mở bằng trình duyệt: đăng nhập token, Overview (banner SIMULATION), Approval inbox, duyệt R3 | Duyệt ghi `approval.granted` vào audit; sau reload thẻ biến khỏi danh sách pending | E3 (UI, state giả lập) |
| 6 | **Paperclip 0.3.1 (commit ghim, MIT) chạy sandbox thật**: loopback 127.0.0.1:3199, telemetry tắt, HOME riêng, không credential. Client EBA tạo company/agent/task và đọc trạng thái | 3/3 test live pass; xem `docs/orchestration/live-trial.md` | E3 |
| 7 | Control Center sau sửa UX: card duyệt cập nhật tại chỗ, loading/empty/lỗi, a11y, 375px; 28 ảnh chụp | 33/33 test; `docs/release/UX-REVIEW.md` | E3 (UI) |
| 8 | `npm run smoke:codex` (script tự động) | 3/3 pass | E3 |

### Phát hiện từ Paperclip thật
- Mặc định `local_trusted`: mọi thao tác ghi chạy được không cần đăng nhập; chỉ nên dùng loopback.
- Telemetry bật mặc định (phải tắt trước lần chạy đầu); Origin giả vẫn được chấp nhận (201), Host giả bị 403.
- Ngân sách cứng hoạt động (2 sự kiện 60¢ vượt trần 100¢ → tạm dừng, 409), nhưng chính sách mặc định `unpricedUsagePolicy: block` dừng công ty ngay cả khi chi phí quan sát là $0.
- Chưa thử: UI web, chế độ có xác thực, plugin, adapter model thật, tenant isolation.
- Khuyến nghị: chỉ dùng Paperclip làm bản phản chiếu/UI tùy chọn; hệ thống ghi nhận chính vẫn là lớp điều phối EBA + gateway.

## Chưa chạy được / không đạt
- **Claude Code và Cursor**: chưa có trên máy → vẫn `pending`.
- **API nhà cung cấp thật (Kamra, Chatwoot, Zalo, KiotViet, …)**: không có credential/sandbox → chỉ chạy fixture ghi sẵn (E2).
- **A/B/C với LLM, UAT, ROI**: chưa đo.
- Chỉ Codex được thử; Codex không dùng được `agents/`, `commands/`, rules, hooks từ bản export (exporter báo unsupported).
- Lỗi UX thẻ duyệt không tự làm mới (phát hiện ở lần chạy đầu) đã được sửa; chưa có test trình duyệt tự động, chưa chụp light theme, chưa có hết hạn phiên phía server.
- Một câu hỏi bằng ngôn ngữ tự nhiên cho Codex là kiểm tra khám phá/đọc skill, không phải kiểm tra chất lượng nghiệp vụ.
