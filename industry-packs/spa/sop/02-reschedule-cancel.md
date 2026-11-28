# SOP 02 - Dời/hủy lịch và cửa sổ hủy

Dữ liệu mô phỏng. Giá, giờ trống, chỗ còn chỉ lấy từ công cụ mock.

1. Tra lịch theo customerRef; nêu cửa sổ hủy của cơ sở (từ `calendar.slot_search`/lịch).
2. Ngoài cửa sổ: `calendar.appointment_cancel` bình thường, xác minh trạng thái cancelled.
3. Trong cửa sổ (hủy muộn): giải thích, chuyển nhân viên. Chỉ khi nhân viên xác nhận mới gọi với `acknowledgeLateCancel: true`. Phí (nếu có) do người có quyền quyết định ngoài EBA; EBA không tính, không thu.
4. Dời lịch: tạo lịch mới (khách xác nhận lại), xác minh, rồi mới hủy lịch cũ.
