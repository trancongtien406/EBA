# SOP 01 - Đặt phòng: availability -> quote -> confirm -> create -> verify

Dữ liệu mô phỏng. Giá/tồn/thuế chỉ lấy từ công cụ PMS mock.

1. **Thu thập**: arrivalDate, departureDate (departure > arrival, ngày địa phương), adults, children, roomType, guestContactRef, source, requestId. Thiếu trường -> hỏi lại; không đoán. (Bắt buộc hỏi, không tự điền.)
2. **Availability**: `pms.availability_search`. Không có phòng -> chỉ gợi ý phương án do PMS trả về (loại phòng/ngày khác), không bịa; không có phương án -> handoff.
3. **Quote**: `pms.quote_get` -> quoteId, amountMinor, currency, taxesMinor, expiresAt, policyVersion, availabilityToken. Không tự tính giá/thuế.
4. **Confirm**: gửi khách số tiền chính xác, điều khoản hủy, hạn quote. Xác nhận của khách gắn quoteId + số tiền; "ok" mơ hồ chưa đủ.
5. **Kiểm tra hiệu lực**: quote hết hạn -> lấy quote mới và xin xác nhận lại. Giá khác quote cũ -> báo khách và xin xác nhận lại.
6. **Create**: `pms.reservation_create` với idempotency key (tenant + requestId). Timeout không rõ kết quả -> truy vấn theo idempotency key trước khi thử lại (UNKNOWN_OUTCOME).
7. **Verify**: `pms.reservation_get` - booking_id tồn tại, giá khớp quote. Chỉ khi đó gửi xác nhận (`inbox.message_send`) và cập nhật CRM (`crm.contact_upsert`). Không gửi xác nhận giả.
8. **Ghi nhận audit**: requestId, quoteId, bookingId, thời điểm.
