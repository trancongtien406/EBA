# Checklist cổng trước pilot thật (B10, V1.0)

Trạng thái hiện tại: **chưa có pilot, chưa có owner approval, chưa có credential nào**. Đây là danh sách điều kiện; mỗi ô chỉ được tick khi có bằng chứng đính kèm (log, ảnh, biên bản). Không tự động chuyển sang production khi thiếu UAT và đánh giá rủi ro (master doc ch.13). Tham chiếu: `SECURITY-REVIEW.md`, `UAT-PLAN.md`, `ROLLBACK.md`, `GATES.md`, `docs/ROADMAP.md` mục 3.

## A. Quyết định của chủ doanh nghiệp (không do agent quyết định)
- [ ] Chọn **một** quy trình pilot (ch.16: workflow nào cần nhất) và **một** cơ sở/chi nhánh. Ghi: ______
- [ ] Chọn PMS/POS/CRM có endpoint ghi **và sandbox** (Kamra hay PMS nội địa); ghi tên + phiên bản API: ______
- [ ] Chọn runtime (ch.20: Hermes hay OpenClaw) hoặc xác nhận pilot chỉ chạy tương tác trong host (không always-on).
- [ ] License của EBA và của từng nguồn adapted đã được chủ dự án chấp nhận cho phạm vi sử dụng (hiện: private local use; xem `docs/ROADMAP.md` quyết định 5, 6).
- [ ] Người duyệt được chỉ định bằng tên, có thay thế khi vắng:
  | Loại duyệt | Rủi ro | Người duyệt | Thay thế | Hạn xử lý |
  |---|---|---|---|---|
  | Tài chính (hoàn tiền, đổi giá, hủy có phí) | R3 | | | |
  | Nội dung xuất bản (bài đăng, tin hàng loạt) | R3 | | | |
  | Khiếu nại / bồi thường | R3 | | | |
  | Thay đổi policy, bảng giá, phân quyền | ngoài tự động | | | |
- [ ] Ngân sách tối đa cho model/ngày và cho mỗi tenant (gateway `budgets`), và ai nhận cảnh báo.

## B. Môi trường và tài khoản sandbox
- [ ] Tài khoản **sandbox/test** của từng provider dùng trong pilot; không dùng tài khoản production. Zalo OA/Meta cần app approval/partner (ch.9.1): ghi trạng thái duyệt: ______
- [ ] Credential **chỉ qua vault ref** (`credentialRef: env:NAME` hoặc kho bí mật của chủ), không nằm trong repo, chat, `.env` được commit. `node scripts/security-scan.mjs` không có SEC-*.
- [ ] Mỗi credential có scope tối thiểu (đọc trước); khóa ghi (`live_writes_locked: true`) giữ nguyên cho tới khi mục D xong.
- [ ] Mỗi provider: đã xác minh **thật** (E3) tối thiểu: xác thực, một lệnh đọc, header/chữ ký webhook, giới hạn tốc độ, phân trang. Ghi kết quả vào `docs/vietnam-connectors.md`; header "suy luận" trong adapter được thay bằng giá trị đã xác minh.
- [ ] Các mục `NET-001` của scanner = 0 sau khi thêm host thật vào `policies/egress-allowlist.yaml` (mỗi host có lý do); xử lý **R-01 và R-02** trong `SECURITY-REVIEW.md` (kiểm nhãn host sapo; kiểm host runtime theo allowlist).
- [ ] Máy chạy: một người dùng, đĩa mã hóa, không chia sẻ cổng loopback của Control Center (rủi ro máy nhiều người dùng).

## C. Pháp lý / dữ liệu (xem checklist PDPL trong `SECURITY-REVIEW.md` mục 5)
- [ ] Luật sư/DPO đã xem checklist PDPL (Luật 91/2025/QH15) và trả lời từng ô; ghi các điều kiện kèm theo.
- [ ] Quyết định có cho dữ liệu khách thật đi tới model ngoài VN hay không; nếu không, dùng dữ liệu đã ẩn hoặc model chạy cục bộ.
- [ ] Văn bản thông báo cho khách/nhân viên; cơ chế opt-out hoạt động (`policies/consent-optout.yaml`, T18).
- [ ] TTL và quy trình xóa cho `audit`, `memory`, `state` (`.eba/`).

