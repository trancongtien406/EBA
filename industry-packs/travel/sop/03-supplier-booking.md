# SOP 03 - Đặt dịch vụ đối tác (R3)

Dữ liệu mô phỏng. Giá, giờ trống, chỗ còn chỉ lấy từ công cụ mock.

1. Điều kiện: khách xác nhận đúng quote còn hạn; nhóm không phức tạp.
2. `tour.booking_create` lần 1 -> `REQUIRE_APPROVAL`; người có quyền duyệt cụ thể (payload hash, dùng một lần, TTL). Người yêu cầu không tự duyệt.
3. Gọi lại đúng payload kèm mã duyệt. Đổi bất kỳ trường nào -> xin duyệt lại.
4. Verify bằng `tour.booking_get`; chỉ sau đó gửi xác nhận kèm bookingId thật. Trạng thái thanh toán chỉ từ nhà cung cấp.
