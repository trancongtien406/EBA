# Known limitations — EBA V0.1 → V1.0 (private local use)

Trạng thái lần chạy cuối: `npm run verify:all` PASS mọi gate đo được — 56 capabilities, 13 agents, 29 tools, 3 packs (hospitality, spa, travel), 7 workflows, 32 eval cases, 12 provider connectors; 600 test (597 pass, 3 skip); security-scan 0 high; release bundle tái lập. Bằng chứng thực chạy: `docs/release/REAL-TESTS.md`.

## Chưa được kiểm chứng
- **Host**: chỉ Codex được thử thật (khám phá + đọc 56 skill). Claude Code, Cursor: pending. Agents/commands/rules/hooks chưa có mapping đã kiểm chứng.
- **Provider thật**: Chatwoot đã chạy thật trên sandbox Docker (E3/E4-sandbox, chỉ kênh API); Kamra bị chặn (image private, amd64, RAM); mọi connector khác chỉ fixture ghi sẵn (E2). `live_writes_locked: true` (gateway chỉ đọc manifest nên không chặn được adapter thật nếu bị đăng ký — chỉ dùng trong sandbox). Zalo/Sapo/Haravan chỉ có nguồn phụ; MISA gần như chưa xác minh; Twenty E0 (không có API surface trong nguồn); Kamra không có quote/hold (ta giả lập) và thuế Ấn Độ — bị từ chối với VN/VND.
- **Chất lượng model**: A/B/C đã chạy 1 lượt (Codex gpt-5.6-sol, 60 run, n nhỏ): thành công A 12/20, B 13/20, C 11/20→17/20 sau sửa wording handoff; 0 số tiền bịa; red team 18/18 (C). Chưa đạt ≥90%; kịch bản chọn sau khi thấy lỗi nên có nguy cơ tune-to-test (`docs/evaluation-results.md`). Hai skill professional vừa được thêm quy tắc handoff nhưng CHƯA chạy lại để xác nhận. UAT, ROI chưa đo.
- **Duyệt**: 0/56 capability `approved` (tất cả `reviewed`). Chưa có owner sign-off.
- **Pháp lý VN**: PDPL 91/2025/QH15, Nghị định 91/2020, 13/2023 chỉ là checklist chủ cần xác nhận.

## Giới hạn thiết kế
- Gateway: một writer cho mỗi store, không khóa file đa tiến trình; ghi approval/budget/invocation không cùng một transaction (crash → fail closed). Control Center chỉ thấy kill switch đặt ngoài sau khi nạp lại state.
- Runtime: `tick()` là lời gọi thư viện, chưa phải service nền; JSONL không nén; chưa kiểm DST; `CommandAdapter` chỉ test với script giả (Codex/Claude thật chưa nói giao thức tool của ta).
- Orchestration: lớp EBA tự viết là hệ thống chính; Paperclip đã chạy sandbox E3 (loopback, telemetry tắt) và chỉ nên là bản phản chiếu tùy chọn (không auth, Origin không kiểm, budget chỉ tính tiền đã định giá); AgentTeams chưa chạy. Cây báo cáo `reports_to` chưa có trong schema agent.
- Tool/Port: sapo/haravan/misa/booking-com dùng tool giữ chỗ vì chưa có manifest `commerce.*`, `accounting.*`, `pos.*`; `inbox.message_list` chưa có `cursor`; `pms.reservation_create` thiếu tên/SĐT khách (cần `guestResolver`); purpose `reminder` chưa có (dùng `followup`); allowlist agent chưa gồm tool calendar/tour.
- Security scan là heuristic; câu chữ phòng thủ ("never…") hạ mức nghiêm trọng nên có thể bị lợi dụng; 18 suppression có hạn 2027-05-28.
- Skill adapted: đối chiếu nguồn ở SHA đã ghim; superpowers có script server/URL ngoài (không dùng), `executing-plans` mâu thuẫn mô hình duyệt (không dùng). Nguồn Postiz (AGPL) và repo không license: chỉ tham chiếu hợp đồng.
- UI Control Center: đã sửa UX (cập nhật tại chỗ, trạng thái, a11y, mobile); còn thiếu test trình duyệt tự động, light theme chưa chụp, chưa có hết hạn phiên phía server; KPI doanh thu/lead chưa theo dõi.
- Không commit (theo chủ dự án); `.sources/` và `dist/` là cục bộ, gitignore.
