# SOP 02 - Báo giá có hạn

Dữ liệu mô phỏng. Giá, giờ trống, chỗ còn chỉ lấy từ công cụ mock.

1. Đủ productId, departureId, adults, children. Kiểm tra quy mô: vượt ngưỡng tự động hoặc yêu cầu đặc biệt -> SOP 04.
2. `tour.inventory_search` kiểm chỗ; `tour.quote_get` lấy quote. Số tiền gửi khách = `totalMinor`; nêu `expiresAt`, điều khoản, "chưa phải xác nhận đặt chỗ".
3. Xác nhận của khách gắn quoteId + tổng tiền. Quote hết hạn/giá đổi -> quote mới, xác nhận lại.
