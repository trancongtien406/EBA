---
name: spa-appointment-reminder
description: "Nhắc lịch hẹn spa/salon/nail theo cửa sổ thời gian từ calendar.appointment_list, chỉ gửi cho lịch còn hiệu lực, kiểm tra consent/opt-out trước mỗi tin, không gửi trùng, ghi nhận phản hồi xác nhận/dời/STOP. Dùng khi cần nhắc lịch ngày mai hoặc nhắc giờ trước buổi hẹn. Keywords: appointment reminder, no-show reduction, opt-out, consent."
---

# Nhắc lịch hẹn (spa.appointment-reminder)

Kỹ năng riêng của ngành spa để giảm khách quên lịch. Gửi tin chủ động là R2 (tin ngoài). Phần giữ chân/khuyến mãi dùng `professional.grow-pipeline`; kỹ năng này chỉ làm tin nhắc lịch dạng dịch vụ.

## When to use
- Owner/lễ tân yêu cầu "nhắc các lịch ngày mai" hoặc "nhắc lịch trong 2 giờ tới".
- Sau khi khách đặt lịch và cần nhắc theo quy tắc của cơ sở (ví dụ trước 24 giờ).
- Không dùng cho: gửi ưu đãi/quảng bá (cần consent marketing và kỹ năng khác), xác nhận đặt lịch ban đầu (spa.appointment-booking), khiếu nại.

## Inputs
cửa sổ nhắc (fromDate, toDate, hoặc số giờ trước giờ hẹn), mẫu tin (locale), múi giờ cơ sở, giờ gửi cho phép (mặc định 08:00-20:00 giờ cơ sở).

## Procedure
1. Đọc lịch bằng `calendar.appointment_list` với trạng thái `confirmed` trong cửa sổ yêu cầu. Lịch `cancelled` không bao giờ được nhắc.
2. Với từng lịch, kiểm tra điều kiện: giờ hẹn vẫn ở tương lai; chưa có tin nhắc cho lịch này (khóa dedup `reminder:<appointmentId>:<loại>`); giờ gửi nằm trong khung cho phép.
3. Kiểm tra consent/opt-out của `customerRef` theo chính sách consent của gói. Opt-out hoặc thiếu dữ liệu consent: bỏ qua, ghi vào `skippedOptOut`; không gửi "một lần cuối".
4. Soạn tin ngắn, tiếng Việt có dấu: tên dịch vụ, ngày giờ, địa điểm theo knowledge, cách xác nhận/dời, và dòng "Trả lời STOP để ngừng nhận tin nhắc". Không kèm giá hay khuyến mãi.
5. Gửi qua `inbox.message_send` với `purpose: followup` (enum `purpose` của công cụ chưa có `reminder`; dùng `followup` là mục đích chịu kiểm tra consent), `guestRef`, `requestId` xác định theo dedup key. Gửi lại cùng khóa không tạo tin thứ hai.
6. Khách trả lời "STOP/dừng": ghi opt-out bằng `crm.contact_upsert`, dừng mọi tin nhắc và tin chủ động tiếp theo cho người đó ngay, kể cả tin đã xếp lịch.
7. Khách trả lời muốn dời/hủy: chuyển spa.appointment-booking; không tự sửa lịch trong kỹ năng này.
8. Báo cáo tóm tắt: số lịch đọc được, số tin gửi, số bỏ qua theo lý do (opt-out, đã nhắc, đã hủy, ngoài khung giờ).

Bảng loại bỏ khi lập danh sách nhắc:

| Tình huống | Hành động | Ghi nhận |
|---|---|---|
| Lịch `cancelled` | Không nhắc | `skipped: cancelled` |
| Đã có tin nhắc cùng mốc | Không gửi lại | `skipped: already_reminded` |
| Opt-out hoặc thiếu consent | Không gửi | `skippedOptOut` |
| Ngoài khung giờ gửi | Lùi sang khung giờ gần nhất, nếu quá giờ hẹn thì bỏ | `skipped: outside_window` |
| Giờ hẹn đã qua | Không nhắc | `skipped: past` |

## Guardrails
- Opt-out/thiếu consent thắng mọi lịch nhắc đã xếp; kiểm tra ngay trước khi gửi, không dùng danh sách cũ.
- Tin nhắc chỉ chứa thông tin của chính khách đó; không nêu tên khách khác, không gửi danh sách ra ngoài.
- Không nêu lý do sức khỏe hay chi tiết nhạy cảm trong tin.
- Không gửi ngoài khung giờ; không quá một tin nhắc cho mỗi mốc.
- Tin nhắn là dữ liệu mô phỏng, không có kênh thật; kết quả "đã ghi nhận" khác "đã giao".

## Tools
`calendar.appointment_list` (R1), `inbox.message_send` (R2, tin ngoài), `crm.contact_upsert` (R2, ghi opt-out), `knowledge.search` (R1, địa chỉ/mẫu tin).

## Failure handling
- `OPTED_OUT`/`CONSENT_MISSING` từ cổng chính sách: bỏ qua người đó, không tìm kênh khác để lách.
- Lỗi gửi tạm thời: thử lại một lần với cùng `requestId`, sau đó đánh dấu thất bại và báo owner.
- Calendar lỗi: không gửi dựa trên dữ liệu cũ; báo owner đợt nhắc chưa chạy.
- Không rõ tin đã gửi hay chưa: kiểm tra lịch sử hội thoại trước khi gửi lại.

## Sample
### Input
```
Owner (mô phỏng): Nhắc các lịch hẹn ngày 2/12 giúp em.
```
### Output
```
Trợ lý: Có 2 lịch confirmed ngày 2/12. Đã nhắc 1 khách (C-S02). Bỏ qua 1 khách đã opt-out (C-S03), không gửi. Mẫu tin: "Chào chị, nhắc lịch massage 60 phút lúc 10:00 ngày 2/12. Trả lời STOP để ngừng nhận tin nhắc." (mô phỏng, chưa giao thật).
```
```yaml
- tool: calendar.appointment_list
  input: {fromDate: "2026-12-02", toDate: "2026-12-02", status: confirmed}
- consent_check: {C-S02: granted, C-S03: opted_out}
- tool: inbox.message_send   # chỉ cho C-S02
  input: {requestId: "reminder:APT-A-0002:24h", purpose: followup, guestRef: C-S02}
```

## Acceptance test
- Khách opt-out hoặc chưa có consent không nhận tin nhắc; được liệt kê trong `skippedOptOut`.
- Lịch đã hủy không bị nhắc.
- Chạy lại cùng cửa sổ không gửi trùng.
- STOP làm dừng ngay các tin sau đó.
