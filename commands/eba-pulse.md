---
description: Báo cáo pulse vận hành hằng ngày
argument-hint: "[date]"
capability: professional.business-pulse
agent: manager
risk: R1
---
# /eba-pulse

Entrypoint gọi capability `professional.business-pulse` (agent đề xuất: `manager`, rủi ro tối đa R1).

## Tham số
[date]. Bắt buộc: không.

## Thực hiện
1. Tải capability `professional.business-pulse` theo ID (không sao chép nội dung Skill).
2. Áp dụng `rules/` toàn cục; mọi lệnh gọi tool đi qua policy gateway.
3. Thiếu tham số bắt buộc: hỏi lại, không đoán.

## Đầu ra
Số liệu từ tool kèm nguồn/ngày, bất thường, đề xuất cho chủ doanh nghiệp.

## Lưu ý
Con số chỉ lấy từ tool. Dữ liệu V0.1 là mô phỏng (mock).
