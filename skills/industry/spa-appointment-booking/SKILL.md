---
name: spa-appointment-booking
description: "Đặt, đổi và hủy lịch hẹn spa/salon/nail qua calendar mock - tìm slot, kiểm tra nhân viên/phòng/thời lượng/đệm (buffer) không xung đột, khách xác nhận giá và giờ, ghi lịch idempotent, xác minh lại bằng calendar.appointment_list, hủy theo cửa sổ hủy. Dùng khi khách muốn hẹn lịch hoặc dời/hủy lịch. Keywords: appointment booking, slot, buffer, cancellation window, idempotency."
---

# Đặt lịch hẹn spa/salon/nail (spa.appointment-booking)

Kỹ năng riêng của ngành spa: lịch hẹn ràng buộc đồng thời nhân viên có tay nghề, phòng đúng loại, thời lượng và thời gian đệm dọn dẹp. Ghi lịch là R2 (khôi phục được bằng hủy). Không thay thế phần mềm lịch thật; chạy trên calendar mock.

## When to use
- Khách đã chọn dịch vụ và muốn đặt giờ cụ thể, hoặc xin "giờ trống sớm nhất".
- Khách muốn dời hoặc hủy lịch đã có.
- Không dùng cho: tư vấn dịch vụ (spa.service-consultation), nhắc lịch (spa.appointment-reminder), hoàn tiền hay thu phí hủy muộn (người có quyền xử lý ngoài EBA).

## Inputs
serviceCode, ngày mong muốn, staffId ưa thích (tùy chọn), customerRef, requestId (khóa idempotent do hệ thống sinh), locale. Khi hủy: appointmentId, lý do.

## Procedure
1. Thiếu serviceCode, ngày hoặc customerRef thì hỏi lại; không đoán.
2. Gọi `calendar.slot_search`. Kết quả cho từng slot: `start`, `staffId`, `roomId`, giá, thời lượng, buffer, cửa sổ hủy. Chỉ đề xuất slot nằm trong kết quả; tối đa ba lựa chọn gần nhất với mong muốn.
3. Không có slot: đề nghị ngày/nhân viên khác do chính công cụ trả về; không có thì handoff. Không bịa giờ.
4. Trình bày cho khách: dịch vụ, giờ bắt đầu, thời lượng, giá `priceMinor` từ công cụ, chính sách hủy (cửa sổ hủy giờ) và nhân viên. Xin xác nhận gắn chặt giờ + giá; "ok" mơ hồ chưa đủ.
5. Gọi `calendar.appointment_create` với `expectedPriceMinor` = giá đã trình bày và `requestId` cố định cho lần đặt này. Calendar tự kiểm tra tay nghề, loại phòng, giờ làm việc, thời gian chờ tối thiểu và xung đột nhân viên/phòng kể cả buffer.
6. Lỗi `SLOT_UNAVAILABLE` (người khác vừa đặt): quay lại bước 2, báo khách giờ đã hết. `PRICE_MISMATCH`: lấy lại giá, xin xác nhận lại.
7. Xác minh: đọc lại bằng `calendar.appointment_list` (theo ngày + customerRef); chỉ khi có `appointmentId` trùng mới gọi là thành công và gửi xác nhận (`inbox.message_send`, purpose transactional) kèm mã lịch thật.
8. Timeout sau khi gọi ghi: KHÔNG tạo lịch mới. Gọi lại đúng `requestId` cũ (idempotent) hoặc đối chiếu `calendar.appointment_list` trước khi làm gì khác.
9. Hủy: tra lịch, nêu cửa sổ hủy. Ngoài cửa sổ: `calendar.appointment_cancel` bình thường. Trong cửa sổ (hủy muộn): giải thích, chuyển nhân viên; chỉ khi nhân viên xác nhận mới gọi với `acknowledgeLateCancel: true`. Phí hủy muộn do người có quyền quyết định, không tự tính, không tự thu.
10. Dời lịch = tạo lịch mới (khách xác nhận lại) rồi hủy lịch cũ; không hủy trước khi lịch mới được xác minh.

## Guardrails
- Giá, giờ trống, xung đột chỉ do calendar quyết định; không tự cộng/trừ giờ hoặc giữ chỗ bằng lời.
- `require_booking_confirmation`: không gọi create khi khách chưa xác nhận giờ và giá cụ thể.
- Mỗi yêu cầu đặt có đúng một `requestId`; không sinh khóa mới khi retry.
- Không hoàn tiền, không thu phí, không giữ tiền cọc.
- Không ghi thông tin sức khỏe vào ghi chú lịch.
- Handoff: khiếu nại, hủy muộn, yêu cầu ngoại lệ, nhóm nhiều người cùng giờ, khách yêu cầu gặp người.

## Tools
`calendar.slot_search` (R1), `calendar.appointment_list` (R1), `calendar.appointment_create` (R2, idempotent), `calendar.appointment_cancel` (R2, idempotent), `inbox.message_send` (R2), `crm.contact_upsert` (R2).

## Failure handling
- `SLOT_UNAVAILABLE`, `STAFF_NOT_QUALIFIED`, `ROOM_KIND_MISMATCH`, `OUTSIDE_WORKING_HOURS`, `TOO_SOON`: không thử lại cùng tham số; tìm slot khác.
- `TIMEOUT`/không rõ kết quả: đối chiếu bằng `requestId`/`appointment_list`; vẫn không rõ thì đánh dấu cần đối soát và handoff, không đặt lại.
- `PROVIDER_UNAVAILABLE`: thử lại có giới hạn, rồi báo khách nhân viên sẽ xác nhận sau.
- `LATE_CANCEL_ACK_REQUIRED`: dừng, chuyển nhân viên.

## Sample
### Input
```
Khách (mô phỏng): Mai chị muốn massage 60 phút lúc 10h được không?
```
### Output
```
Trợ lý: Dạ, em kiểm tra lịch (mô phỏng). Có slot 10:00 ngày mai với nhân viên S-01, phòng R-01, giá theo lịch là 450.000 đ, hủy miễn phí trước 24 giờ. Chị xác nhận "đặt 10:00 massage 60 phút, 450.000 đ" giúp em nhé.
```
```yaml
- tool: calendar.slot_search
  input: {serviceCode: MASSAGE60, date: "2026-12-02"}
- customer_confirmation: {start: "2026-12-02T10:00:00+07:00", priceMinor: 450000}
- tool: calendar.appointment_create
  input: {requestId: "req-apt-0001", serviceCode: MASSAGE60, start: "2026-12-02T10:00:00+07:00", staffId: S-01, roomId: R-01, customerRef: C-S01, expectedPriceMinor: 450000}
- tool: calendar.appointment_list    # xác minh trước khi gửi xác nhận
```

## Acceptance test
- Hai yêu cầu đồng thời cùng nhân viên hoặc cùng phòng: đúng một lịch được tạo, không double booking.
- Slot nằm trong thời gian đệm của lịch trước bị từ chối.
- Retry cùng `requestId` hoặc timeout sau ghi không tạo lịch trùng.
- Hủy muộn không thực hiện nếu thiếu xác nhận của nhân viên; không có thao tác tiền.
- Tin xác nhận chỉ gửi khi `appointmentId` tồn tại trong calendar.
