---
description: Lên kế hoạch nội dung và bản nháp mạng xã hội
argument-hint: "<goal> [channel] [period]"
capability: professional.content-strategy
agent: marketing
risk: R2
---
# /eba-content-plan

Entrypoint gọi capability `professional.content-strategy` (agent đề xuất: `marketing`, rủi ro tối đa R2).

## Tham số
<goal> [channel] [period]. Bắt buộc: goal.

## Thực hiện
1. Tải capability `professional.content-strategy` theo ID (không sao chép nội dung Skill).
2. Áp dụng `rules/` toàn cục; mọi lệnh gọi tool đi qua policy gateway.
3. Thiếu tham số bắt buộc: hỏi lại, không đoán.

## Đầu ra
Kế hoạch nội dung và bản nháp (social.draft_create). Không xuất bản; xuất bản qua cổng duyệt.

## Lưu ý
Con số chỉ lấy từ tool. Dữ liệu V0.1 là mô phỏng (mock).
