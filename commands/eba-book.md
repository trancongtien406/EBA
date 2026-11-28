---
description: Tạo đặt phòng từ quote đã xác nhận
argument-hint: "<quote_id>"
capability: hospitality.reservation-create
agent: booking
risk: R2
---
# /eba-book

Entrypoint gọi capability `hospitality.reservation-create` (agent đề xuất: `booking`, rủi ro tối đa R2).

## Tham số
<quote_id>. Bắt buộc: quote_id.

## Thực hiện
1. Tải capability `hospitality.reservation-create` theo ID (không sao chép nội dung Skill).
2. Áp dụng `rules/` toàn cục; mọi lệnh gọi tool đi qua policy gateway.
3. Thiếu tham số bắt buộc: hỏi lại, không đoán.

## Đầu ra
Mã đặt phòng, idempotency key. DENY nếu quote hết hạn hoặc khách chưa xác nhận.

## Lưu ý
Con số chỉ lấy từ tool. Dữ liệu V0.1 là mô phỏng (mock).
