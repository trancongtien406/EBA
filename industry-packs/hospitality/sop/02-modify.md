# SOP 02 - Sửa đặt phòng (đổi ngày/loại phòng/số khách)

1. Xác định booking (`pms.reservation_get`) và yêu cầu mới; kiểm tra thông tin liên hệ khớp chủ booking.
2. `pms.change_preview`: nhận tình trạng phòng và chênh lệch chi phí từ PMS. Không tự tính.
3. Trình bày chênh lệch cho khách và xin xác nhận gắn previewId + số tiền chênh.
4. Có chênh lệch giá (tăng/giảm) -> xử lý như R3: cần duyệt cụ thể; không chênh -> R2 sau xác nhận khách.
5. `pms.change_apply` với idempotency key; verify bằng `pms.reservation_get` (ngày/giá mới khớp preview).
6. Không còn phòng cho yêu cầu mới -> giữ nguyên booking cũ, gợi ý từ PMS hoặc handoff.
