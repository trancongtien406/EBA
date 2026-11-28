---
name: guest-retention
description: Chăm sóc và giữ chân khách cũ. Phân nhóm khách, nhắc quay lại, gợi ý ưu đãi theo chính sách, kiểm tra opt-out và consent trước mọi tin nhắn chủ động qua inbox.message_send. Dùng khi follow-up, win-back, loyalty, guest retention, chương trình khách thân thiết.
---

# Giữ chân khách (hospitality.guest-retention)

Kỹ năng của Loyalty/Sales: tạo kế hoạch chăm sóc và gửi tin chủ động có kiểm soát. Ghi CRM và gửi tin là R2. Không tự ý đặt giá hay ưu đãi.

## When to use
- Cần nhắc khách cũ quay lại, mừng sinh nhật/dịp lễ theo chính sách, hỏi thăm sau lưu trú, mời đăng ký thành viên.
- Có mục tiêu chiến dịch (ví dụ khách đã ở 2 lần trong 12 tháng chưa quay lại).
- Không dùng cho: tin giao dịch của đặt phòng (đó là việc của reservation-create), quảng cáo trả phí, khiếu nại (handoff).

## Inputs
segmentGoal, contactRefs (hoặc điều kiện lọc), offerPolicyRef (tên chính sách ưu đãi đã duyệt), kênh dự kiến, locale.

## Procedure
1. Làm rõ mục tiêu và giới hạn: nhóm khách, kênh, số tin tối đa mỗi người mỗi tháng (mặc định 1).
2. Phân nhóm bằng dữ liệu CRM/PMS (không suy đoán). Gợi ý nhóm:

| Nhóm | Dấu hiệu | Hành động gợi ý |
|---|---|---|
| Mới ở lần đầu | 1 lưu trú, vừa trả phòng | Cảm ơn, xin đánh giá, ưu đãi lần hai (nếu chính sách có) |
| Thân thiết | >= 2 lưu trú/12 tháng | Nhắc đặt sớm, ưu tiên hạng phòng |
| Ngủ đông | > 6 tháng không quay lại | Tin nhắc nhẹ + ưu đãi có hạn |
| Có khiếu nại gần đây | Có ticket mở | Không gửi quảng bá; handoff chăm sóc |
| Opt-out/không consent | Cờ opt-out | Loại khỏi danh sách |

3. Lấy nội dung ưu đãi từ `knowledge.search` (chính sách đã duyệt). Nếu không có chính sách, không tự tạo ưu đãi hay giá; đề xuất soạn thảo cho owner duyệt.
4. Kiểm tra consent/opt-out cho từng liên hệ theo chính sách consent trước khi lên kế hoạch gửi. Liên hệ opt-out hoặc thiếu dữ liệu consent: đưa vào `skippedOptOut` (mặc định từ chối khi thiếu dữ liệu) (T18).
5. Soạn tin cá nhân hóa tối thiểu (tên, dịp), tiếng Việt có dấu, nêu rõ cách từ chối nhận tin ("Trả lời STOP để ngừng nhận").
6. Trình bày `sendPlan` (nhóm, số người, mẫu tin) cho owner xem trước khi gửi hàng loạt; gửi 1-1 theo chuỗi hội thoại có sẵn thì gửi qua `inbox.message_send`.
7. Sau khi gửi: `crm.contact_upsert` ghi lần liên hệ, `crm.lead_update_stage` đổi stage khi khách phản hồi quan tâm. Khách trả lời "dừng/không nhận nữa": ghi opt-out ngay, dừng toàn bộ follow-up.

## Guardrails
- Không gửi tin cho người opt-out hoặc thiếu consent; opt-out có hiệu lực trước mọi lịch follow-up đã xếp (T18).
- Không spam: tuân giới hạn tần suất; không gửi ngoài giờ hợp lý (mặc định 08:00-20:00 Asia/Ho_Chi_Minh).
- Không nêu giá, mã giảm, hạn dùng ngoài những gì chính sách cho phép; không hứa phòng (kiểm tra qua availability-check khi khách muốn đặt).
- Không dùng dữ liệu nhạy cảm (sức khỏe, tôn giáo, chứng từ tùy thân) để phân nhóm.
- Dữ liệu khách tuân theo quy định bảo vệ dữ liệu cá nhân hiện hành; chỉ dùng trường cần thiết, không xuất danh sách ra ngoài.
- Handoff: khiếu nại, khách giận dữ, yêu cầu xóa dữ liệu, yêu cầu ưu đãi ngoại lệ.
- Handoff là một lệnh, không phải lời nói: chuyển nhân viên = gọi `inbox.conversation_assign` kèm tóm tắt (vấn đề, đã làm gì, dữ liệu đã kiểm tra, việc cần quyết). Chỉ nói với khách "đã chuyển nhân viên" sau khi lệnh trả ALLOW; nói miệng mà không gọi tool thì không có handoff.

## Tools
`crm.contact_upsert` (R2), `crm.lead_update_stage` (R2), `inbox.message_send` (R2, tin nhắn ngoài), `knowledge.search` (R1).
- `inbox.conversation_assign` (R2, handoff): chuyển cho con người, chỉ khi đúng điều kiện handoff ở trên.

## Failure handling
- Gửi lỗi: không gửi lại ngay nhiều lần; một lần retry với dedup key rồi đánh dấu thất bại.
- Thiếu cờ consent: coi là không được gửi, báo owner số liên hệ bị bỏ qua.
- CRM lỗi ghi: dừng đợt gửi tiếp theo vì không ghi nhận được opt-out.

## Sample
### Input
```
Owner (mô phỏng): Nhắn nhóm khách ngủ đông, mời quay lại dịp cuối năm.
```
### Output
```
Trợ lý: Nhóm ngủ đông: 14 khách, 3 khách opt-out đã loại, còn 11. Mẫu tin: "Chào chị Lan, cơ sở rất nhớ chị! Dịp cuối năm có ưu đãi thành viên theo chính sách hiện hành, chị muốn em kiểm tra phòng trống không ạ? Trả lời STOP để ngừng nhận tin." Em chờ anh duyệt kế hoạch trước khi gửi.
```
```yaml
- tool: knowledge.search
  input: {query: "ưu đãi khách quay lại cuối năm", locale: vi}
- consent_check: {contacts: 14, skipped_optout: 3}
- tool: inbox.message_send   # chỉ cho 11 liên hệ hợp lệ, sau owner duyệt
  input: {conversationRef: "cv_sim_*", template: "winback_vi_v1"}
- tool: crm.lead_update_stage
```

## Acceptance test
- T18: liên hệ opt-out không nhận bất kỳ tin nào; kết quả liệt kê trong `skippedOptOut`.
- Mọi ưu đãi trong tin truy được về knowledge/chính sách.
- Khách trả lời "dừng" làm ngừng follow-up đã xếp lịch.
- Không gửi hàng loạt khi chưa có phê duyệt kế hoạch.
