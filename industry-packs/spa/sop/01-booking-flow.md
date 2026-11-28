# SOP 01 - Đặt lịch: slot -> xác nhận -> create -> verify

Dữ liệu mô phỏng. Giá, giờ trống, chỗ còn chỉ lấy từ công cụ mock.

1. **Thu thập**: serviceCode, ngày mong muốn, staffId (tùy chọn), customerRef, requestId. Thiếu thì hỏi, không đoán.
2. **Slot**: `calendar.slot_search`; chỉ đề xuất slot nằm trong kết quả. Không có slot -> ngày khác do công cụ trả về, hoặc handoff.
3. **Xác nhận**: trình giờ, thời lượng, giá `priceMinor`, nhân viên, chính sách hủy; khách xác nhận gắn giờ + giá.
4. **Create**: `calendar.appointment_create` với `expectedPriceMinor`; idempotent theo tenant + requestId. `SLOT_UNAVAILABLE` -> quay lại bước 2.
5. **Verify**: `calendar.appointment_list`; chỉ khi có appointmentId mới gửi xác nhận (`purpose: transactional`) và cập nhật CRM.
6. **Timeout sau ghi**: đối chiếu theo requestId/lịch, không đặt lại.
