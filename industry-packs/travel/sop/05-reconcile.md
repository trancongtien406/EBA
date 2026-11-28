# SOP 05 - Đối soát khi không rõ kết quả

Dữ liệu mô phỏng. Giá, giờ trống, chỗ còn chỉ lấy từ công cụ mock.

1. Timeout sau gọi `tour.booking_create`: không tạo yêu cầu mới.
2. `tour.booking_get` theo requestId; nếu có booking thì dùng, nếu chưa thì gọi lại đúng requestId cũ (idempotent, không trừ chỗ hai lần).
3. Vẫn không rõ -> NEEDS_RECONCILIATION, handoff kèm requestId, quoteId, approvalId. Không gửi xác nhận.
