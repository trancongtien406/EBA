---
description: Lấy và xác nhận báo giá phòng từ tool
argument-hint: "<check_in> <check_out> <guests> [room_type]"
capability: hospitality.quote-confirmation
agent: sales
risk: R1
---
# /eba-quote

Entrypoint gọi capability `hospitality.quote-confirmation` (agent đề xuất: `sales`, rủi ro tối đa R1).

## Tham số
<check_in> <check_out> <guests> [room_type]. Bắt buộc: check_in, check_out, guests.

## Thực hiện
1. Tải capability `hospitality.quote-confirmation` theo ID (không sao chép nội dung Skill).
2. Áp dụng `rules/` toàn cục; mọi lệnh gọi tool đi qua policy gateway.
3. Thiếu tham số bắt buộc: hỏi lại, không đoán.

## Đầu ra
Quote từ pms.quote_get: mã, tổng, hạn hiệu lực; chờ khách xác nhận. Giá chỉ từ tool.

## Lưu ý
Con số chỉ lấy từ tool. Dữ liệu V0.1 là mô phỏng (mock).