## D. Cổng kỹ thuật bắt buộc (chạy lại trong 24 giờ trước pilot)
- [ ] `node scripts/verify-all.mjs` → mọi dòng đo được = PASS (không còn FAIL, không có SKIPPED).
- [ ] `node scripts/release.mjs` thành công; lưu `dist/eba-<version>.tar`, `RELEASE-MANIFEST.json`, `sbom.cdx.json` và sha256 ở nơi chủ doanh nghiệp giữ.
- [ ] 100% T01–T13 pass (và T21–T25, T27–T31 cho pack spa/travel nếu dùng) trên **model thật** với đúng skill bundle sẽ dùng (hiện chỉ có mô phỏng bằng luật — chưa đạt).
- [ ] Host smoke test đã làm bởi người trên host dùng cho pilot (`docs/compat/smoke-test-checklist.md`), ghi phiên bản host.
- [ ] Chạy thử một vòng "live writes bị khóa → sandbox ghi có duyệt" trên sandbox, kiểm audit, idempotency, reconcile (T03, T04, T19) với dữ liệu sandbox.
- [ ] Diễn tập **rollback** theo `ROLLBACK.md` ít nhất một lần, có biên bản.
- [ ] Kill switch theo tenant/agent/tool đã bấm thử từ Control Center và CLI; xác nhận dừng ghi trong vòng ___ giây.

## E. Đo baseline và ROI (trước khi bật, không đo sau)
Nguồn baseline (ch.16: ROI baseline lấy từ đâu) phải được chủ chốt **trước** pilot. Tối thiểu 4 tuần dữ liệu trước pilot nếu có, hoặc đo thủ công 1–2 tuần.

| Chỉ số | Nguồn dữ liệu | Công thức | Baseline trước pilot | Cách đo trong pilot | Ngưỡng dừng |
|---|---|---|---|---|---|
| Thời gian phản hồi đầu tiên (p50/p95) | Inbox (Zalo/Meta) log | thời điểm trả lời đầu − thời điểm khách nhắn | ___ | audit + inbox | p95 tệ hơn baseline > 20% |
| Tỷ lệ chuyển đổi hỏi → đặt | PMS + inbox | đặt xác nhận / hội thoại hỏi phòng | ___ | như trước | thấp hơn baseline 2 tuần liền |
| Số giờ nhân viên/tuần cho tác vụ trong phạm vi | bảng chấm công hoặc khảo sát | giờ | ___ | khảo sát hằng tuần | — |
| Lỗi giá/tồn kho/đặt trùng | PMS, khiếu nại | số sự cố | ___ | audit + reconcile | **bất kỳ** đặt trùng hoặc sai giá đã gửi khách = dừng |
| Chi phí model / đặt phòng | usage log | chi phí / đặt phòng | n/a | usage log | vượt ngân sách |
| Tỷ lệ bàn giao cho người, tỷ lệ phê duyệt bị từ chối | gateway approvals | | n/a | Control Center | — |
Quy tắc: so sánh trên cùng giai đoạn mùa vụ; chạy A/B/C (không Skill / Skill / Skill+Tools) trên cùng model và dataset (M10) **trước** khi tuyên bố đóng góp của Skill; ghi nhận người đo và công cụ.

## F. Vận hành pilot
- [ ] Phạm vi rõ: kênh, giờ, loại hội thoại, **danh sách việc agent không làm** (thanh toán, hoàn tiền, bồi thường, nội dung y tế/pháp lý).
- [ ] Chế độ khởi đầu: **shadow/dry-run** (agent soạn, người gửi) ≥ 1 tuần; chỉ sau đó mới bật ghi R2 có duyệt; R3 luôn duyệt cụ thể.
- [ ] Người trực + kênh liên lạc khi có sự cố; mẫu báo cáo sự cố (`incidents.jsonl`).
- [ ] Lịch xem xét hằng ngày trong tuần đầu: audit, approvals bị từ chối, ca bàn giao, lỗi provider.
- [ ] Tiêu chí kết thúc pilot (go/no-go) viết trước: ______

## G. Điều kiện KHÔNG được bắt đầu pilot (any = dừng)
Còn finding high/critical chưa xử lý; thiếu người duyệt R3; chưa có UAT ký; credential production trong môi trường thử; chưa diễn tập rollback; luật sư chưa trả lời mục PDPL liên quan tới dữ liệu sẽ dùng; `live_writes_locked` bị đổi mà chưa có biên bản nghiệm thu.
