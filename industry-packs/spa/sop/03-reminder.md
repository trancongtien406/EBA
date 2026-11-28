# SOP 03 - Nhắc lịch

Dữ liệu mô phỏng. Giá, giờ trống, chỗ còn chỉ lấy từ công cụ mock.

1. Đọc lịch `confirmed` trong cửa sổ bằng `calendar.appointment_list`; bỏ lịch đã hủy/đã qua.
2. Kiểm tra consent/opt-out từng khách ngay trước khi gửi; opt-out hoặc thiếu dữ liệu -> bỏ qua và ghi `skippedOptOut`.
3. Gửi `inbox.message_send` (`purpose: followup`) với requestId theo `reminder:<appointmentId>:<mốc>`; kèm cách STOP. Chỉ trong 08:00-20:00 giờ cơ sở.
4. STOP -> `crm.contact_upsert` ghi opt-out, dừng mọi tin sau đó.
